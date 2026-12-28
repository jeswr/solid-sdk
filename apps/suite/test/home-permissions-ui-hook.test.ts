// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AgentRow, PermissionsSnapshot } from "../src/apps/home/lib/permissions";
import type { PodSession } from "../src/lib/session/pod-session";
import { act, deferred, h, mount } from "./drive-ui-dom";

const mocks = vi.hoisted(() => ({
  session: undefined as unknown as PodSession,
  load: vi.fn(),
  apply: vi.fn(),
  client: vi.fn(),
  groups: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
}));
vi.mock("../src/apps/home/components/home-app", () => ({ useHomeSession: () => mocks.session }));
vi.mock("../src/shell/groups/client", () => ({
  groupDirectory: async () => ({
    listing: async () => ({ groups: await mocks.groups(), unreadable: [] }),
  }),
}));
vi.mock("@jeswr/suite-ui", () => ({
  toast: { success: mocks.success, error: mocks.error, info: mocks.info },
}));
vi.mock("../src/apps/home/lib/permissions", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  loadPermissions: mocks.load,
  applyRevoke: mocks.apply,
  resolveClientName: mocks.client,
}));

import {
  PartialRevokeError,
  ProfileNotKeptError,
  RestoreConflictError,
  UncheckedAccessError,
} from "../src/apps/home/lib/permissions";
import { type PermissionsBinding, usePermissions } from "../src/apps/home/state/permissions";

const ROOT = "https://pod.test/";
const bob: AgentRow = {
  key: "bob",
  kind: "person",
  id: "https://bob.test/card#me",
  lines: [
    {
      key: "files",
      dataType: { id: "files", label: "Files" },
      domainId: "documents",
      role: "viewer",
      modes: ["read"],
      inherited: false,
      resources: [
        {
          url: `${ROOT}drive/Work/`,
          isContainer: true,
          modes: ["read"],
          inherited: false,
          source: `${ROOT}drive/Work/.acl`,
          node: `${ROOT}drive/Work/.acl#bob`,
          system: "wac",
          subject: { kind: "agent", webId: "https://bob.test/card#me" },
        },
      ],
    },
  ],
};
const snapshot: PermissionsSnapshot = {
  rows: [bob],
  failures: [],
  truncated: false,
  summary: { people: 1, apps: 0, publicItems: 0 },
};
let binding: PermissionsBinding;
let listeners: Set<(url: string) => void>;
let observeRender: ((state: PermissionsBinding) => void) | undefined;
function Probe() {
  binding = usePermissions();
  observeRender?.(binding);
  return null;
}

beforeEach(() => {
  vi.clearAllMocks();
  observeRender = undefined;
  listeners = new Set();
  Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
  const sessionFetch = vi.fn<typeof fetch>(
    async () => new Response("", { headers: { "content-type": "text/turtle" } }),
  );
  mocks.session = {
    mode: "demo",
    webId: `${ROOT}profile#me`,
    displayName: "Alice",
    storageUrl: ROOT,
    fetch: sessionFetch,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    reset: async () => {},
  };
  mocks.load.mockResolvedValue(snapshot);
  mocks.apply.mockResolvedValue({ undo: { changes: [], restore: [] } });
  mocks.client.mockResolvedValue({ name: "Coach" });
  mocks.groups.mockResolvedValue([]);
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async () => {
      throw new Error("Public profile unavailable");
    }),
  );
});
afterEach(() => {
  vi.useRealTimers();
});

it("loads with session fetch, resolves foreign names publicly, and debounces subscription events", async () => {
  await mount(h(Probe));
  expect(binding.status).toBe("ready");
  expect(mocks.load).toHaveBeenCalledWith(
    expect.objectContaining({
      fetch: mocks.session.fetch,
      webId: mocks.session.webId,
      storage: ROOT,
    }),
  );
  expect(globalThis.fetch).toHaveBeenCalledWith(
    "https://bob.test/card",
    expect.objectContaining({ credentials: "omit", redirect: "error" }),
  );
  expect(
    (mocks.session.fetch as ReturnType<typeof vi.fn>).mock.calls.every(([url]) =>
      String(url).startsWith(ROOT),
    ),
  ).toBe(true);
  vi.useFakeTimers();
  for (let i = 0; i < 3; i++) for (const listener of listeners) listener(`${ROOT}drive/file`);
  await act(() => vi.advanceTimersByTimeAsync(249));
  expect(mocks.load).toHaveBeenCalledTimes(1);
  await act(() => vi.advanceTimersByTimeAsync(1));
  expect(mocks.load).toHaveBeenCalledTimes(2);
});

