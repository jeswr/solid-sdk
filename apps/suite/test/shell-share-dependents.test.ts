// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// The shared "file plus dependent resources" adapter (sst-5236): grants reach dependents before
// the target, revocations narrow the target first, and unconfirmed dependents are reported.
import { describe, expect, it } from "vitest";
import { DependentSharingAdapter } from "../src/shell/share/dependent-adapter";
import { DependentSharingAdapter as Exported } from "../src/shell/share/index";
import {
  ShareError,
  type ShareRole,
  type ShareWriteOptions,
  type SharingAdapter,
  type SharingState,
} from "../src/shell/share/types";

const POD = "https://pod.example/alice/";
const OWNER = "https://pod.example/alice/profile/card#me";
const BOB = "https://bob.example/profile/card#me";
const CAROL = "https://carol.example/profile/card#me";
const TARGET = `${POD}decks/talk.ttl`;
const IMAGE = `${POD}media/a.png`;
const DRAWING = `${POD}drawings/b.svg`;
const signal = () => new AbortController().signal;
const rank = { viewer: 1, commenter: 2, editor: 3, manager: 4, owner: 5 } as const;

type Call = [string, string, ...unknown[]];
/** Per-URL policies with hooks to fail or skip a write, and a log of every call. */
class FakeAccess implements SharingAdapter {
  readonly calls: Call[] = [];
  readonly signals: (AbortSignal | undefined)[] = [];
  readonly states = new Map<string, SharingState>();
  failLoad = new Set<string>();
  /** A write to one of these URLs throws; with `commit`, it lands first. */
  failWrite = new Map<string, { commit: boolean; error?: unknown }>();
  /** A write to one of these URLs silently does nothing. */
  ignoreWrite = new Set<string>();
  state(url: string) {
    let state = this.states.get(url);
    if (!state) {
      state = {
        people: [{ webId: OWNER, role: "owner" }],
        general: { mode: "restricted" },
        canManage: true,
      };
      this.states.set(url, state);
    }
    return state;
  }
  async load(url: string, abort: AbortSignal) {
    this.calls.push(["load", url]);
    abort.throwIfAborted();
    if (this.failLoad.has(url)) throw new ShareError("network");
    return structuredClone(this.state(url));
  }
  private write(url: string, apply: () => void) {
    const failure = this.failWrite.get(url);
    if (failure) {
      if (failure.commit) apply();
      throw failure.error ?? new ShareError("network");
    }
    if (!this.ignoreWrite.has(url)) apply();
  }
  async setPerson(url: string, webId: string, role: ShareRole | null, opts?: ShareWriteOptions) {
    this.calls.push(["setPerson", url, webId, role, opts?.narrowOnly ?? false]);
    this.signals.push(opts?.signal);
    opts?.signal?.throwIfAborted();
    const state = this.state(url);
    const current = state.people.find((person) => person.webId === webId);
    if (opts?.narrowOnly && role && (!current || rank[role] > rank[current.role]))
      throw new ShareError("would-grant");
    this.write(url, () => {
      state.people = state.people.filter((person) => person.webId !== webId);
      if (role) state.people.push({ webId, role });
    });
  }
  async setGeneral(url: string, general: SharingState["general"], opts?: ShareWriteOptions) {
    this.calls.push(["setGeneral", url, general.mode, general.role, opts?.narrowOnly ?? false]);
    this.signals.push(opts?.signal);
    opts?.signal?.throwIfAborted();
    this.write(url, () => {
      this.state(url).general = structuredClone(general);
    });
  }
  writes() {
    return this.calls.filter(([kind]) => kind !== "load");
  }
}

function setup(options: Partial<ConstructorParameters<typeof DependentSharingAdapter>[0]> = {}) {
  const access = new FakeAccess();
  const adapter = new DependentSharingAdapter(
    { target: TARGET, dependents: [IMAGE, DRAWING], storage: POD, ...options },
    access,
  );
  return { access, adapter };
}
async function loaded(options?: Parameters<typeof setup>[0]) {
  const fixture = setup(options);
  await fixture.adapter.load(TARGET, signal());
  fixture.access.calls.length = 0;
  return fixture;
}

