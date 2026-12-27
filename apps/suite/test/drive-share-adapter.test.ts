// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6
import type { GrantSnapshot } from "@jeswr/pod-access/roles";
import { beforeEach, expect, it, vi } from "vitest";
import {
  applySharing,
  loadSharing,
  SharingConflictError,
  SharingIncompleteError,
  SharingRefreshError,
  type SharingSession,
  type SharingSnapshot,
} from "../src/apps/drive/lib/sharing/adapter";
import { SharingError } from "../src/apps/drive/lib/sharing/rdf";
import {
  DriveShareError,
  DriveSharingAdapter,
  READ_ONLY,
  toShellState,
} from "../src/apps/drive/lib/sharing/share-adapter";
import type { SharingState } from "../src/apps/drive/lib/sharing/types";
import { ShareError } from "../src/shell/share/types";
import { ALICE, BOB, CAROL, FILE } from "./sharing-fixtures";

const { partial } = vi.hoisted(() => ({ partial: new Error("different sharing") }));
vi.mock("../src/apps/drive/lib/sharing/adapter", async (original) => ({
  ...(await original<typeof import("../src/apps/drive/lib/sharing/adapter")>()),
  loadSharing: vi.fn(),
  applySharing: vi.fn(),
  isPartialScope: (error: unknown) => error === partial,
}));
const load = vi.mocked(loadSharing);
const apply = vi.mocked(applySharing);

const own = { inherited: false, explicit: true, sources: [`${FILE}.acl`] };
const state: SharingState = {
  people: [
    { webId: ALICE, role: "owner", ...own },
    { webId: BOB, role: "viewer", ...own },
  ],
  link: "none",
  public: "none",
  general: { inherited: false, explicit: false, sources: [] },
};
function snapshot(next: Partial<SharingState> = {}, extra: Partial<SharingSnapshot> = {}) {
  const grants = { url: FILE, grants: [], version: "t" } as unknown as GrantSnapshot;
  return {
    resource: FILE,
    grants,
    state: { ...state, ...next },
    canManage: true,
    contentsDiffer: false,
    ...extra,
  } satisfies SharingSnapshot;
}
const session: SharingSession = { fetch, webId: ALICE, storageUrl: "https://example.org/" };
const signal = () => new AbortController().signal;

beforeEach(() => {
  vi.clearAllMocks();
  load.mockResolvedValue(snapshot());
  apply.mockImplementation(async (_session, _snapshot, selection) =>
    snapshot({
      people: selection.people.map((p) => ({ ...p, ...own })),
      link: selection.link,
      public: selection.public,
    }),
  );
});

it("projects people, inheritance, groups, general access and read-only snapshots", () => {
  const inherited = { inherited: true, explicit: false };
  expect(
    toShellState(
      snapshot({
        groups: ["https://example.org/team#g"],
        people: [
          { webId: ALICE, role: "owner", ...own },
          { webId: BOB, role: "editor", ...inherited, sources: ["a.acl", "b.acl"] },
          { webId: CAROL, role: "viewer", ...inherited, sources: [] },
        ],
        link: "editor",
        public: "viewer",
      }),
    ),
  ).toEqual({
    groups: ["https://example.org/team#g"],
    people: [
      { webId: ALICE, role: "owner" },
      { webId: BOB, role: "editor", inherited: { from: "a.acl", fromName: "a.acl, b.acl" } },
      { webId: CAROL, role: "viewer", inherited: { from: FILE, fromName: FILE } },
    ],
    general: { mode: "link", role: "editor" },
    canManage: true,
  });
  expect(toShellState(snapshot({ link: "viewer" })).general).toEqual({
    mode: "link",
    role: "viewer",
  });
  expect(toShellState(snapshot({}, { canManage: false }))).toMatchObject({
    general: { mode: "restricted" },
    canManage: false,
    grantDisabledReason: READ_ONLY,
  });
  expect(
    toShellState(snapshot({}, { canManage: false, readOnly: "Ask the owner" })).grantDisabledReason,
  ).toBe("Ask the owner");
});