it("optimistically revokes a line, retains it through refresh, and invokes its exact Undo plan", async () => {
  await mount(h(Probe));
  const pending = deferred<{ undo: { changes: []; restore: [] } }>();
  mocks.apply.mockReturnValueOnce(pending.promise);
  let writing!: Promise<void>;
  await act(() => {
    writing = binding.revoke(bob.lines[0] as NonNullable<(typeof bob.lines)[0]>);
  });
  expect(binding.busy).toBe(true);
  expect(binding.removed.files).toBeDefined();
  await act(() => binding.refresh());
  expect(mocks.load).toHaveBeenCalledTimes(1);
  mocks.load.mockResolvedValue({ ...snapshot, rows: [] });
  await act(async () => {
    pending.resolve({ undo: { changes: [], restore: [] } });
    await writing;
  });
  const token = binding.removed.files?.token;
  expect(token).toBeTruthy();
  expect(binding.rows[0]?.lines[0]?.key).toBe("files");
  expect(mocks.success).toHaveBeenCalledWith(
    "bob.test will lose access to your Files (Work)",
    expect.objectContaining({ duration: 8000, action: expect.objectContaining({ label: "Undo" }) }),
  );
  mocks.load.mockResolvedValue(snapshot);
  await act(() => binding.undo(token as string));
  expect(mocks.apply.mock.calls[1]?.[0]).toEqual({ changes: [], restore: [] });
  expect(binding.removed).toEqual({});
  expect(binding.busy).toBe(false);
});

it("stops a removal before its next write if the active account changed", async () => {
  const view = await mount(h(Probe));
  const read = deferred<void>();
  const save = vi.fn<typeof fetch>(async () => new Response());
  const url = `${ROOT}drive/Work/.acl`;
  vi.mocked(mocks.session.fetch).mockImplementation(save);
  mocks.apply.mockImplementationOnce(async (_plan, { fetch }) => {
    await read.promise;
    await fetch(url, { method: "PUT" });
    return { undo: { changes: [], restore: [] } };
  });
  let writing!: Promise<void>;
  await act(() => {
    writing = binding.revoke(bob);
  });
  mocks.session = { ...mocks.session, webId: `${ROOT}other#me` };
  await view.render(h(Probe));
  await act(async () => {
    read.resolve();
    await writing;
  });
  expect(save).not.toHaveBeenCalledWith(url, expect.objectContaining({ method: "PUT" }));
  expect(mocks.success).not.toHaveBeenCalled();
  expect(mocks.error).toHaveBeenCalledWith("Your account changed. Check access again.");
  expect(binding.busy).toBe(false);
});

it("clears completed removal markers after an external regrant so Revoke all includes it", async () => {
  await mount(h(Probe));
  mocks.load.mockResolvedValue({ ...snapshot, rows: [] });
  await act(() => binding.revoke(bob.lines[0] as NonNullable<(typeof bob.lines)[0]>));
  expect(binding.removed.files?.token).toBeTruthy();
  mocks.load.mockResolvedValue(snapshot);
  await act(() => binding.refresh());
  expect(binding.removed).toEqual({});
  expect(binding.rows[0]?.lines).toEqual(bob.lines);
  mocks.load.mockResolvedValue({ ...snapshot, rows: [] });
  await act(() => binding.revoke(binding.rows[0] as AgentRow));
  expect(mocks.apply.mock.calls[1]?.[0].changes).toEqual([
    expect.objectContaining({ subject: { kind: "agent", webId: bob.id } }),
  ]);
  expect(binding.rows).toEqual([]);
});

it.each([
  "extension",
  "solid",
] as const)("passes the owner's choice about sign-in on %s", async (mode) => {
  const root: AgentRow = {
    key: "public",
    id: "public",
    kind: "public",
    lines: bob.lines.map((line) => ({
      ...line,
      resources: line.resources.map((resource) => ({
        ...resource,
        url: ROOT,
        source: `${ROOT}.acl`,
        subject: { kind: "public" },
      })),
    })),
  };
  const account = { ...mocks.session, webId: `${ROOT}profile/card#me`, publicFetch: fetch };
  mocks.session =
    mode === "solid" ? { ...account, mode } : { ...account, mode, disconnect: async () => {} };
  mocks.load.mockResolvedValue({ ...snapshot, rows: [root] });
  await mount(h(Probe));
  await act(() => binding.revoke("makePrivate", true));
  expect(mocks.apply.mock.calls[0]?.[1]).toMatchObject({
    protectSignIn: true,
    webId: account.webId,
  });
});

it("makePrivate revokes both pseudo-agent grants and preserves named people", async () => {
  const pseudoRows = (["public", "authenticated"] as const).map((kind) => ({
    ...bob,
    key: kind,
    id: kind,
    kind,
    lines: bob.lines.map((line) => ({
      ...line,
      key: kind,
      resources: line.resources.map((resource) => ({ ...resource, subject: { kind } })),
    })),
  }));
  mocks.load.mockResolvedValue({ ...snapshot, rows: [...pseudoRows, bob] });
  await mount(h(Probe));
  mocks.load.mockResolvedValue(snapshot);
  await act(() => binding.revoke("makePrivate"));
  expect(
    mocks.apply.mock.calls[0]?.[0].changes.map((change: { subject: unknown }) => change.subject),
  ).toEqual([{ kind: "public" }, { kind: "authenticated" }]);
  expect(binding.rows).toEqual([bob]);
});

