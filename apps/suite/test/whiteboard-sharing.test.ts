// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
// Whiteboard sharing (sst-af5c): a board is shared with its canvas through the shell's
// DependentSharingAdapter, and only a canvas in the board's own folder is ever shared with it.
import { expect, it, vi } from "vitest";
import { BoardSharingAdapter, canShare } from "../src/apps/whiteboard/lib/sharing";
import { DependentSharingAdapter } from "../src/shell/share/dependent-adapter";
import {
  ShareError,
  type ShareRole,
  type ShareWriteOptions,
  type SharingAdapter,
  type SharingState,
} from "../src/shell/share/types";
import { VerifiedWacSharingAdapter } from "../src/shell/share/verified-wac-adapter";

const POD = "https://pod.example/";
const OWNER = `${POD}profile/card#me`;
const BOB = "https://bob.example/profile/card#me";
const BOARD = `${POD}whiteboards/b1.ttl`;
const CANVAS = `${POD}whiteboards/b1.excalidraw`;
const session = { fetch: globalThis.fetch, storageUrl: POD, webId: OWNER, mode: "pod" };
const signal = () => new AbortController().signal;

class FakeAccess implements SharingAdapter {
  readonly calls: unknown[][] = [];
  readonly states = new Map<string, SharingState>();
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
  async load(url: string) {
    return structuredClone(this.state(url));
  }
  async setPerson(url: string, webId: string, role: ShareRole | null, opts?: ShareWriteOptions) {
    this.calls.push(["setPerson", url, webId, role, opts?.narrowOnly ?? false]);
    const state = this.state(url);
    const current = state.people.find((person) => person.webId === webId);
    if (opts?.narrowOnly && role && !current) throw new ShareError("would-grant");
    state.people = state.people.filter((person) => person.webId !== webId);
    if (role) state.people.push({ webId, role });
  }
  async setGeneral(url: string, general: SharingState["general"]) {
    this.calls.push(["setGeneral", url, general.mode]);
    this.state(url).general = structuredClone(general);
  }
}

it("shares the canvas before the board and narrows the board before the canvas", async () => {
  const access = new FakeAccess();
  const adapter = new BoardSharingAdapter({ descriptor: BOARD, blob: CANVAS }, session, access);
  expect(adapter).toBeInstanceOf(DependentSharingAdapter);
  expect(adapter.dependents).toEqual([CANVAS]);
  await adapter.load(BOARD, signal());
  await adapter.setPerson(BOARD, BOB, "editor");
  await adapter.setPerson(BOARD, BOB, null);
  expect(access.calls).toEqual([
    ["setPerson", CANVAS, BOB, "editor", false],
    ["setPerson", BOARD, BOB, "editor", false],
    ["setPerson", BOARD, BOB, null, true],
    ["setPerson", CANVAS, BOB, null, true],
  ]);
  await expect(adapter.load(CANVAS, signal())).rejects.toMatchObject({ code: "unsupported" });
});

it("lets an editor write the canvas before the board, once, and by link too", async () => {
  const access = new FakeAccess();
  const adapter = new BoardSharingAdapter({ descriptor: BOARD, blob: CANVAS }, session, access);
  await adapter.setPerson(BOARD, BOB, "editor", { signal: signal() });
  await adapter.setPerson(BOARD, BOB, "editor");
  await adapter.setGeneral(BOARD, { mode: "link", role: "editor" });
  await adapter.setGeneral(BOARD, { mode: "link", role: "editor" }, { signal: signal() });
  const written = access.calls.filter(([, url]) => url === CANVAS);
  expect(written).toEqual([
    ["setPerson", CANVAS, BOB, "editor", false],
    ["setGeneral", CANVAS, "link"],
  ]);
  expect(access.state(CANVAS).general).toEqual({ mode: "link", role: "editor" });
  access.calls.length = 0;
  // Closing the link is the shell's own narrowing, the board before its canvas.
  await adapter.setGeneral(BOARD, { mode: "restricted" });
  expect(access.calls[0]).toEqual(["setGeneral", BOARD, "restricted"]);
});

