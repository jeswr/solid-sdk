// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
// Whiteboard sharing (sst-af5c): a board is shared with its canvas through the shell's
// DependentSharingAdapter, and only a canvas in the board's own folder is ever shared with it.
import { expect, it } from "vitest";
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
  const adapter = new BoardSharingAdapter({ descriptor: BOARD, blob: CANVAS }, session);
  expect(
    (adapter as unknown as { access: SharingAdapter }).access instanceof VerifiedWacSharingAdapter,
  ).toBe(true);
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