describe("DependentSharingAdapter construction and load", () => {
  it("is exported from the share entry point", () => {
    expect(Exported).toBe(DependentSharingAdapter);
  });

  it("keeps each file dependent once, dropping the target, containers and non-HTTP(S) URLs", () => {
    const { adapter } = setup({
      dependents: [
        IMAGE,
        IMAGE,
        TARGET,
        `${POD}media/`,
        "javascript:alert(1)",
        "data:,x",
        "ftp://x.example/a",
        "not a url",
        DRAWING,
      ],
    });
    expect(adapter.dependents).toEqual([IMAGE, DRAWING]);
    expect(Object.isFrozen(adapter.dependents)).toBe(true);
    expect(adapter.supportsCommenter).toBe(false);
    expect(adapter.supportsGeneralCommenter).toBe(false);
  });

  it("canonicalises dependents and drops query, fragment and userinfo forms (M3)", () => {
    const { adapter } = setup({
      dependents: [
        `${POD}media/./x/../a.png`,
        `${POD}media/a.png`,
        `${POD}media/?x`,
        `${POD}media/#x`,
        `${POD}media/b.png?x`,
        `${POD}media/b.png#x`,
        `${POD}media/b.png?`,
        `${POD}media/b.png#`,
        `https://user:pw@pod.example/alice/media/b.png`,
        `${POD}media/%2e%2e/`,
        `${POD}decks/./talk.ttl`,
        "HTTPS://POD.EXAMPLE/alice/drawings/b.svg",
      ],
    });
    expect(adapter.dependents).toEqual([IMAGE, DRAWING]);
  });

  it("keeps dependents inside the storage, or the target's folder without one (M3)", () => {
    const outside = [
      "https://other.example/alice/media/a.png",
      "https://pod.example/bob/private.ttl",
      `${POD}../bob/private.ttl`,
      `${POD}%2e%2e/bob/private.ttl`,
    ];
    expect(setup({ dependents: [...outside, IMAGE] }).adapter.dependents).toEqual([IMAGE]);
    const local = `${POD}decks/media/a.png`;
    const folder = setup({ storage: undefined, dependents: [IMAGE, DRAWING, local] });
    expect(folder.adapter.dependents).toEqual([local]);
  });

  it("fails closed on an unusable target or storage (M3)", () => {
    expect(setup({ target: "not a url" }).adapter.dependents).toEqual([]);
    expect(setup({ storage: "https://other.example/" }).adapter.dependents).toEqual([]);
    expect(setup({ storage: `${POD}media/` }).adapter.dependents).toEqual([]);
    expect(setup({ storage: `${POD}decks` }).adapter.dependents).toEqual([]);
    expect(setup({ storage: "not a url" }).adapter.dependents).toEqual([]);
  });

  it("applies the injected dependent check, dropping a dependent it rejects or throws on (M3)", () => {
    const seen: string[] = [];
    const { adapter } = setup({
      dependents: [IMAGE, DRAWING, `${POD}media/c.png`],
      dependentAllowed: (url) => {
        seen.push(url);
        if (url.endsWith("c.png")) throw new Error("boom");
        return url.startsWith(`${POD}media/`);
      },
    });
    expect(adapter.dependents).toEqual([IMAGE]);
    expect(seen).toEqual([IMAGE, DRAWING, `${POD}media/c.png`]);
  });

  it("loads only the target, and only when the extra target check passes", async () => {
    const { adapter } = setup({ targetAllowed: (url) => url.startsWith(`${POD}decks/`) });
    await expect(adapter.load(IMAGE, signal())).rejects.toMatchObject({ code: "unsupported" });
    await expect(adapter.load(`${TARGET}.acl`, signal())).rejects.toMatchObject({
      code: "unsupported",
    });
    const state = await adapter.load(TARGET, signal());
    expect(state).toEqual({
      people: [{ webId: OWNER, role: "owner" }],
      general: { mode: "restricted" },
      canManage: true,
    });
    const refused = setup({ targetAllowed: () => false });
    await expect(refused.adapter.load(TARGET, signal())).rejects.toMatchObject({
      code: "unsupported",
    });
  });

  it.each([
    ["not manageable", { canManage: false }],
    ["read-only", { readOnly: "offline" as const }],
  ])("refuses a target that is %s", async (_label, patch) => {
    const { access, adapter } = setup();
    Object.assign(access.state(TARGET), patch);
    await expect(adapter.load(TARGET, signal())).rejects.toMatchObject({ code: "forbidden" });
    // A failed load revokes write permission from an earlier snapshot.
    await expect(adapter.setPerson(TARGET, BOB, null)).rejects.toMatchObject({
      code: "unsupported",
    });
  });

  it.each([
    ["unreadable", (access: FakeAccess) => access.failLoad.add(DRAWING)],
    [
      "not manageable",
      (access: FakeAccess) => Object.assign(access.state(DRAWING), { canManage: false }),
    ],
  ])("disables grants, naming the dependents, when one is %s", async (_label, breakIt) => {
    const { access, adapter } = setup({ noun: "Image" });
    breakIt(access);
    const state = await adapter.load(TARGET, signal());
    expect(state.grantDisabledReason).toBe(
      "Image access couldn't be checked. You can still remove or reduce access.",
    );
    expect(state.canManage).toBe(true);
  });

  it("uses a generic noun by default", async () => {
    const { access, adapter } = setup();
    access.failLoad.add(IMAGE);
    expect((await adapter.load(TARGET, signal())).grantDisabledReason).toMatch(
      /^Linked file access/,
    );
  });

  it("propagates an abort instead of reporting dependents as unchecked", async () => {
    const { adapter } = setup();
    const controller = new AbortController();
    const access = (adapter as unknown as { access: FakeAccess }).access;
    const original = access.load.bind(access);
    access.load = async (url, abort) => {
      if (url === IMAGE) controller.abort();
      return original(url, abort);
    };
    await expect(adapter.load(TARGET, controller.signal)).rejects.toMatchObject({
      name: "AbortError",
    });
  });
});

