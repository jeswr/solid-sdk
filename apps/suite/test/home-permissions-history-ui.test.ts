// AUTHORED-BY Claude Opus 5.5
import { act, type ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import type { PodSession } from "../src/lib/session/pod-session";
import { click, h, mount } from "./drive-ui-dom";

const mocks = vi.hoisted(() => ({
  session: undefined as unknown as PodSession,
  read: vi.fn(),
  check: vi.fn(),
  revoke: vi.fn(),
  trusted: vi.fn(),
  replace: vi.fn(),
  caps: {} as Record<string, boolean>,
  toast: { success: vi.fn(), info: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));
vi.mock("../src/apps/home/components/home-app", () => ({ useHomeSession: () => mocks.session }));
vi.mock("../src/apps/home/lib/permissions/history", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  readAccessHistory: mocks.read,
  checkRevokedFolders: mocks.check,
  revokeHistoryGrant: mocks.revoke,
  assertTrustedRecords: mocks.trusted,
}));
vi.mock("../src/shell/environment", () => ({
  useSuiteEnvironment: () => ({ SUITE_TEST_CAPS: mocks.caps }),
}));
vi.mock("@jeswr/suite-ui", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  toast: mocks.toast,
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: mocks.replace }) }));
vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    className,
  }: {
    href: string;
    children: ReactNode;
    className?: string;
  }) => h("a", { href, className }, children),
}));
vi.mock("../src/apps/home/state/permissions", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  usePermissions: () => ({
    status: "loading",
    rows: [],
    failures: [],
    online: true,
    truncated: false,
    refresh: vi.fn(),
  }),
}));

import {
  ACTIVE_NOTE,
  EMPTY_ACTIVE,
  EMPTY_HISTORY,
  expiryText,
  HISTORY_STALE,
  HistoryPage,
  PARTIAL_REVOKE,
  partialRevokeText,
  RECORD_CHANGED,
  RECORDS_UNTRUSTED,
  REVOKE_FAILED,
  REVOKE_SCOPE,
  REVOKE_UNSUPPORTED,
} from "../src/apps/home/components/permissions/history-page";
import { HistoryRoute } from "../src/apps/home/components/permissions/history-route";
import { PermissionsPage } from "../src/apps/home/components/permissions/permissions-page";
import {
  HistoryChangedError,
  type HistoryEntry,
  HistoryRevokeError,
  HistoryUntrustedError,
  IncompleteFolderCheckError,
} from "../src/apps/home/lib/permissions/history";
import { UnsupportedAccessError } from "../src/apps/home/lib/permissions/vocab";
import { type HistoryBinding, useAccessHistory } from "../src/apps/home/state/history";

vi.stubGlobal("HTMLButtonElement", window.HTMLButtonElement);

const ROOT = "https://pod.test/";
const active: HistoryEntry = {
  receipt: `${ROOT}settings/access-records/receipt-1.ttl`,
  status: "granted",
  recipient: "https://maracoach.example/profile/card#me",
  purpose: { iri: "https://w3id.org/dpv#ServiceProvision", label: "Provide the service" },
  decidedAt: "2026-11-01T09:00:00.000Z",
  expiresAt: "2026-12-01T09:00:00.000Z",
  grant: {
    url: `${ROOT}settings/access-records/grant-1.ttl`,
    targets: [`${ROOT}activity/`, `${ROOT}health/sleep/`],
    role: "viewer",
    targetRoles: { [`${ROOT}activity/`]: "viewer", [`${ROOT}health/sleep/`]: "viewer" },
  },
};
const denied: HistoryEntry = {
  receipt: `${ROOT}settings/access-records/receipt-2.ttl`,
  status: "denied",
  recipient: "https://adtracker.example/#me",
  decidedAt: "2026-10-01T09:00:00.000Z",
};
const removed: HistoryEntry = {
  ...active,
  receipt: `${ROOT}settings/access-records/receipt-3.ttl`,
  status: "revoked",
  grant: {
    ...(active.grant as NonNullable<HistoryEntry["grant"]>),
    revokedAt: "2026-11-05T09:00:00.000Z",
  },
  revokedAt: "2026-11-05T09:00:00.000Z",
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.caps = { accessRequests: true };
  mocks.session = {
    mode: "demo",
    webId: `${ROOT}profile#me`,
    displayName: "Alice",
    storageUrl: ROOT,
    fetch: vi.fn<typeof fetch>(),
    subscribe: () => () => {},
    reset: async () => {},
  };
  mocks.read.mockResolvedValue([active, denied, removed]);
  mocks.revoke.mockResolvedValue({
    removed: [],
    alreadyGone: [],
    copiesRemoved: [],
    stillHeld: [],
    keptForOther: [],
    endedForOther: [],
    unfinished: [],
    insideOther: [],
  });
  mocks.trusted.mockResolvedValue(undefined);
});