it("gives nobody the board when its canvas can't be shared", async () => {
  const access = new FakeAccess();
  access.states.set(CANVAS, {
    people: [{ webId: OWNER, role: "owner" }],
    general: { mode: "restricted" },
    canManage: false,
  });
  const adapter = new BoardSharingAdapter({ descriptor: BOARD, blob: CANVAS }, session, access);
  await expect(adapter.setPerson(BOARD, BOB, "editor")).rejects.toBeInstanceOf(ShareError);
  await expect(adapter.setGeneral(BOARD, { mode: "link", role: "editor" })).rejects.toBeInstanceOf(
    ShareError,
  );
  expect(access.calls).toEqual([]);
});

it.each([
  ["another folder", `${POD}private/b1.excalidraw`],
  ["a subfolder", `${POD}whiteboards/old/b1.excalidraw`],
  ["a file that is not a canvas", `${POD}whiteboards/notes.ttl`],
  ["the board itself", BOARD],
  ["a folder", `${POD}whiteboards/`],
])("never shares a canvas named in %s", (_name, blob) => {
  const adapter = new BoardSharingAdapter({ descriptor: BOARD, blob }, session, new FakeAccess());
  expect(adapter.dependents).toEqual([]);
});

it("uses the verified WAC adapter by default and says Canvas in its messages", async () => {
  const load = vi.spyOn(VerifiedWacSharingAdapter.prototype, "load");
  load.mockResolvedValue(new FakeAccess().state(BOARD));
  const fetch = async (url: RequestInfo | URL) =>
    new Response(null, { headers: { link: `<${url}.acl>; rel="acl"` } });
  const adapter = new BoardSharingAdapter(
    { descriptor: BOARD, blob: CANVAS },
    { ...session, fetch },
  );
  await adapter.load(BOARD, signal());
  expect(load.mock.calls.map(([url]) => url)).toEqual([BOARD, CANVAS]);
  load.mockRestore();
  const access = new FakeAccess();
  access.load = async (url) => {
    if (url === CANVAS) throw new ShareError("network");
    return structuredClone(access.state(url));
  };
  const failing = new BoardSharingAdapter({ descriptor: BOARD, blob: CANVAS }, session, access);
  expect((await failing.load(BOARD, signal())).grantDisabledReason).toMatch(/^Canvas access/);
});

it("offers sharing only for a board whose canvas has its own name", () => {
  expect(canShare({ descriptor: BOARD, blob: CANVAS })).toBe(true);
  expect(canShare({ descriptor: BOARD, blob: `${POD}whiteboards/b2.excalidraw` })).toBe(false);
  expect(canShare({ descriptor: "", blob: "" })).toBe(false);
});

it("takes back the canvas access it gave when the board itself could not be shared", async () => {
  const access = new FakeAccess();
  const adapter = new BoardSharingAdapter({ descriptor: BOARD, blob: CANVAS }, session, access);
  const refuse = (url: string) => {
    if (url === BOARD) throw new ShareError("network");
  };
  const { setPerson, setGeneral } = access;
  access.setPerson = async (...args) => {
    refuse(args[0]);
    await setPerson.apply(access, args);
  };
  access.setGeneral = async (...args) => {
    refuse(args[0]);
    await setGeneral.apply(access, args);
  };
  await expect(adapter.setPerson(BOARD, BOB, "editor")).rejects.toMatchObject({ code: "network" });
  expect(access.state(CANVAS).people.map(({ webId }) => webId)).toEqual([OWNER]);
  const byLink = adapter.setGeneral(BOARD, { mode: "link", role: "editor" });
  await expect(byLink).rejects.toMatchObject({ code: "network" });
  expect(access.state(CANVAS).general).toEqual({ mode: "restricted" });
  // Someone who could already see the drawing still can, and no more than that.
  access.state(CANVAS).people.push({ webId: BOB, role: "viewer" });
  await expect(adapter.setPerson(BOARD, BOB, "editor")).rejects.toThrow();
  expect(access.state(CANVAS).people.at(-1)).toEqual({ webId: BOB, role: "viewer" });
  expect((await adapter.load(BOARD, signal())).updateWarning).toBeUndefined();
});