describe("DependentSharingAdapter input checks", () => {
  it("refuses writes before a load and for any other URL", async () => {
    const { adapter } = setup();
    await expect(adapter.setPerson(TARGET, BOB, "viewer")).rejects.toMatchObject({
      code: "unsupported",
    });
    await expect(adapter.setGeneral(TARGET, { mode: "restricted" })).rejects.toMatchObject({
      code: "unsupported",
    });
    await adapter.load(TARGET, signal());
    await expect(adapter.setPerson(IMAGE, BOB, "viewer")).rejects.toMatchObject({
      code: "unsupported",
    });
    await expect(adapter.setGeneral(IMAGE, { mode: "restricted" })).rejects.toMatchObject({
      code: "unsupported",
    });
  });

  it.each([
    ["commenter", "commenter" as const, undefined],
    ["manager", "manager" as const, undefined],
    ["an expiry", "viewer" as const, { expires: new Date() }],
    ["a purpose", "viewer" as const, { purpose: "audit" }],
  ])("refuses %s", async (_label, role, opts) => {
    const { access, adapter } = await loaded();
    await expect(adapter.setPerson(TARGET, BOB, role, opts)).rejects.toMatchObject({
      code: "unsupported",
    });
    expect(access.writes()).toEqual([]);
  });

  it.each([
    [{ mode: "signed-in" } as SharingState["general"]],
    [{ mode: "link", role: "commenter" } as SharingState["general"]],
    [{ mode: "link", role: "manager" } as unknown as SharingState["general"]],
  ])("refuses general access %j", async (general) => {
    const { access, adapter } = await loaded();
    await expect(adapter.setGeneral(TARGET, general)).rejects.toMatchObject({
      code: "unsupported",
    });
    expect(access.writes()).toEqual([]);
  });

  it("never changes the owner or an inherited grant", async () => {
    const { access, adapter } = await loaded();
    access
      .state(TARGET)
      .people.push({ webId: CAROL, role: "viewer", inherited: { from: POD, fromName: "alice" } });
    await expect(adapter.setPerson(TARGET, OWNER, null)).rejects.toMatchObject({
      code: "forbidden",
    });
    await expect(adapter.setPerson(TARGET, CAROL, "editor")).rejects.toMatchObject({
      code: "forbidden",
    });
    expect(access.writes()).toEqual([]);
  });
});