it("makePrivate leaves the groups folder public, says so, and no switch can take it away", async () => {
  const grant = (key: string, url: string) => ({
    ...(bob.lines[0] as (typeof bob.lines)[0]),
    key,
    resources: [
      {
        ...(bob.lines[0]?.resources[0] as (typeof bob.lines)[0]["resources"][0]),
        url,
        source: `${url}.acl`,
        subject: { kind: "public" as const },
      },
    ],
  });
  const groups = grant("groups", `${ROOT}groups/`);
  const open: AgentRow = {
    key: "public",
    id: "public",
    kind: "public",
    lines: [grant("work", `${ROOT}drive/Work/`), groups],
  };
  mocks.load.mockResolvedValue({ ...snapshot, rows: [open, bob] });
  await mount(h(Probe));
  await act(() => binding.revoke(groups));
  expect(mocks.apply).not.toHaveBeenCalled();
  const pending = deferred<PermissionsSnapshot>();
  mocks.load.mockReturnValue(pending.promise);
  await act(() => binding.revoke("makePrivate"));
  expect(
    mocks.apply.mock.calls[0]?.[0].changes.map((change: { resource: string }) => change.resource),
  ).toEqual([`${ROOT}drive/Work/`]);
  // Still listed while the fresh check runs: it never went away.
  expect(binding.rows).toEqual([{ ...open, lines: [groups] }, bob]);
  expect(mocks.success).toHaveBeenCalledWith(
    "Other public and signed-in access removed",
    expect.objectContaining({ description: expect.stringContaining("groups folder stays public") }),
  );
});

it("leaves the profile readable, says so, and closes it only by its own line", async () => {
  const grant = (key: string, url: string) => ({
    ...(bob.lines[0] as (typeof bob.lines)[0]),
    key,
    resources: [
      {
        ...(bob.lines[0]?.resources[0] as (typeof bob.lines)[0]["resources"][0]),
        url,
        source: `${url}.acl`,
        subject: { kind: "public" as const },
      },
    ],
  });
  const profile = grant("profile", `${ROOT}profile`);
  const open: AgentRow = {
    key: "public",
    id: "public",
    kind: "public",
    lines: [grant("work", `${ROOT}drive/Work/`), profile],
  };
  mocks.load.mockResolvedValue({ ...snapshot, rows: [open] });
  await mount(h(Probe));
  const pending = deferred<PermissionsSnapshot>();
  mocks.load.mockReturnValue(pending.promise);
  await act(() => binding.revoke("makePrivate"));
  const resources = (call: number) =>
    mocks.apply.mock.calls[call]?.[0].changes.map(({ resource }: { resource: string }) => resource);
  expect(resources(0)).toEqual([`${ROOT}drive/Work/`]);
  expect(binding.rows).toEqual([{ ...open, lines: [profile] }]);
  expect(mocks.success).toHaveBeenCalledWith(
    "Other public and signed-in access removed",
    expect.objectContaining({ description: expect.stringContaining("profile stays public") }),
  );
  await act(() => binding.revoke(profile));
  expect(resources(1)).toEqual([`${ROOT}profile`]);
  expect(mocks.success.mock.lastCall?.[1].description).toBeUndefined();
  mocks.apply.mockRejectedValueOnce(new ProfileNotKeptError());
  await act(() => binding.revoke("makePrivate"));
  expect(mocks.error).toHaveBeenCalledWith(
    "Nothing was changed, because your profile couldn't be kept public.",
    expect.anything(),
  );
});

it("checks the rest of a large pod on request, and as far again on later checks", async () => {
  mocks.load.mockResolvedValue({ ...snapshot, truncated: true, unchecked: [`${ROOT}docs/a`] });
  await mount(h(Probe));
  expect(binding.unchecked).toEqual([`${ROOT}docs/a`]);
  const first = mocks.load.mock.calls[0]?.[0];
  expect(first.maxRequests).toBeUndefined();
  const pending = deferred<PermissionsSnapshot>();
  mocks.load.mockReturnValueOnce(pending.promise);
  let checking!: Promise<void>;
  await act(() => {
    checking = binding.checkRest();
  });
  expect(binding).toMatchObject({ checking: true, thorough: true });
  await act(async () => {
    pending.resolve(snapshot);
    await checking;
  });
  expect(binding).toMatchObject({ checking: false, truncated: false, unchecked: undefined });
  await act(() => binding.refresh());
  for (const [options] of mocks.load.mock.calls.slice(1)) {
    expect(options.maxDepth).toBeGreaterThan(first.maxDepth);
    expect(options.maxRequests).toBeGreaterThan(1024);
  }
});

it("lets a check of the whole pod that nobody asked for finish, however much changes meanwhile", async () => {
  mocks.load.mockResolvedValue({ ...snapshot, truncated: true });
  await mount(h(Probe));
  const pending = deferred<PermissionsSnapshot>();
  mocks.load.mockReturnValueOnce(pending.promise);
  vi.useFakeTimers();
  await act(() => {
    void binding.checkRest(true);
  });
  const { signal, maxDepth } = mocks.load.mock.lastCall?.[0] ?? {};
  const change = async () => {
    for (const listener of listeners) listener(`${ROOT}drive/file`);
    await act(() => vi.advanceTimersByTimeAsync(1_000));
  };
  for (let i = 0; i < 3; i++) await change();
  expect(mocks.load).toHaveBeenCalledTimes(2);
  expect(signal.aborted).toBe(false);
  mocks.load.mockResolvedValue(snapshot);
  await act(async () => pending.resolve(snapshot));
  expect(binding).toMatchObject({ checking: false, truncated: false, thorough: true });
  // What changed is checked once, after a pause, and as far.
  await act(() => vi.advanceTimersByTimeAsync(20_000));
  await change();
  expect(mocks.load).toHaveBeenCalledTimes(2);
  await act(() => vi.advanceTimersByTimeAsync(30_000));
  expect(mocks.load).toHaveBeenCalledTimes(3);
  expect(mocks.load.mock.lastCall?.[0].maxDepth).toBe(maxDepth);
  // On a connection that asks for little, it goes that far only when the person asks.
  Object.defineProperty(navigator, "connection", {
    value: { saveData: true },
    configurable: true,
  });
  try {
    await act(() => binding.refresh());
    expect(mocks.load.mock.lastCall?.[0].maxDepth).toBeLessThan(maxDepth);
    expect(binding.thorough).toBe(false);
    await act(() => binding.checkRest());
    await act(() => binding.refresh());
    expect(mocks.load.mock.lastCall?.[0].maxDepth).toBe(maxDepth);
  } finally {
    Reflect.deleteProperty(navigator, "connection");
  }
});