it("loads through Drive's adapter by default and writes only from the shown snapshot", async () => {
  const adapter = new DriveSharingAdapter(session);
  await expect(adapter.setPerson(FILE, BOB, "editor")).rejects.toMatchObject({
    code: "conflict",
    message: expect.stringMatching(/Reload to see the current access/),
  });
  expect(apply).not.toHaveBeenCalled();
  expect((await adapter.load(FILE, signal())).people).toHaveLength(2);
  expect(load).toHaveBeenCalledWith(session, FILE);
  expect(adapter.snapshot(FILE)?.resource).toBe(FILE);
  await adapter.setPerson(FILE, CAROL, "editor");
  expect(apply).toHaveBeenLastCalledWith(session, snapshot(), {
    people: [
      { webId: ALICE, role: "owner" },
      { webId: BOB, role: "viewer" },
      { webId: CAROL, role: "editor" },
    ],
    link: "none",
    public: "none",
  });
  await adapter.setPerson(FILE, BOB, null);
  expect(apply.mock.lastCall?.[2].people).toEqual([
    { webId: ALICE, role: "owner" },
    { webId: CAROL, role: "editor" },
  ]);
  await adapter.setGeneral(FILE, { mode: "link" });
  expect(apply.mock.lastCall?.[2]).toMatchObject({ link: "viewer", public: "viewer" });
  await adapter.setGeneral(FILE, { mode: "link", role: "editor" });
  expect(apply.mock.lastCall?.[2]).toMatchObject({ link: "editor", public: "viewer" });
  await adapter.setGeneral(FILE, { mode: "restricted" });
  expect(apply.mock.lastCall?.[2]).toMatchObject({ link: "none", public: "none" });
  const shown = adapter.snapshot(FILE)?.state;
  await adapter.repair(FILE);
  expect(apply.mock.lastCall?.[2]).toBe(shown);
});

it("retries a removal or a repair without announcing a second change to an unchanged folder", async () => {
  const onChanged = vi.fn();
  const shown = snapshot();
  load.mockResolvedValue(shown);
  const adapter = new DriveSharingAdapter(session, {
    apply: async (_transport, current) => current,
    onChanged,
  });
  await adapter.load(FILE, signal());
  await adapter.setPerson(FILE, CAROL, null, { narrowOnly: true, signal: signal() });
  await adapter.setPerson(FILE, BOB, "viewer", { signal: signal() });
  await adapter.repair(FILE);
  expect(adapter.snapshot(FILE)).toBe(shown);
  expect(onChanged).not.toHaveBeenCalled();
  expect(adapter.saving).toBe(false);
});