describe("DependentSharingAdapter grants", () => {
  it("gives a new person view access to every dependent before the target", async () => {
    const { access, adapter } = await loaded();
    await adapter.setPerson(TARGET, BOB, "editor");
    expect(access.writes()).toEqual([
      ["setPerson", IMAGE, BOB, "viewer", false],
      ["setPerson", DRAWING, BOB, "viewer", false],
      ["setPerson", TARGET, BOB, "editor", false],
    ]);
  });

  it("skips dependents a person can already reach, and existing readers who are listed", async () => {
    const { access, adapter } = await loaded();
    access.state(TARGET).people.push({ webId: CAROL, role: "viewer" });
    access.state(IMAGE).people.push({ webId: BOB, role: "editor" });
    access.state(IMAGE).people.push({ webId: CAROL, role: "viewer" });
    await adapter.setPerson(TARGET, BOB, "viewer");
    expect(access.writes()).toEqual([
      // Carol already reads the target but not the drawing: the grant repairs that too.
      ["setPerson", DRAWING, CAROL, "viewer", false],
      ["setPerson", DRAWING, BOB, "viewer", false],
      ["setPerson", TARGET, BOB, "viewer", false],
    ]);
  });

  it("upgrades viewer to editor through the grant path", async () => {
    const { access, adapter } = await loaded();
    access.state(TARGET).people.push({ webId: BOB, role: "viewer" });
    await adapter.setPerson(TARGET, BOB, "editor");
    expect(access.writes().at(-1)).toEqual(["setPerson", TARGET, BOB, "editor", false]);
  });

  it("refuses a grant asked for as narrow-only", async () => {
    const { access, adapter } = await loaded();
    await expect(
      adapter.setPerson(TARGET, BOB, "viewer", { narrowOnly: true }),
    ).rejects.toMatchObject({ code: "would-grant" });
    await expect(
      adapter.setGeneral(TARGET, { mode: "link" }, { narrowOnly: true }),
    ).rejects.toMatchObject({ code: "would-grant" });
    expect(access.writes()).toEqual([]);
  });

  it.each([
    [
      "dependents-unavailable",
      undefined,
      "Linked file access couldn't be checked. Try again before granting access.",
    ],
    [
      "images-unavailable",
      "images-unavailable" as const,
      "Image access couldn't be checked. Try again before granting access.",
    ],
  ])("writes nothing when any dependent cannot be managed (%s)", async (code, unavailable, message) => {
    const { access, adapter } = await loaded(unavailable ? { unavailable } : {});
    access.failLoad.add(DRAWING);
    const error = await adapter
      .setPerson(TARGET, BOB, "viewer")
      .catch((failure: unknown) => failure);
    expect(error).toBeInstanceOf(ShareError);
    expect(error).toMatchObject({ code, message });
    await expect(adapter.setGeneral(TARGET, { mode: "link" })).rejects.toMatchObject({ code });
    expect(access.writes()).toEqual([]);
  });

  it("opens link access on restricted dependents before the target, as viewer only", async () => {
    const { access, adapter } = await loaded();
    access.state(DRAWING).general = { mode: "link", role: "viewer" };
    await adapter.setGeneral(TARGET, { mode: "link", role: "editor" });
    expect(access.writes()).toEqual([
      ["setGeneral", IMAGE, "link", "viewer", false],
      ["setGeneral", TARGET, "link", "editor", false],
    ]);
    access.calls.length = 0;
    // A wider link role is a grant again; it adds nothing to dependents already linked.
    access.state(TARGET).general = { mode: "link" };
    await adapter.setGeneral(TARGET, { mode: "link", role: "editor" });
    expect(access.writes()).toEqual([["setGeneral", TARGET, "link", "editor", false]]);
  });

  it("shares the dependents with the target's current readers on request", async () => {
    const { access, adapter } = await loaded();
    Object.assign(access.state(TARGET), {
      people: [
        { webId: OWNER, role: "owner" },
        { webId: BOB, role: "editor" },
        { webId: CAROL, role: "commenter" },
      ],
      general: { mode: "link", role: "viewer" },
    });
    await adapter.shareDependents(signal());
    expect(access.writes()).toEqual([
      ["setPerson", IMAGE, BOB, "viewer", false],
      ["setGeneral", IMAGE, "link", "viewer", false],
      ["setPerson", DRAWING, BOB, "viewer", false],
      ["setGeneral", DRAWING, "link", "viewer", false],
    ]);
  });
});