it.each([
  "https://id.test/alice#me",
  "https://pod.test/outside/card#me",
])("uses credential-free profile discovery outside storage: %s", async (webId) => {
  const storage = `${ROOT}alice/`;
  const profile = webId.split("#")[0] as string;
  mocks.session = { ...mocks.session, webId, storageUrl: storage };
  const plain = vi.fn<typeof fetch>(
    async () =>
      new Response(
        `<${webId}> <http://www.w3.org/ns/solid/terms#privateTypeIndex> <${storage}index>.`,
        { headers: { "content-type": "text/turtle" } },
      ),
  );
  vi.stubGlobal("fetch", plain);
  mocks.load.mockResolvedValue({ ...snapshot, rows: [] });
  const sessionFetch = vi.mocked(mocks.session.fetch);
  sessionFetch.mockResolvedValue(
    new Response(
      `<#registration> a <http://www.w3.org/ns/solid/terms#TypeRegistration>; <http://www.w3.org/ns/solid/terms#forClass> <https://schema.org/Book>; <http://www.w3.org/ns/solid/terms#instance> <${storage}book>.`,
      { headers: { "content-type": "text/turtle" } },
    ),
  );
  await mount(h(Probe));
  expect(plain).toHaveBeenCalledExactlyOnceWith(
    profile,
    expect.objectContaining({ credentials: "omit", redirect: "error" }),
  );
  expect(sessionFetch).toHaveBeenCalledExactlyOnceWith(
    `${storage}index`,
    expect.objectContaining({ redirect: "error" }),
  );
  expect(mocks.load).toHaveBeenCalledWith(
    expect.objectContaining({
      typeIndex: [{ forClass: "https://schema.org/Book", instance: `${storage}book` }],
    }),
  );
});

it.each([
  false,
  true,
])("refuses profile redirects without following them (in storage=%s)", async (withinStorage) => {
  const webId = withinStorage ? mocks.session.webId : "https://id.test/alice#me";
  mocks.session = { ...mocks.session, webId };
  const redirect = new Response(null, {
    status: 302,
    headers: { location: "https://evil.test/card" },
  });
  const plain = vi.fn<typeof fetch>(async () => redirect);
  vi.stubGlobal("fetch", plain);
  vi.mocked(mocks.session.fetch).mockResolvedValue(redirect);
  mocks.load.mockResolvedValue({ ...snapshot, rows: [] });
  await mount(h(Probe));
  const transport = withinStorage ? vi.mocked(mocks.session.fetch) : plain;
  expect(transport).toHaveBeenCalledExactlyOnceWith(
    webId.split("#")[0],
    expect.objectContaining({ redirect: "error" }),
  );
  if (!withinStorage) {
    expect(plain.mock.calls[0]?.[1]?.credentials).toBe("omit");
    expect(mocks.session.fetch).not.toHaveBeenCalled();
  } else expect(plain).not.toHaveBeenCalled();
  expect(binding.status).toBe("ready");
});

it("rolls failed writes back and offers a persistent Undo when only part of a write succeeded", async () => {
  await mount(h(Probe));
  mocks.apply.mockRejectedValueOnce(new Error("write failed"));
  await act(() => binding.revoke(bob.lines[0] as NonNullable<(typeof bob.lines)[0]>));
  expect(binding.removed).toEqual({});
  expect(mocks.error).toHaveBeenCalledWith("Couldn't change access for bob.test", {
    duration: Infinity,
  });
  mocks.apply.mockRejectedValueOnce(
    new PartialRevokeError({ changes: [], restore: [] }, new Error("write failed")),
  );
  await act(() => binding.revoke(bob));
  expect(mocks.error).toHaveBeenLastCalledWith(
    "Couldn't change access for bob.test",
    expect.objectContaining({
      duration: Infinity,
      action: expect.objectContaining({ label: "Undo" }),
    }),
  );
});