function button(root: ParentNode, name: string): HTMLButtonElement {
  const found = [...root.querySelectorAll<HTMLButtonElement>("button")].find(
    (item) => item.textContent?.trim() === name,
  );
  if (!found) throw new Error(`No ${name} button`);
  return found;
}
function confirmDialog(): HTMLElement {
  const found = document.querySelector<HTMLElement>('[role="alertdialog"]');
  if (!found) throw new Error("No confirmation");
  return found;
}

it("lists approvals still shared, with their places, and every answer", async () => {
  const view = await mount(h(HistoryPage));
  expect(mocks.read).toHaveBeenCalledWith(mocks.session.fetch, ROOT, {
    ownerOnly: expect.any(Function),
  });
  const row = view.host.querySelector('[aria-label="Access shared with maracoach.example"]');
  expect(row?.textContent).toContain("Can see · 2 places");
  expect(row?.querySelector('[aria-label="Places shared"]')?.textContent).toBe(
    "activity/health/sleep/",
  );
  expect(row?.textContent).toContain("Provide the service");
  // The date is what was asked for, not something that ends the access.
  expect(row?.textContent).toContain(expiryText(active.expiresAt as string));
  expect(row?.textContent).not.toContain("Recorded until");
  expect(view.host.textContent).toContain(ACTIVE_NOTE);
  // Revoked and denied answers are history only: neither offers Remove access.
  expect(view.host.querySelectorAll('[aria-label^="Access shared with"]')).toHaveLength(1);
  expect(view.host.querySelector('[aria-label="Denied: adtracker.example"]')).not.toBeNull();
  expect(
    view.host.querySelector('[aria-label="Approval revoked: maracoach.example"]')?.textContent,
  ).toContain("Removed Nov 5, 2026");
});

it("asks before removing access, then revokes that approval and reads the history again", async () => {
  const view = await mount(h(HistoryPage));
  const row = view.host.querySelector('[aria-label="Access shared with maracoach.example"]');
  await click(button(row as Element, "Remove access"));
  expect(confirmDialog().textContent).toContain("Remove maracoach.example's access?");
  expect(confirmDialog().textContent).toContain("2 places");
  await click(button(confirmDialog(), "Keep access"));
  expect(mocks.revoke).not.toHaveBeenCalled();
  mocks.read.mockResolvedValue([{ ...active, status: "revoked" }, denied]);
  await click(button(row as Element, "Remove access"));
  await click(button(confirmDialog(), "Remove access"));
  expect(mocks.revoke).toHaveBeenCalledWith(active, {
    fetch: mocks.session.fetch,
    webId: `${ROOT}profile#me`,
    storage: ROOT,
  });
  expect(mocks.toast.success).toHaveBeenCalledWith(
    "Removed the access this approval gave maracoach.example. maracoach.example may still have access another way; check Permissions.",
  );
  expect(mocks.read).toHaveBeenCalledTimes(2);
  expect(view.host.textContent).toContain(EMPTY_ACTIVE);
});

it("says which places another approval still gives the recipient (sst-1ugk)", async () => {
  mocks.revoke.mockResolvedValue({
    removed: [`${ROOT}activity/`],
    alreadyGone: [],
    copiesRemoved: [],
    stillHeld: [],
    keptForOther: [`${ROOT}health/sleep/`],
    endedForOther: [],
    unfinished: [],
    insideOther: [],
  });
  const view = await mount(h(HistoryPage));
  const row = view.host.querySelector('[aria-label="Access shared with maracoach.example"]');
  await click(button(row as Element, "Remove access"));
  await click(button(confirmDialog(), "Remove access"));
  const message = String(mocks.toast.success.mock.calls.at(-1)?.[0]);
  expect(message).toContain("Another approval still gives maracoach.example 1 place");
  expect(message).toContain("That access stays until it is revoked too.");
  expect(message).not.toContain("less access");
});