it.each([
  "person",
  "link",
  "document link",
])("prevents a grant from starting after the dialog timed out (%s)", async (action) => {
  const controller = new AbortController();
  const base = vi.fn<typeof fetch>().mockResolvedValue(new Response(null));
  const change = async (transport: SharingSession) => {
    await transport.fetch(FILE);
    controller.abort();
    await transport.fetch(FILE, { method: "PUT" });
    return snapshot();
  };
  if (action !== "document link") apply.mockImplementationOnce(change);
  const adapter = new DriveSharingAdapter(
    { ...session, fetch: base },
    action === "document link" ? { apply: change } : {},
  );
  await adapter.load(FILE, signal());
  const opts = { signal: controller.signal };
  const written =
    action === "person"
      ? adapter.setPerson(FILE, CAROL, "viewer", opts)
      : adapter.setGeneral(FILE, { mode: "link" }, opts);
  const result = await written.catch((error: unknown) => error);
  expect(base.mock.calls.map(([, options]) => options?.method ?? "GET")).toEqual(["GET"]);
  expect(base.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  expect(result).toMatchObject({ code: "network" });
});

it("refuses an already cancelled grant before opening a plan", async () => {
  const adapter = new DriveSharingAdapter(session);
  await adapter.load(FILE, signal());
  await expect(
    adapter.setPerson(FILE, CAROL, "editor", { signal: AbortSignal.abort() }),
  ).rejects.toThrow();
  expect(apply).not.toHaveBeenCalled();
  expect(adapter.saving).toBe(false);
});

it("drops the shown access if the dialog closes as the write begins", async () => {
  const controller = new AbortController();
  const adapter = new DriveSharingAdapter(session, {
    async apply() {
      controller.abort();
      return snapshot();
    },
  });
  await adapter.load(FILE, signal());
  await expect(
    adapter.setPerson(FILE, BOB, "editor", { signal: controller.signal }),
  ).rejects.toMatchObject({ code: "network" });
  expect(adapter.snapshot(FILE)).toBeUndefined();
  expect(adapter.saving).toBe(false);
});

it.each([
  "saved",
  "conflict",
])("releases a stalled write on timeout and ignores its answer after a reload (%s)", async (outcome) => {
  const controller = new AbortController();
  const pending = Promise.withResolvers<SharingSnapshot>();
  const onChanged = vi.fn();
  const adapter = new DriveSharingAdapter(session, { apply: () => pending.promise, onChanged });
  await adapter.load(FILE, signal());
  const written = adapter
    .setPerson(FILE, BOB, "editor", { signal: controller.signal })
    .catch((error: unknown) => error);
  expect(adapter.saving).toBe(true);
  controller.abort();
  await new Promise<void>((resolve) => setImmediate(resolve));
  const held = adapter.saving;
  const current = snapshot({ people: [] });
  load.mockResolvedValueOnce(current);
  await adapter.load(FILE, signal());
  if (outcome === "saved") pending.resolve(snapshot());
  else pending.reject(new SharingConflictError(snapshot()));
  const result = await written;
  expect(adapter.snapshot(FILE)).toBe(current);
  expect(held).toBe(false);
  expect(result).toMatchObject({ code: "network" });
  expect(onChanged).toHaveBeenCalledExactlyOnceWith("unconfirmed");
});

it("keeps the app's own Request cancellation when the dialog also has a timeout", async () => {
  const controller = new AbortController();
  const base = vi.fn<typeof fetch>().mockResolvedValue(new Response(null));
  const adapter = new DriveSharingAdapter(
    { ...session, fetch: base },
    {
      async apply(transport, current) {
        await transport.fetch(new Request(FILE, { signal: controller.signal }));
        return current;
      },
    },
  );
  await adapter.load(FILE, signal());
  await adapter.setPerson(FILE, CAROL, "viewer", { signal: signal() });
  controller.abort();
  expect(base.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
});

it("stops a folder's follow-up writes when the dialog times out", async () => {
  const controller = new AbortController();
  const base = vi.fn<typeof fetch>().mockResolvedValue(new Response(null));
  const adapter = new DriveSharingAdapter(
    { ...session, fetch: base },
    {
      async apply(transport, current, _selection, signal) {
        expect(signal).toBe(controller.signal);
        await transport.fetch(FILE, { signal: new AbortController().signal });
        controller.abort();
        await transport.fetch(FILE, { method: "PUT" });
        return current;
      },
    },
  );
  await adapter.load(FILE, signal());
  await expect(
    adapter.setPerson(FILE, CAROL, "viewer", { signal: controller.signal }),
  ).rejects.toBeInstanceOf(DriveShareError);
  expect(base).toHaveBeenCalledOnce();
  expect(base.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  expect(adapter.saving).toBe(false);
});

it("uses an app's own load and apply, and reports snapshots, changes and partial scopes", async () => {
  const customLoad = vi.fn(async () => snapshot());
  const shown = snapshot();
  const customApply = vi.fn(async () => shown);
  const onChanged = vi.fn();
  const onSnapshot = vi.fn();
  const onPartialScope = vi.fn();
  const adapter = new DriveSharingAdapter(session, {
    load: customLoad,
    apply: customApply,
    onChanged,
    onSnapshot,
    onPartialScope,
  });
  await adapter.load(FILE, signal());
  expect(onSnapshot).toHaveBeenLastCalledWith(
    FILE,
    expect.objectContaining({ resource: FILE }),
    undefined,
  );
  await adapter.setPerson(FILE, BOB, "editor");
  expect(customApply).toHaveBeenCalledOnce();
  expect(onChanged).toHaveBeenCalledExactlyOnceWith("saved");
  // An apply with nothing to change returns the same snapshot and stores nothing new.
  customApply.mockImplementationOnce(async () => adapter.snapshot(FILE) as SharingSnapshot);
  await adapter.setPerson(FILE, BOB, "viewer");
  expect(onChanged).toHaveBeenCalledOnce();
  customLoad.mockRejectedValueOnce(partial);
  await expect(adapter.load(FILE, signal())).rejects.toMatchObject({
    code: "unsupported",
    message: "different sharing",
  });
  expect(onPartialScope).toHaveBeenCalledWith(FILE);
  expect(onSnapshot).toHaveBeenLastCalledWith(FILE, undefined, undefined);
  expect(adapter.snapshot(FILE)).toBeUndefined();
});

it("uses an editor's message for a folder whose scopes differ", async () => {
  const adapter = new DriveSharingAdapter(session, { partialScopeMessage: "Change each below." });
  load.mockRejectedValueOnce(partial);
  await expect(adapter.load(FILE, signal())).rejects.toMatchObject({
    code: "unsupported",
    message: "Change each below.",
  });
});

it("maps load failures and ignores aborted loads", async () => {
  const onPartialScope = vi.fn();
  const adapter = new DriveSharingAdapter(session, { onPartialScope });
  load.mockRejectedValueOnce(new SharingError("Sharing uses an unsupported access system"));
  const refused = await adapter.load(FILE, signal()).catch((error: unknown) => error);
  expect(refused).toBeInstanceOf(DriveShareError);
  expect(refused).toBeInstanceOf(ShareError);
  expect(refused).toMatchObject({
    code: "unsupported",
    message: "Sharing uses an unsupported access system",
  });
  load.mockRejectedValueOnce("offline");
  await expect(adapter.load(FILE, signal())).rejects.toMatchObject({
    code: "network",
    message: "Couldn't load sharing. Try again.",
    cause: "offline",
  });
  await adapter.load(FILE, signal());
  const controller = new AbortController();
  load.mockImplementationOnce(async () => {
    controller.abort();
    throw partial;
  });
  await expect(adapter.load(FILE, controller.signal)).rejects.toBeInstanceOf(DriveShareError);
  // An aborted load neither reports the scope nor revokes the shown snapshot.
  expect(onPartialScope).not.toHaveBeenCalled();
  expect(adapter.snapshot(FILE)).toBeDefined();
  const later = new AbortController();
  load.mockImplementationOnce(async () => {
    later.abort();
    return snapshot({ link: "viewer" });
  });
  await expect(adapter.load(FILE, later.signal)).rejects.toThrow();
  expect(adapter.snapshot(FILE)?.state.link).toBe("none");
});

it("refuses roles, expiry, purpose and general modes this storage cannot hold", async () => {
  const adapter = new DriveSharingAdapter(session);
  await adapter.load(FILE, signal());
  for (const [role, opts] of [
    ["manager", {}],
    ["commenter", {}],
    ["viewer", { expires: new Date() }],
    ["viewer", { purpose: "audit" }],
  ] as const)
    await expect(adapter.setPerson(FILE, CAROL, role, opts)).rejects.toMatchObject({
      code: "unsupported",
    });
  await expect(adapter.setGeneral(FILE, { mode: "signed-in" })).rejects.toMatchObject({
    code: "unsupported",
  });
  await expect(adapter.setGeneral(FILE, { mode: "link", role: "commenter" })).rejects.toMatchObject(
    { code: "unsupported" },
  );
  expect(apply).not.toHaveBeenCalled();
});

it("keeps narrow-only writes from granting more than the snapshot", async () => {
  load.mockResolvedValue(snapshot({ link: "viewer", public: "viewer" }));
  const adapter = new DriveSharingAdapter(session);
  await adapter.load(FILE, signal());
  const narrow = { narrowOnly: true };
  await expect(adapter.setPerson(FILE, CAROL, "viewer", narrow)).rejects.toMatchObject({
    code: "would-grant",
  });
  await expect(adapter.setPerson(FILE, BOB, "editor", narrow)).rejects.toMatchObject({
    code: "would-grant",
  });
  await expect(
    adapter.setGeneral(FILE, { mode: "link", role: "editor" }, narrow),
  ).rejects.toMatchObject({ code: "would-grant" });
  expect(apply).not.toHaveBeenCalled();
  await adapter.setPerson(FILE, BOB, "viewer", narrow);
  await adapter.setGeneral(FILE, { mode: "restricted" }, narrow);
  await adapter.setPerson(FILE, BOB, null, narrow);
  expect(apply).toHaveBeenCalledTimes(3);
});

it("refuses every write while the app blocks sharing, and locks reloaded controls", async () => {
  let reason: string | undefined;
  const adapter = new DriveSharingAdapter(session, { blocked: () => reason });
  expect((await adapter.load(FILE, signal())).canManage).toBe(true);
  reason = "Read-only documents cannot be shared.";
  await expect(adapter.setGeneral(FILE, { mode: "link" })).rejects.toMatchObject({
    code: "forbidden",
    message: reason,
  });
  await expect(adapter.repair(FILE)).rejects.toMatchObject({ code: "forbidden" });
  expect(await adapter.load(FILE, signal())).toMatchObject({
    canManage: false,
    grantDisabledReason: reason,
  });
  expect(apply).not.toHaveBeenCalled();
});

it("reports a write in flight", async () => {
  let finish!: (value: SharingSnapshot) => void;
  apply.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
  const adapter = new DriveSharingAdapter(session);
  await adapter.load(FILE, signal());
  expect(adapter.saving).toBe(false);
  const write = adapter.setPerson(FILE, BOB, null);
  expect(adapter.saving).toBe(true);
  finish(snapshot());
  await write;
  expect(adapter.saving).toBe(false);
});

it("maps save failures without claiming a save, and keeps only a verified snapshot", async () => {
  const onChanged = vi.fn();
  const onSnapshot = vi.fn();
  const adapter = new DriveSharingAdapter(session, { onChanged, onSnapshot });
  await adapter.load(FILE, signal());
  const fresh = snapshot({ link: "viewer", public: "viewer" });

  apply.mockRejectedValueOnce(new SharingConflictError(fresh));
  const conflict = await adapter.setPerson(FILE, BOB, null).catch((error: unknown) => error);
  expect(conflict).toMatchObject({
    code: "conflict",
    message: expect.stringMatching(/The current access is shown/),
  });
  expect(adapter.snapshot(FILE)).toBe(fresh);

  apply.mockRejectedValueOnce(new SharingConflictError());
  await expect(adapter.setPerson(FILE, BOB, null)).rejects.toMatchObject({ code: "conflict" });
  expect(adapter.snapshot(FILE)).toBeUndefined();
  expect(onChanged).not.toHaveBeenCalled();
  // A dropped snapshot says why, so the dialog can keep the reason after it reloads.
  expect(onSnapshot).toHaveBeenLastCalledWith(
    FILE,
    undefined,
    expect.stringMatching(/Reload to see the current access/),
  );

  await adapter.load(FILE, signal());
  apply.mockRejectedValueOnce(new SharingIncompleteError(fresh, [BOB]));
  await expect(adapter.setPerson(FILE, BOB, null)).rejects.toMatchObject({
    code: "conflict",
    message: expect.stringContaining(`Sharing wasn't saved as chosen for ${BOB}`),
  });
  expect(adapter.snapshot(FILE)).toBe(fresh);
  expect(onChanged).toHaveBeenCalledExactlyOnceWith("incomplete");

  apply.mockRejectedValueOnce(new SharingRefreshError(new Error("503"), false));
  await expect(adapter.setPerson(FILE, BOB, null)).rejects.toMatchObject({
    code: "network",
    message: expect.stringMatching(/write outcome is unknown/),
  });
  expect(adapter.snapshot(FILE)).toBeUndefined();
  expect(onChanged).toHaveBeenLastCalledWith("unconfirmed");
  expect(onSnapshot).toHaveBeenLastCalledWith(
    FILE,
    undefined,
    expect.stringMatching(/write outcome is unknown/),
  );

  await adapter.load(FILE, signal());
  apply.mockRejectedValueOnce(new SharingError("Owner rows are read-only"));
  await expect(adapter.setPerson(FILE, BOB, null)).rejects.toMatchObject({
    message: "Owner rows are read-only",
  });
  apply.mockRejectedValueOnce("failure");
  await expect(adapter.setPerson(FILE, BOB, null)).rejects.toMatchObject({
    code: "network",
    message: "Couldn't save sharing. Try again.",
  });
  // A refused write leaves the shown snapshot in place for the next attempt.
  expect(adapter.snapshot(FILE)?.resource).toBe(FILE);
  expect(adapter.saving).toBe(false);
});

it("aborts a repair's requests through the dialog's signal (L5)", async () => {
  const requests: (AbortSignal | null | undefined)[] = [];
  const base = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    requests.push(init?.signal);
    return new Response(null);
  });
  const adapter = new DriveSharingAdapter({ ...session, fetch: base as typeof fetch });
  await adapter.load(FILE, signal());
  const controller = new AbortController();
  apply.mockImplementationOnce(async (used) => {
    await used.fetch(FILE);
    controller.abort();
    await used.fetch(FILE, { signal: new AbortController().signal });
    return snapshot();
  });
  await expect(adapter.repair(FILE, controller.signal)).rejects.toBeInstanceOf(DriveShareError);
  expect(requests).toHaveLength(1);
  expect(requests[0]?.aborted).toBe(true);
});

it("offers commenting only where the document's own sharing says that it can", async () => {
  const ready = snapshot();
  const load = async () => ready;
  expect(new DriveSharingAdapter(session, { load, apply }).supportsCommenter).toBe(false);
  expect(new DriveSharingAdapter(session, { supportsCommenter: true }).supportsCommenter).toBe(
    false,
  );
  const adapter = new DriveSharingAdapter(session, { load, apply, supportsCommenter: true });
  await adapter.load(FILE, signal());
  expect(adapter.supportsCommenter).toBe(true);
  await expect(
    adapter.setPerson(FILE, BOB, "commenter", { narrowOnly: true }),
  ).rejects.toMatchObject({ code: "would-grant" });
  await expect(adapter.setGeneral(FILE, { mode: "link", role: "commenter" })).rejects.toMatchObject(
    { code: "unsupported" },
  );
  await adapter.setPerson(FILE, BOB, "commenter");
  expect(apply).toHaveBeenCalledWith(
    session,
    ready,
    expect.objectContaining({
      people: expect.arrayContaining([{ webId: BOB, role: "commenter" }]),
    }),
    undefined, // Nobody asked to hear about progress.
  );
});