it("says so when a change was saved but couldn't be checked, both ways", async () => {
  await mount(h(Probe));
  const delta = { source: `${ROOT}drive/Work/.acl`, remove: [], add: ["rule"] };
  const unchecked = () =>
    new PartialRevokeError(
      { changes: [], restore: [delta] },
      new UncheckedAccessError(new TypeError("offline")),
    );
  mocks.apply.mockRejectedValueOnce(unchecked());
  await act(() => binding.revoke(bob));
  expect(mocks.error).toHaveBeenLastCalledWith(
    "Changed access for bob.test, but couldn't check the result",
    expect.objectContaining({ action: expect.objectContaining({ label: "Undo" }) }),
  );
  const undo = mocks.error.mock.lastCall?.[1]?.action.onClick as () => void;
  mocks.apply.mockRejectedValueOnce(unchecked());
  await act(async () => undo());
  expect(mocks.error.mock.lastCall?.[0]).toMatch(
    /^Access restored for .+\. We couldn't check the last change\. Refresh to see who has access\.$/,
  );
});

it("ignores a stale refresh that finishes after removing an agent", async () => {
  await mount(h(Probe));
  const stale = deferred<PermissionsSnapshot>();
  mocks.load.mockReturnValueOnce(stale.promise);
  let refreshing!: Promise<void>;
  await act(() => {
    refreshing = binding.refresh();
  });
  mocks.load.mockResolvedValue({ ...snapshot, rows: [] });
  await act(() => binding.revoke(bob));
  expect(binding.rows).toEqual([]);
  await act(async () => {
    stale.resolve(snapshot);
    await refreshing;
  });
  expect(binding.rows).toEqual([]);
});

it("blocks offline writes, refreshes on reconnection, and never renders a prior identity's rows", async () => {
  const view = await mount(h(Probe));
  Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
  await act(() => window.dispatchEvent(new Event("offline")));
  expect(binding.online).toBe(false);
  await act(() => binding.revoke(bob));
  expect(mocks.apply).not.toHaveBeenCalled();
  Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
  await act(() => window.dispatchEvent(new Event("online")));
  expect(mocks.load).toHaveBeenCalledTimes(2);
  mocks.load.mockResolvedValue({ ...snapshot, rows: [] });
  mocks.session = { ...mocks.session, webId: `${ROOT}other#me` };
  const observed: number[] = [];
  observeRender = (state) => observed.push(state.rows.length);
  await view.render(h(Probe));
  expect(observed.every((count) => count === 0)).toBe(true);
});

it("keeps what it showed when the connection goes during a later check, and never guesses that nothing is shared", async () => {
  const cutOff = { ...snapshot, rows: [], failures: [{ url: `${ROOT}drive/`, reason: "network" }] };
  const goOffline = () =>
    Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
  await mount(h(Probe));
  for (const end of [
    () => Promise.resolve(cutOff),
    () => Promise.reject(new Error("Failed to fetch")),
  ]) {
    Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
    mocks.load.mockImplementationOnce(() => {
      goOffline();
      return end();
    });
    await act(() => binding.refresh());
    expect(binding.status).toBe("ready");
    expect(binding.rows).toEqual([bob]);
    expect(binding.failures).toEqual([]);
  }
  await act(async () => {
    Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
    window.dispatchEvent(new Event("online"));
  });
  expect(mocks.load).toHaveBeenCalledTimes(4);
});

it("a check cut off after a change here doesn't show the list from before the change", async () => {
  await mount(h(Probe));
  mocks.load.mockImplementationOnce(async () => {
    Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
    return { ...snapshot, rows: [], failures: [{ url: `${ROOT}drive/`, reason: "network" }] };
  });
  await act(() => binding.revoke(binding.rows[0] as AgentRow));
  expect(mocks.apply).toHaveBeenCalledTimes(1);
  expect(binding.status).toBe("error");
  expect(binding.rows).toEqual([]);
});

it("opening the page again after a change here doesn't show the list from before it", async () => {
  const view = await mount(h(Probe));
  mocks.load.mockImplementation(async () => {
    Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
    return { ...snapshot, rows: [], failures: [{ url: `${ROOT}drive/`, reason: "network" }] };
  });
  await act(() => binding.revoke(bob));
  await view.unmount();
  const observed: number[] = [];
  observeRender = (state) => observed.push(state.rows.length);
  const again = await mount(h(Probe));
  expect(observed.every((count) => count === 0)).toBe(true);
  expect(binding.status).toBe("error");
  // Once a check has succeeded, the list is there at once again.
  Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
  mocks.load.mockResolvedValue(snapshot);
  await act(() => window.dispatchEvent(new Event("online")));
  expect(binding.rows).toEqual([bob]);
  await again.unmount();
  observed.length = 0;
  await mount(h(Probe));
  expect(observed[0]).toBe(1);
});

it("a check that began before a change doesn't count as one from after it", async () => {
  const { view } = await revokedToken();
  const toastUndo = mocks.success.mock.lastCall?.[1]?.action.onClick as () => void;
  await view.unmount();
  const early = deferred<PermissionsSnapshot>();
  mocks.load.mockReturnValueOnce(early.promise);
  await mount(h(Probe));
  const pending = deferred<{ undo: { changes: []; restore: [] } }>();
  mocks.apply.mockReturnValueOnce(pending.promise);
  await act(async () => toastUndo());
  await act(async () => early.resolve({ ...snapshot, rows: [] }));
  mocks.load.mockImplementationOnce(async () => {
    Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
    throw new Error("Failed to fetch");
  });
  await act(async () => pending.resolve({ undo: { changes: [], restore: [] } }));
  expect(binding.status).toBe("error");
});