it("says which places lost the weaker access another approval gave (PR 865 review)", async () => {
  mocks.revoke.mockResolvedValue({
    removed: [`${ROOT}activity/`],
    alreadyGone: [],
    copiesRemoved: [],
    stillHeld: [],
    keptForOther: [],
    endedForOther: [`${ROOT}activity/`],
    unfinished: [],
    insideOther: [],
  });
  const view = await mount(h(HistoryPage));
  const row = view.host.querySelector('[aria-label="Access shared with maracoach.example"]');
  await click(button(row as Element, "Remove access"));
  await click(button(confirmDialog(), "Remove access"));
  const message = String(mocks.toast.success.mock.calls.at(-1)?.[0]);
  expect(message).toContain("Another approval gave maracoach.example less access to 1 place");
  expect(message).toContain("share it again in Permissions if maracoach.example should keep it.");
});

it("keeps a revoke that left copies inside a folder on screen, naming them (sst-56ff, sst-ce28)", async () => {
  mocks.revoke.mockResolvedValue({
    removed: [`${ROOT}activity/`],
    alreadyGone: [],
    copiesRemoved: [],
    stillHeld: [],
    keptForOther: [],
    endedForOther: [],
    unfinished: [`${ROOT}activity/run.ttl`],
    insideOther: [`${ROOT}health/`],
  });
  const view = await mount(h(HistoryPage));
  const row = view.host.querySelector('[aria-label="Access shared with maracoach.example"]');
  await click(button(row as Element, "Remove access"));
  await click(button(confirmDialog(), "Remove access"));
  expect(mocks.toast.success).not.toHaveBeenCalled();
  const [message, options] = mocks.toast.warning.mock.calls.at(-1) ?? [];
  expect(options).toEqual({ duration: Infinity });
  expect(message).toContain(
    "Copies of this access may be left at 1 place inside: activity/run.ttl. Check for leftover access in History",
  );
  expect(message).toContain(
    "Another approval still gives maracoach.example places inside health/, so copies of this access in there were left.",
  );
});