describe("DependentSharingAdapter revocations", () => {
  async function shared() {
    const fixture = await loaded();
    await fixture.adapter.setPerson(TARGET, BOB, "editor");
    await fixture.adapter.setGeneral(TARGET, { mode: "link", role: "editor" });
    fixture.access.calls.length = 0;
    return fixture;
  }

  it("narrows the target first, then each dependent, all narrow-only", async () => {
    const { access, adapter } = await shared();
    await adapter.setPerson(TARGET, BOB, null);
    expect(access.writes()).toEqual([
      ["setPerson", TARGET, BOB, null, true],
      ["setPerson", IMAGE, BOB, null, true],
      ["setPerson", DRAWING, BOB, null, true],
    ]);
    expect((await adapter.load(TARGET, signal())).updateWarning).toBeUndefined();
  });

  it("lowers editor to viewer without touching dependents that are already viewer", async () => {
    const { access, adapter } = await shared();
    await adapter.setPerson(TARGET, BOB, "viewer");
    expect(access.writes()).toEqual([["setPerson", TARGET, BOB, "viewer", true]]);
  });

  it("restricts general access and lowers a link role", async () => {
    const { access, adapter } = await shared();
    await adapter.setGeneral(TARGET, { mode: "link", role: "viewer" });
    expect(access.writes()).toEqual([["setGeneral", TARGET, "link", "viewer", true]]);
    access.calls.length = 0;
    await adapter.setGeneral(TARGET, { mode: "restricted" });
    expect(access.writes()).toEqual([
      ["setGeneral", TARGET, "restricted", undefined, true],
      ["setGeneral", IMAGE, "restricted", undefined, true],
      ["setGeneral", DRAWING, "restricted", undefined, true],
    ]);
  });

  it("reports dependents it could not narrow until a later change settles them", async () => {
    const { access, adapter } = await shared();
    access.failWrite.set(IMAGE, { commit: false });
    access.ignoreWrite.add(DRAWING);
    await adapter.setPerson(TARGET, BOB, null);
    expect(access.state(TARGET).people.some((person) => person.webId === BOB)).toBe(false);
    expect((await adapter.load(TARGET, signal())).updateWarning).toBe(
      `Linked file access couldn't be confirmed: ${IMAGE}, ${DRAWING}`,
    );
    // A dependent whose policy cannot even be read stays unconfirmed too.
    access.failWrite.clear();
    access.ignoreWrite.clear();
    access.failLoad.add(DRAWING);
    await adapter.setPerson(TARGET, BOB, null);
    expect((await adapter.load(TARGET, signal())).updateWarning).toBe(
      `Linked file access couldn't be confirmed: ${DRAWING}`,
    );
    access.failLoad.clear();
    await adapter.setPerson(TARGET, BOB, null);
    expect((await adapter.load(TARGET, signal())).updateWarning).toBeUndefined();
  });

  it("goes on to the dependents when the target write landed but its answer was lost", async () => {
    const { access, adapter } = await shared();
    access.failWrite.set(TARGET, { commit: true });
    await adapter.setGeneral(TARGET, { mode: "restricted" });
    expect(access.state(IMAGE).general.mode).toBe("restricted");
    expect(access.state(DRAWING).general.mode).toBe("restricted");
  });

  it("rethrows a failed target write that did not land, keeping every dependent unconfirmed", async () => {
    const { access, adapter } = await shared();
    const failure = new ShareError("network");
    access.failWrite.set(TARGET, { commit: false, error: failure });
    await expect(adapter.setPerson(TARGET, BOB, null)).rejects.toBe(failure);
    expect(access.writes()).toEqual([["setPerson", TARGET, BOB, null, true]]);
    access.failWrite.clear();
    expect((await adapter.load(TARGET, signal())).updateWarning).toBe(
      `Linked file access couldn't be confirmed: ${IMAGE}, ${DRAWING}`,
    );
  });

  it("reports a conflict when a write succeeded but the target still grants access", async () => {
    const { access, adapter } = await shared();
    access.ignoreWrite.add(TARGET);
    await expect(adapter.setPerson(TARGET, BOB, null)).rejects.toMatchObject({ code: "conflict" });
  });

  it("prefers the write error when the read-back also fails, and the read error otherwise", async () => {
    const { access, adapter } = await shared();
    const failure = new ShareError("network");
    access.failWrite.set(TARGET, { commit: true, error: failure });
    const original = access.load.bind(access);
    let failReads = false;
    access.load = async (url, abort) => {
      if (failReads && url === TARGET) throw new ShareError("forbidden");
      return original(url, abort);
    };
    const realSet = access.setPerson.bind(access);
    access.setPerson = async (...args) => {
      try {
        await realSet(...args);
      } finally {
        if (args[0] === TARGET) failReads = true;
      }
    };
    await expect(adapter.setPerson(TARGET, BOB, null)).rejects.toBe(failure);
    failReads = false;
    access.failWrite.clear();
    access.states.get(TARGET)?.people.push({ webId: BOB, role: "editor" });
    // The adapter needs a fresh load after a failed one.
    await adapter.load(TARGET, signal());
    await expect(adapter.setPerson(TARGET, BOB, null)).rejects.toMatchObject({ code: "forbidden" });
  });

  it("passes a typed would-grant refusal through and restores the earlier record", async () => {
    const { access, adapter } = await shared();
    access.ignoreWrite.add(DRAWING);
    await adapter.setPerson(TARGET, BOB, null);
    access.ignoreWrite.clear();
    // Storage changed under the dialog: the target no longer lists Bob, so "viewer" widens.
    const realSet = access.setPerson.bind(access);
    access.setPerson = async (url, webId, role, opts) => {
      if (url === TARGET && opts?.narrowOnly) throw new ShareError("would-grant");
      return realSet(url, webId, role, opts);
    };
    access.state(TARGET).people.push({ webId: BOB, role: "editor" });
    await adapter.load(TARGET, signal());
    await expect(adapter.setPerson(TARGET, BOB, "viewer")).rejects.toMatchObject({
      code: "would-grant",
    });
    expect((await adapter.load(TARGET, signal())).updateWarning).toBe(
      `Linked file access couldn't be confirmed: ${DRAWING}`,
    );
    // With no earlier record, the refusal leaves none behind.
    await expect(adapter.setGeneral(TARGET, { mode: "restricted" })).resolves.toBeUndefined();
    access.setGeneral = async () => {
      throw new ShareError("would-grant");
    };
    await expect(adapter.setGeneral(TARGET, { mode: "restricted" })).rejects.toMatchObject({
      code: "would-grant",
    });
    expect((await adapter.load(TARGET, signal())).updateWarning).toBe(
      `Linked file access couldn't be confirmed: ${DRAWING}`,
    );
  });
});