it("the first check, cut off by the connection, shows what it found or that it could not check", async () => {
  const failures = [{ url: `${ROOT}drive/`, reason: "network" }];
  mocks.load.mockImplementationOnce(async () => {
    Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
    return { ...snapshot, rows: [], failures };
  });
  await mount(h(Probe));
  expect(binding.status).toBe("error");
  mocks.load.mockImplementationOnce(async () => {
    Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
    return { ...snapshot, failures };
  });
  await act(async () => {
    Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
    window.dispatchEvent(new Event("online"));
  });
  expect(binding.status).toBe("ready");
  expect(binding.rows).toEqual([bob]);
});

it("applies each name as it settles and never fetches a bare origin as a Client ID", async () => {
  const app = (id: string, key: string): AgentRow => ({ ...bob, key, id, kind: "app" });
  mocks.load.mockResolvedValue({
    ...snapshot,
    rows: [bob, app("https://slow.test/client.json", "slow"), app("https://origin.test", "origin")],
  });
  const slow = deferred<{ name: string }>();
  mocks.client.mockReturnValue(slow.promise);
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(
      async () =>
        new Response(`<${bob.id}> <http://xmlns.com/foaf/0.1/name> "Bob".`, {
          headers: { "content-type": "text/turtle" },
        }),
    ),
  );
  await mount(h(Probe));
  // The person's name lands while the app's document is still pending.
  expect(binding.rows.find((row) => row.key === "bob")?.name).toBe("Bob");
  expect(binding.rows.find((row) => row.key === "slow")?.name).toBeUndefined();
  expect(mocks.client).toHaveBeenCalledExactlyOnceWith("https://slow.test/client.json");
  await act(async () => slow.resolve({ name: "Slow app" }));
  expect(binding.rows.find((row) => row.key === "slow")?.name).toBe("Slow app");
  expect(binding.clients["https://slow.test/client.json"]).toEqual({ name: "Slow app" });
  expect(binding.rows.find((row) => row.key === "bob")?.name).toBe("Bob");
});

async function revokedToken() {
  const view = await mount(h(Probe));
  mocks.load.mockResolvedValue({ ...snapshot, rows: [] });
  await act(() => binding.revoke(bob.lines[0] as NonNullable<(typeof bob.lines)[0]>));
  const token = binding.removed.files?.token as string;
  expect(token).toBeTruthy();
  return { token, view };
}

it("disables an Undo whose rules were changed elsewhere instead of suggesting a retry", async () => {
  const { token } = await revokedToken();
  mocks.apply.mockRejectedValueOnce(new RestoreConflictError());
  await act(() => binding.undo(token));
  expect(mocks.error).toHaveBeenLastCalledWith(
    "This access was changed elsewhere, so it can't be restored here",
  );
  expect(binding.removed.files?.stale).toBe(true);
  expect(binding.busy).toBe(false);
  await act(() => binding.undo(token));
  expect(mocks.apply).toHaveBeenCalledTimes(2);
});

it("keeps only the unrestored documents after a partial Undo, offers Undo remaining, and retires the refused part", async () => {
  const line = bob.lines[0] as NonNullable<(typeof bob.lines)[0]>;
  const resource = line.resources[0] as NonNullable<(typeof line.resources)[0]>;
  const names = ["a", "b", "c", "d", "e"];
  const spread: AgentRow = {
    ...bob,
    lines: [
      {
        ...line,
        resources: names.map((name) => ({
          ...resource,
          url: `${ROOT}${name}/`,
          source: `${ROOT}${name}/.acl`,
          node: `${ROOT}${name}/.acl#bob`,
        })),
      },
    ],
  };
  mocks.load.mockResolvedValue({ ...snapshot, rows: [spread] });
  await mount(h(Probe));
  const restore = names.map((name) => ({ source: `${ROOT}${name}/.acl`, remove: [], add: [] }));
  const [a, b, c, d, e] = restore as [
    (typeof restore)[0],
    (typeof restore)[0],
    (typeof restore)[0],
    (typeof restore)[0],
    (typeof restore)[0],
  ];
  mocks.apply.mockResolvedValueOnce({ undo: { changes: [], restore } });
  mocks.load.mockResolvedValue({ ...snapshot, rows: [] });
  await act(() => binding.revoke(spread.lines[0] as NonNullable<(typeof spread.lines)[0]>));
  const token = binding.removed.files?.token as string;
  expect(token).toBeTruthy();
  const toastUndo = mocks.success.mock.lastCall?.[1]?.action.onClick as () => void;
  const remainingAction = () => {
    const options = mocks.error.mock.lastCall?.[1];
    expect(options?.action.label).toBe("Undo remaining");
    // It outlasts the stale line, so it stays until dismissed.
    expect(options?.duration).toBe(Number.POSITIVE_INFINITY);
    return options?.action.onClick as () => void;
  };
  // A failed write keeps the rest available, from the line and from the toast.
  mocks.apply.mockRejectedValueOnce(
    new PartialRevokeError({ changes: [], restore: [a] }, new Error("offline")),
  );
  await act(async () => toastUndo());
  expect(mocks.error).toHaveBeenLastCalledWith(
    "Access restored for a/. Couldn't restore access to b/, c/, d/, e/. Refresh and try again.",
    expect.anything(),
  );
  expect(binding.removed.files?.stale).toBeUndefined();
  expect(binding.busy).toBe(false);
  // A refused document is retired: its line's Undo goes, the documents after it stay.
  const conflict = new RestoreConflictError();
  conflict.source = c.source;
  mocks.apply.mockRejectedValueOnce(
    new PartialRevokeError({ changes: [], restore: [b] }, conflict),
  );
  await act(async () => remainingAction()());
  expect(mocks.apply.mock.lastCall?.[0]).toEqual({ changes: [], restore: [b, c, d, e] });
  expect(mocks.error).toHaveBeenLastCalledWith(
    "Access restored for b/. Access to c/ was changed elsewhere, so it can't be restored here",
    expect.anything(),
  );
  expect(binding.removed.files?.stale).toBe(true);
  // Without a named document, the first unrestored one is the refused one.
  mocks.apply.mockRejectedValueOnce(
    new PartialRevokeError({ changes: [], restore: [d] }, new RestoreConflictError()),
  );
  await act(async () => remainingAction()());
  expect(mocks.apply.mock.lastCall?.[0]).toEqual({ changes: [], restore: [d, e] });
  expect(mocks.error).toHaveBeenLastCalledWith(
    "Access restored for d/. Access to e/ was changed elsewhere, so it can't be restored here",
  );
  const calls = mocks.apply.mock.calls.length;
  await act(async () => toastUndo());
  expect(mocks.apply).toHaveBeenCalledTimes(calls);
});