it("says exactly what removing does, and names the recipient by full WebID", async () => {
  const twin: HistoryEntry = {
    ...active,
    receipt: `${ROOT}settings/access-records/receipt-4.ttl`,
    recipient: "https://maracoach.example/mallory/profile/card#me",
    grant: { ...(active.grant as NonNullable<HistoryEntry["grant"]>), url: `${ROOT}grant-4.ttl` },
  };
  mocks.read.mockResolvedValue([active, twin]);
  const view = await mount(h(HistoryPage));
  const rows = [
    ...view.host.querySelectorAll('[aria-label="Access shared with maracoach.example"]'),
  ];
  // Two WebIDs on one host stay distinguishable in the list and the confirmation.
  expect(rows).toHaveLength(2);
  expect(rows[0]?.textContent).toContain("https://maracoach.example/profile/card#me");
  expect(rows[1]?.textContent).toContain("https://maracoach.example/mallory/profile/card#me");
  expect(rows[1]?.querySelector("a")?.getAttribute("href")).toMatch(/^\/permissions\/a\//);
  await click(button(rows[1] as Element, "Remove access"));
  const dialog = confirmDialog().textContent ?? "";
  expect(dialog).toContain("https://maracoach.example/mallory/profile/card#me");
  expect(dialog).not.toContain("will no longer be able to use");
  expect(dialog).toContain(REVOKE_SCOPE);
  expect(dialog).toContain("parent folder");
});

it("shows an unfinished approval as not finished, with no Remove access", async () => {
  mocks.read.mockResolvedValue([{ ...active, status: "approving" }]);
  const view = await mount(h(HistoryPage));
  expect(view.host.querySelectorAll('[aria-label^="Access shared with"]')).toHaveLength(0);
  const row = view.host.querySelector('[aria-label="Not finished: maracoach.example"]');
  expect(row?.textContent).toContain("Only some of this access may be in place");
  expect(row?.querySelector('a[href="/permissions/requests"]')).not.toBeNull();
  expect(row?.querySelector("button")).toBeNull();
});

it("keeps a partly revoked approval listed with a plain explanation", async () => {
  mocks.revoke.mockRejectedValueOnce(
    new HistoryRevokeError([`${ROOT}activity/`], [{ url: `${ROOT}health/sleep/`, error: 1 }]),
  );
  const view = await mount(h(HistoryPage));
  const row = () => view.host.querySelector('[aria-label="Access shared with maracoach.example"]');
  await click(button(row() as Element, "Remove access"));
  await click(button(confirmDialog(), "Remove access"));
  expect(row()?.querySelector('[role="alert"]')?.textContent).toContain(PARTIAL_REVOKE);
  // It names what was and wasn't removed.
  expect(row()?.querySelector('[role="alert"]')?.textContent).toContain(
    "Not removed: health/sleep/. Removed: activity/.",
  );
  expect(mocks.toast.success).not.toHaveBeenCalled();
  // Any other failure has fixed copy; the raw error only goes to the console.
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  mocks.revoke.mockRejectedValueOnce(new Error("https://pod.test/secret.acl 500"));
  await click(button(row() as Element, "Remove access"));
  await click(button(confirmDialog(), "Remove access"));
  expect(row()?.querySelector('[role="alert"]')?.textContent).toBe(REVOKE_FAILED);
  expect(log).toHaveBeenCalled();
  log.mockRestore();
});

it("shows empty, loading and retryable error states", async () => {
  mocks.read.mockResolvedValueOnce([]);
  const empty = await mount(h(HistoryPage));
  expect(empty.host.textContent).toContain(EMPTY_ACTIVE);
  expect(empty.host.textContent).toContain(EMPTY_HISTORY);
  await empty.unmount();
  mocks.read.mockRejectedValueOnce(new Error("down"));
  const failed = await mount(h(HistoryPage));
  await click(button(failed.host, "Retry"));
  expect(failed.host.querySelector('[aria-label="Denied: adtracker.example"]')).not.toBeNull();
  // A failed refresh keeps the history already shown.
  mocks.read.mockRejectedValueOnce(new Error("down"));
  mocks.revoke.mockRejectedValueOnce(new HistoryRevokeError([], []));
  const row = failed.host.querySelector('[aria-label="Access shared with maracoach.example"]');
  await click(button(row as Element, "Remove access"));
  await click(button(confirmDialog(), "Remove access"));
  expect(failed.host.querySelector('[aria-label="Denied: adtracker.example"]')).not.toBeNull();
});

it("is reached from Permissions beside Requests, and only where access requests exist", async () => {
  const page = await mount(h(PermissionsPage));
  expect(page.host.querySelector('a[href="/permissions/history"]')?.textContent).toBe("History");
  await page.unmount();
  const route = await mount(h(HistoryRoute));
  expect(route.host.querySelector("h1")?.textContent).toBe("History");
  expect(mocks.replace).not.toHaveBeenCalled();
  await route.unmount();
  mocks.caps = { accessRequests: false };
  const hidden = await mount(h(PermissionsPage));
  expect(hidden.host.querySelector('a[href="/permissions/history"]')).toBeNull();
  await hidden.unmount();
  // An old link says why there is nothing here, instead of opening another page without a word.
  const gated = await mount(h(HistoryRoute));
  expect(gated.host.querySelector("h1")?.textContent).toBe("History");
  expect(gated.host.textContent).toContain("This storage can't receive access requests");
  expect(gated.host.querySelector('a[href="/permissions"]')?.textContent).toBe(
    "See who has access",
  );
  expect(mocks.replace).not.toHaveBeenCalled();
});

it("says an expiry date is only what was asked for, and marks one that has passed", () => {
  const at = Date.parse("2026-11-15T00:00:00.000Z");
  expect(expiryText("2026-12-01T09:00:00.000Z", at)).toBe(
    "Asked to end Dec 1, 2026; access stays until you remove it",
  );
  expect(expiryText("2026-11-01T09:00:00.000Z", at)).toBe(
    "Asked to end Nov 1, 2026 (date passed); access stays until you remove it",
  );
});

it("lists each place's own role when an approval gave different roles", async () => {
  const grant = active.grant as NonNullable<HistoryEntry["grant"]>;
  mocks.read.mockResolvedValue([
    {
      ...active,
      grant: {
        ...grant,
        role: "editor",
        targetRoles: { [`${ROOT}activity/`]: "editor", [`${ROOT}health/sleep/`]: "viewer" },
      },
    },
  ]);
  const view = await mount(h(HistoryPage));
  expect(
    [...view.host.querySelectorAll('[aria-label="Places shared"] li')].map(
      (item) => item.textContent,
    ),
  ).toEqual(["activity/ · Can change", "health/sleep/ · Can see"]);
});

it("moves focus to the section heading once the removed row is gone", async () => {
  const view = await mount(h(HistoryPage));
  const row = view.host.querySelector('[aria-label="Access shared with maracoach.example"]');
  mocks.read.mockResolvedValue([{ ...active, status: "revoked" }, denied]);
  await click(button(row as Element, "Remove access"));
  await click(button(confirmDialog(), "Remove access"));
  expect(mocks.trusted).toHaveBeenCalledWith(active, ROOT, expect.any(Function));
  expect(document.activeElement).toBe(view.host.querySelector("#hm-history-active"));
});

it("gives a refusal that retrying can't change its own copy, with no Try again", async () => {
  const view = await mount(h(HistoryPage));
  const row = () => view.host.querySelector('[aria-label="Access shared with maracoach.example"]');
  const alert = () => row()?.querySelector('[role="alert"]')?.textContent;
  const attempt = async (error: Error) => {
    mocks.revoke.mockRejectedValueOnce(error);
    await click(button(row() as Element, "Remove access"));
    await click(button(confirmDialog(), "Remove access"));
  };
  await attempt(new UnsupportedAccessError());
  expect(alert()).toBe(REVOKE_UNSUPPORTED);
  expect(alert()).not.toContain("Try again");
  // The list was already read again, so the copy doesn't ask for a refresh.
  await attempt(new HistoryChangedError());
  expect(alert()).toBe(RECORD_CHANGED);
  expect(alert()).not.toContain("refresh before");
  await attempt(new HistoryChangedError("Their access was changed after this approval"));
  expect(alert()).toBe("Their access was changed after this approval");
  // A records folder that stopped being private refuses before anything is changed.
  mocks.trusted.mockRejectedValueOnce(new HistoryUntrustedError());
  await click(button(row() as Element, "Remove access"));
  await click(button(confirmDialog(), "Remove access"));
  expect(alert()).toBe(RECORDS_UNTRUSTED);
  expect(mocks.revoke).toHaveBeenCalledTimes(3);
});

it("hides records from a folder that isn't proven private, and can check again", async () => {
  mocks.read.mockRejectedValueOnce(new HistoryUntrustedError());
  const view = await mount(h(HistoryPage));
  expect(view.host.querySelector('[role="alert"]')?.textContent).toContain(RECORDS_UNTRUSTED);
  expect(view.host.querySelectorAll(".hm-request-row")).toHaveLength(0);
  await click(button(view.host, "Try again"));
  expect(view.host.querySelectorAll('[aria-label^="Access shared with"]')).toHaveLength(1);
});

it("says the list may be out of date when it can't be read after a removal, and stops offering it", async () => {
  const view = await mount(h(HistoryPage));
  expect(view.host.querySelector('[role="status"]')?.textContent).toBe("");
  const row = view.host.querySelector('[aria-label="Access shared with maracoach.example"]');
  mocks.read.mockRejectedValueOnce(new Error("down"));
  await click(button(row as Element, "Remove access"));
  await click(button(confirmDialog(), "Remove access"));
  expect(mocks.toast.success).toHaveBeenCalled();
  expect(view.host.querySelector('[role="status"]')?.textContent).toContain(HISTORY_STALE);
  // The access is gone, so the row no longer offers to remove it.
  expect(view.host.querySelectorAll('[aria-label^="Access shared with"]')).toHaveLength(0);
  expect(view.host.textContent).toContain(EMPTY_ACTIVE);
  await click(button(view.host, "Refresh"));
  expect(view.host.querySelector('[role="status"]')?.textContent).toBe("");
});

it("drops a slower, older read that lands after a newer one", async () => {
  let finishFirst: (entries: HistoryEntry[]) => void = () => {};
  mocks.read.mockReturnValueOnce(
    new Promise<HistoryEntry[]>((resolve) => {
      finishFirst = resolve;
    }),
  );
  let binding: HistoryBinding | undefined;
  function Probe() {
    binding = useAccessHistory();
    return null;
  }
  await mount(h(Probe));
  expect(binding?.status).toBe("loading");
  mocks.read.mockResolvedValueOnce([denied]);
  await act(async () => binding?.refresh());
  expect(binding?.entries).toEqual([denied]);
  // The first read answers last: it must not replace what the newer one showed.
  await act(async () => finishFirst([active, denied, removed]));
  expect(binding?.entries).toEqual([denied]);
  expect(binding?.status).toBe("ready");
});

it("looks up names only at public HTTPS WebIDs, without a referrer", async () => {
  const plain = vi.fn<typeof fetch>(
    async () =>
      new Response(
        '<https://maracoach.example/profile/card#me> <http://xmlns.com/foaf/0.1/name> "Mara".',
        { headers: { "content-type": "text/turtle" } },
      ),
  );
  const realFetch = globalThis.fetch;
  vi.stubGlobal("fetch", plain);
  mocks.session = { ...mocks.session, mode: "solid" } as PodSession;
  mocks.read.mockResolvedValue([
    active,
    { ...denied, recipient: "http://adtracker.example/#me" },
    {
      ...denied,
      receipt: `${ROOT}settings/access-records/r5.ttl`,
      recipient: "https://192.168.0.1/me",
    },
    {
      ...denied,
      receipt: `${ROOT}settings/access-records/r6.ttl`,
      recipient: "https://router.local/me",
    },
  ]);
  const view = await mount(h(HistoryPage));
  await vi.waitFor(() =>
    expect(view.host.querySelector('[aria-label="Access shared with Mara"]')).not.toBeNull(),
  );
  expect(plain.mock.calls.map(([url]) => String(url))).toEqual([
    "https://maracoach.example/profile/card",
  ]);
  expect(plain.mock.calls[0]?.[1]).toMatchObject({
    credentials: "omit",
    redirect: "error",
    referrerPolicy: "no-referrer",
  });
  vi.stubGlobal("fetch", realFetch);
});

it("words a partial revoke without naming a place both removed and not removed", () => {
  const folder = `${ROOT}notes/`;
  const items = Array.from({ length: 12 }, (_, i) => `${ROOT}notes/${i}.ttl`);
  const text = partialRevokeText(
    new HistoryRevokeError(
      [folder],
      [
        ...items.map((url) => ({ url, error: new Error("x") })),
        { url: items[0] as string, error: new Error("again") },
        { url: folder, error: new IncompleteFolderCheckError() },
        { url: folder, error: new IncompleteFolderCheckError() },
      ],
    ),
    ROOT,
  );
  expect(text).toContain(PARTIAL_REVOKE);
  expect(text).toContain("and 2 more.");
  expect(text).toContain("Not everything inside notes/ could be checked");
  expect(text).not.toContain("notes/, notes/");
  expect(text).toContain("Removed: notes/.");
  expect(text).not.toMatch(/Not removed:[^.]*notes\/[,.]/);
  expect(
    partialRevokeText(new HistoryRevokeError([], [{ url: folder, error: new Error("x") }]), ROOT),
  ).toBe(`${PARTIAL_REVOKE} Not removed: notes/.`);
});

it("offers an explicit check for a withdrawn folder approval and never calls a partial walk complete", async () => {
  const view = await mount(h(HistoryPage));
  expect(mocks.check).not.toHaveBeenCalled();
  mocks.check.mockResolvedValue({
    partial: true,
    removed: ["a"],
    remaining: ["b"],
    skipped: ["c"],
  });
  await click(button(view.host, "Check for leftover access"));
  expect(mocks.check).toHaveBeenCalledWith(
    removed,
    expect.objectContaining({ webId: mocks.session.webId, ownerOnly: expect.any(Function) }),
  );
  expect(view.host.textContent).toContain("Check incomplete");
  expect(view.host.textContent).toContain("Other access remains");
  expect(view.host.textContent).not.toContain("Folder check finished");
  expect(mocks.revoke).not.toHaveBeenCalled();
});