describe("DependentSharingAdapter write signals (sst-5a2f)", () => {
  it("passes the caller's signal to every widening and target write", async () => {
    const { access, adapter } = await loaded();
    const controller = new AbortController();
    await adapter.setPerson(TARGET, BOB, "viewer", { signal: controller.signal });
    await adapter.setGeneral(
      TARGET,
      { mode: "link", role: "viewer" },
      { signal: controller.signal },
    );
    expect(access.signals.length).toBeGreaterThan(0);
    expect(access.signals.every((given) => given === controller.signal)).toBe(true);
  });
  it("stops a cancelled grant before any write", async () => {
    const { access, adapter } = await loaded();
    const controller = new AbortController();
    controller.abort();
    await expect(
      adapter.setPerson(TARGET, BOB, "viewer", { signal: controller.signal }),
    ).rejects.toBeDefined();
    expect(access.writes()).toEqual([]);
  });
});

describe("symbolic group edits", () => {
  const id = `${POD}groups/team.ttl#this`;
  async function groupAccess(options?: Parameters<typeof setup>[0]) {
    const { access, adapter } = await loaded(options);
    const writes: [string, string, string | null][] = [];
    const setGroup: NonNullable<SharingAdapter["setGroup"]> = async (url, id, role) => {
      writes.push([url, id, role]);
      const state = access.state(url);
      state.groups = role ? [id] : [];
      state.groupRoles = role ? new Map([[id, role]]) : new Map();
    };
    Object.assign(access, { setGroup });
    for (const url of [TARGET, IMAGE, DRAWING]) access.state(url).groupRoles = new Map();
    return { access, adapter, writes };
  }

  it("refuses an unverified group, an unsupported file adapter or a widening during removal", async () => {
    const unsupported = await loaded();
    await expect(unsupported.adapter.setGroup(TARGET, id, null)).rejects.toMatchObject({
      code: "unsupported",
    });
    const { adapter, access, writes } = await groupAccess();
    await expect(
      adapter.setGroup(TARGET, id, "editor", { narrowOnly: true }),
    ).rejects.toMatchObject({ code: "would-grant" });
    access.state(DRAWING).groups = [id];
    await expect(adapter.setGroup(TARGET, id, "viewer")).rejects.toMatchObject({
      code: "unsupported",
    });
    delete access.state(DRAWING).groupRoles;
    await expect(adapter.setGroup(TARGET, id, "viewer")).rejects.toMatchObject({
      code: "unsupported",
    });
    expect(writes).toEqual([]);
  });

  it("keeps the app's picture restrictions and never expands a group or an unrelated link", async () => {
    const { adapter, access, writes } = await groupAccess({ mayWiden: (url) => url === IMAGE });
    access.state(TARGET).general = { mode: "link", role: "editor" };
    access.state(TARGET).people.push({ webId: BOB, role: "viewer" });
    await adapter.setGroup(TARGET, id, "viewer");
    await adapter.setGroup(TARGET, id, "editor");
    expect(writes).toEqual([
      [IMAGE, id, "viewer"],
      [TARGET, id, "viewer"],
      [TARGET, id, "editor"],
    ]);
    await adapter.setGroup(TARGET, id, "viewer", { narrowOnly: true });
    await adapter.setGroup(TARGET, id, null);
    expect(writes.slice(3)).toEqual([
      [TARGET, id, "viewer"],
      [TARGET, id, null],
      [IMAGE, id, null],
    ]);
    expect(access.calls.every(([kind]) => kind === "load")).toBe(true);
  });

  it("never promotes a Viewer picture on an Editor retry, and can still lower an older grant", async () => {
    const { adapter, access, writes } = await groupAccess();
    await adapter.setGroup(TARGET, id, "editor");
    writes.length = 0;
    await adapter.setGroup(TARGET, id, "editor");
    expect(writes).toEqual([[TARGET, id, "editor"]]);
    expect(access.state(IMAGE).groupRoles?.get(id)).toBe("viewer");
    access.state(IMAGE).groupRoles = new Map([[id, "editor"]]);
    writes.length = 0;
    await adapter.setGroup(TARGET, id, "viewer", { narrowOnly: true });
    expect(writes).toEqual([
      [TARGET, id, "viewer"],
      [IMAGE, id, "viewer"],
    ]);
  });
});

it("checks the app's own rule for every linked file before widening", async () => {
  const { adapter, access } = await loaded({ mayWiden: (url) => url === IMAGE });
  await adapter.setGeneral(TARGET, { mode: "link", role: "viewer" });
  expect(access.state(IMAGE).general.mode).toBe("link");
  expect(access.state(DRAWING).general.mode).toBe("restricted");
});