it("keeps the later documents when the first one is refused before anything is restored", async () => {
  const line = bob.lines[0] as NonNullable<(typeof bob.lines)[0]>;
  const resource = line.resources[0] as NonNullable<(typeof line.resources)[0]>;
  const names = ["a", "b", "c"];
  const spread: AgentRow = {
    ...bob,
    lines: [
      {
        ...line,
        resources: names.map((name) => ({
          ...resource,
          url: `${ROOT}${name}/`,
          source: `${ROOT}${name}/.acl`,
          node: `${ROOT}${name}/.acl#bob`,
        })),
      },
    ],
  };
  mocks.load.mockResolvedValue({ ...snapshot, rows: [spread] });
  await mount(h(Probe));
  const restore = names.map((name) => ({ source: `${ROOT}${name}/.acl`, remove: [], add: [] }));
  mocks.apply.mockResolvedValueOnce({ undo: { changes: [], restore } });
  mocks.load.mockResolvedValue({ ...snapshot, rows: [] });
  await act(() => binding.revoke(spread.lines[0] as NonNullable<(typeof spread.lines)[0]>));
  const token = binding.removed.files?.token as string;
  const conflict = new RestoreConflictError();
  conflict.source = `${ROOT}a/.acl`;
  mocks.apply.mockRejectedValueOnce(conflict);
  await act(() => binding.undo(token));
  expect(mocks.error).toHaveBeenLastCalledWith(
    "Access to a/ was changed elsewhere, so it can't be restored here",
    expect.objectContaining({ duration: Number.POSITIVE_INFINITY }),
  );
  expect(binding.removed.files?.stale).toBe(true);
  mocks.apply.mockResolvedValueOnce({ undo: { changes: [], restore: [] } });
  const remaining = mocks.error.mock.lastCall?.[1]?.action.onClick as () => void;
  await act(async () => remaining());
  expect(mocks.apply.mock.lastCall?.[0]).toEqual({ changes: [], restore: restore.slice(1) });
  expect(mocks.success).toHaveBeenLastCalledWith("Access restored");
});

it("shows the mounted page as saving while an earlier page's Undo holds the lock, and keeps a busy toast Undo open", async () => {
  const { view } = await revokedToken();
  const firstUndo = mocks.success.mock.lastCall?.[1]?.action.onClick as (event?: {
    preventDefault(): void;
  }) => void;
  await view.unmount();
  mocks.load.mockResolvedValue(snapshot);
  await mount(h(Probe));
  expect(binding.busy).toBe(false);
  // A second removal on this page, so a second toast Undo exists.
  mocks.load.mockResolvedValue({ ...snapshot, rows: [] });
  await act(() => binding.revoke(bob.lines[0] as NonNullable<(typeof bob.lines)[0]>));
  const secondUndo = mocks.success.mock.lastCall?.[1]?.action.onClick as (event?: {
    preventDefault(): void;
  }) => void;
  expect(binding.busy).toBe(false);
  const pending = deferred<{ undo: { changes: []; restore: [] } }>();
  mocks.apply.mockReturnValueOnce(pending.promise);
  await act(async () => firstUndo());
  expect(binding.busy).toBe(true);
  const click = { preventDefault: vi.fn() };
  await act(async () => secondUndo(click));
  expect(click.preventDefault).toHaveBeenCalledOnce();
  expect(mocks.info).toHaveBeenCalledWith("Another change is saving. Try again in a moment.");
  expect(mocks.apply).toHaveBeenCalledTimes(3);
  await act(async () => pending.resolve({ undo: { changes: [], restore: [] } }));
  expect(binding.busy).toBe(false);
  // Once the lock is free the same toast Undo applies, and closes as usual.
  const free = { preventDefault: vi.fn() };
  await act(async () => secondUndo(free));
  expect(free.preventDefault).not.toHaveBeenCalled();
  expect(mocks.apply).toHaveBeenCalledTimes(4);
});