it("names a canvas it could not put back, until sharing works again", async () => {
  const access = new FakeAccess();
  const adapter = new BoardSharingAdapter({ descriptor: BOARD, blob: CANVAS }, session, access);
  const { setPerson, load } = access;
  let offline = false;
  access.setPerson = async (...args) => {
    if (args[0] === BOARD) offline = true;
    if (offline) throw new ShareError("network");
    await setPerson.apply(access, args);
  };
  access.load = async (url) => {
    if (offline) throw new ShareError("network");
    return load.call(access, url);
  };
  await expect(adapter.setPerson(BOARD, BOB, "editor")).rejects.toMatchObject({ code: "network" });
  offline = false;
  access.setPerson = setPerson;
  expect((await adapter.load(BOARD, signal())).updateWarning).toContain(CANVAS);
  // Sharing with somebody else says nothing about Bob.
  await adapter.setPerson(BOARD, "https://carol.example/#me", "editor");
  await adapter.setGeneral(BOARD, { mode: "link", role: "editor" });
  expect((await adapter.load(BOARD, signal())).updateWarning).toContain(CANVAS);
  await adapter.setPerson(BOARD, BOB, "editor");
  expect((await adapter.load(BOARD, signal())).updateWarning).toBeUndefined();
});

it("takes the leftover access back when that person, or the link, is next made a viewer", async () => {
  const access = new FakeAccess();
  const adapter = new BoardSharingAdapter({ descriptor: BOARD, blob: CANVAS }, session, access);
  const { setPerson, setGeneral } = access;
  /** The board can't be shared, and the canvas can be widened but not put back. */
  const failing = (on: boolean) => {
    access.setPerson = async (url, webId, role, opts) => {
      if (on && (url === BOARD || opts?.narrowOnly)) throw new ShareError("network");
      await setPerson.call(access, url, webId, role, opts);
    };
    access.setGeneral = async (url, general) => {
      if (on && (url === BOARD || general.role !== "editor")) throw new ShareError("network");
      await setGeneral.call(access, url, general);
    };
  };
  const warning = async () => (await adapter.load(BOARD, signal())).updateWarning;
  failing(true);
  await expect(adapter.setPerson(BOARD, BOB, "editor")).rejects.toThrow();
  await expect(adapter.setGeneral(BOARD, { mode: "link", role: "editor" })).rejects.toThrow();
  expect(await warning()).toContain(CANVAS);
  // The board can be shared again, but the canvas still can't be narrowed.
  access.setPerson = async (url, webId, role, opts) => {
    if (opts?.narrowOnly) throw new ShareError("network");
    await setPerson.call(access, url, webId, role, opts);
  };
  await adapter.setPerson(BOARD, BOB, "viewer");
  expect(await warning()).toContain(CANVAS);
  failing(false);
  await adapter.setPerson(BOARD, BOB, "viewer");
  await adapter.setGeneral(BOARD, { mode: "link", role: "viewer" });
  expect(await warning()).toBeUndefined();
  expect(access.state(CANVAS).people.at(-1)).toEqual({ webId: BOB, role: "viewer" });
  expect(access.state(CANVAS).general.role).toBe("viewer");
  // With nothing left over, making someone a viewer leaves the canvas to the shell.
  access.calls.length = 0;
  await adapter.setPerson(BOARD, BOB, "viewer");
  expect(access.calls.filter(([, url]) => url === CANVAS)).toEqual([]);
});

it("leaves the canvas alone when the board was shared after all, though the answer was lost", async () => {
  const access = new FakeAccess();
  const adapter = new BoardSharingAdapter({ descriptor: BOARD, blob: CANVAS }, session, access);
  const { setPerson } = access;
  access.setPerson = async (...args) => {
    await setPerson.apply(access, args);
    if (args[0] === BOARD) throw new ShareError("network");
  };
  await expect(adapter.setPerson(BOARD, BOB, "editor")).rejects.toMatchObject({ code: "network" });
  expect(access.state(CANVAS).people.at(-1)).toEqual({ webId: BOB, role: "editor" });
});