it("keeps the Undo and toast of a revoke that finishes after leaving the page", async () => {
  const line = bob.lines[0] as NonNullable<(typeof bob.lines)[0]>;
  const plan = {
    changes: [],
    restore: [{ source: `${ROOT}drive/Work/.acl`, remove: [], add: [] }],
  };
  const leave = async (
    settle: (pending: ReturnType<typeof deferred<{ undo: typeof plan }>>) => void,
  ) => {
    const view = await mount(h(Probe));
    const pending = deferred<{ undo: typeof plan }>();
    mocks.apply.mockReturnValueOnce(pending.promise);
    let writing!: Promise<void>;
    await act(() => {
      writing = binding.revoke(line);
    });
    await view.unmount();
    await act(async () => {
      settle(pending);
      await writing;
    });
  };
  await leave((pending) => pending.reject(new Error("offline")));
  expect(mocks.error).toHaveBeenLastCalledWith("Couldn't change access for bob.test", {
    duration: Infinity,
  });
  await leave((pending) => pending.reject(new PartialRevokeError(plan, new Error("offline"))));
  expect(mocks.error).toHaveBeenLastCalledWith(
    "Couldn't change access for bob.test",
    expect.objectContaining({ action: expect.objectContaining({ label: "Undo" }) }),
  );
  await leave((pending) => pending.resolve({ undo: plan }));
  expect(mocks.success).toHaveBeenLastCalledWith(
    "bob.test will lose access to your Files (Work)",
    expect.objectContaining({ action: expect.objectContaining({ label: "Undo" }) }),
  );
  const toastUndo = mocks.success.mock.lastCall?.[1]?.action.onClick as () => void;
  await act(async () => toastUndo());
  expect(mocks.apply.mock.lastCall?.[0]).toEqual(plan);
  expect(mocks.success).toHaveBeenLastCalledWith("Access restored");
});

it("holds one write lock per session and refreshes the mounted page when an earlier page's Undo ends", async () => {
  const { token, view } = await revokedToken();
  const toastUndo = mocks.success.mock.lastCall?.[1]?.action.onClick as () => void;
  await view.unmount();
  const pending = deferred<{ undo: { changes: []; restore: [] } }>();
  mocks.apply.mockReturnValueOnce(pending.promise);
  await act(async () => toastUndo());
  expect(token).toBeTruthy();
  await mount(h(Probe));
  expect(binding.busy).toBe(true);
  const loads = mocks.load.mock.calls.length;
  await act(() => binding.revoke(bob));
  await act(() => binding.refresh());
  expect(mocks.apply).toHaveBeenCalledTimes(2);
  expect(mocks.load).toHaveBeenCalledTimes(loads);
  await act(async () => pending.resolve({ undo: { changes: [], restore: [] } }));
  expect(mocks.success).toHaveBeenLastCalledWith("Access restored");
  expect(mocks.load).toHaveBeenCalledTimes(loads + 1);
  expect(binding.busy).toBe(false);
});

it("still announces a toast Undo's result after leaving the page", async () => {
  const { view } = await revokedToken();
  const toastUndo = mocks.success.mock.lastCall?.[1]?.action.onClick as () => void;
  await view.unmount();
  mocks.success.mockClear();
  await act(async () => {
    toastUndo();
    await Promise.resolve();
  });
  expect(mocks.apply).toHaveBeenCalledTimes(2);
  expect(mocks.success).toHaveBeenCalledWith("Access restored");
});

it.each([
  true,
  false,
])("keeps group grants visible with membership available=%s", async (available) => {
  const id = `${ROOT}groups/family.ttl#this`;
  mocks.load.mockResolvedValue({
    ...snapshot,
    rows: [{ ...bob, key: `group:${id}`, id, kind: "group" }],
  });
  if (available)
    mocks.groups.mockResolvedValue([{ id, name: "Family", members: [bob.id], family: true }]);
  else mocks.groups.mockRejectedValue(new Error("Membership unavailable"));
  await mount(h(Probe));
  expect(binding.status).toBe("ready");
  expect(binding.rows[0]).toMatchObject({ kind: "group", id });
  expect(binding.rows[0]?.members).toEqual(available ? [bob.id] : undefined);
  expect(binding.rows[0]?.name).toBe(available ? "Family" : undefined);
});

it("checks the pod again after a change, stopping the check it replaces, but not for the agent's heartbeat", async () => {
  await mount(h(Probe));
  const checks = () => mocks.load.mock.calls.map(([options]) => options.signal as AbortSignal);
  expect(checks()).toHaveLength(1);
  vi.useFakeTimers();
  const change = async (path: string) => {
    for (const listener of listeners) listener(`${ROOT}${path}`);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });
  };
  // Every page that shows the agent's status rewrites this, so each open used to check twice.
  await change("agent/control/heartbeat.ttl");
  expect(checks()).toHaveLength(1);
  expect(checks()[0]?.aborted).toBe(false);
  await change("notes/new.ttl");
  expect(checks()).toHaveLength(2);
  expect(checks().map(({ aborted }) => aborted)).toEqual([true, false]);
});
