// AUTHORED-BY Claude Opus 5.6
import { emptyScene } from "@jeswr/excalidraw-scene";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { activateDraftOwner, BoardDrafts } from "../src/apps/whiteboard/lib/drafts";
import type { Board } from "../src/apps/whiteboard/lib/drawing-io";
import { OpenedBoards } from "../src/apps/whiteboard/lib/opened-boards";

const ME = "https://alice.example/profile/card#me";
const ROOT = "https://alice.example/";
const board = (n: number) => `https://bob.example/whiteboards/b${n}.ttl`;
beforeEach(() => {
  const kept = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
    removeItem: (key: string) => void kept.delete(key),
    key: (i: number) => [...kept.keys()][i] ?? null,
    get length() {
      return kept.size;
    },
  });
});
afterEach(() => vi.unstubAllGlobals());

it("lists the last opened board first, each once, until it is taken off", () => {
  const opened = new OpenedBoards(ME, ROOT);
  expect(opened.list()).toEqual([]);
  opened.remember(board(1), "Shed", 1);
  opened.remember(board(2), "Garden", 2);
  expect(opened.remember(board(1), "Big shed", 3)).toEqual([
    { url: board(1), title: "Big shed", opened: 3 },
    { url: board(2), title: "Garden", opened: 2 },
  ]);
  expect(new OpenedBoards(ME, ROOT).list()).toHaveLength(2);
  expect(new OpenedBoards("https://carol.example/#me", ROOT).list()).toEqual([]);
  expect(opened.forget(board(1)).map(({ title }) => title)).toEqual(["Garden"]);
});
it("keeps the last 50, and nothing that is not someone else's board", () => {
  const opened = new OpenedBoards(ME, ROOT);
  for (let i = 0; i < 60; i++) opened.remember(board(i), `Board ${i}`);
  expect(opened.list()).toHaveLength(50);
  expect(opened.list()[0]?.title).toBe("Board 59");
  const key = localStorage.key(0) as string;
  const good = { url: board(1), title: "Shed", opened: 1 };
  localStorage.setItem(
    key,
    JSON.stringify([
      null,
      { ...good, url: 4 },
      { ...good, url: `${ROOT}whiteboards/mine.ttl` },
      { ...good, url: "javascript:alert(1)" },
      { ...good, title: null },
      { ...good, opened: "today" },
      good,
    ]),
  );
  expect(opened.list()).toEqual([good]);
  localStorage.setItem(key, "{");
  expect(opened.list()).toEqual([]);
});
it("says which boards have changes that only this browser has", () => {
  activateDraftOwner(localStorage, ME);
  const opened = new OpenedBoards(ME, ROOT);
  expect(opened.unsent(board(1))).toBe(false);
  new BoardDrafts(localStorage, ME, board(1)).write({
    id: board(1),
    title: "Shed",
    scene: emptyScene(),
    descriptor: board(1),
    blob: "https://bob.example/whiteboards/b1.excalidraw",
    etag: '"1"',
    descriptorEtag: null,
    metadata: { sceneDocument: "https://bob.example/whiteboards/b1.excalidraw" },
  } as Board);
  expect([opened.unsent(board(1)), opened.unsent(board(2))]).toEqual([true, false]);
  // Signing out clears the list and keeps the changes, which are to be found again.
  expect(opened.list()).toEqual([{ url: board(1), title: "Shed", opened: null }]);
  opened.remember(board(1), "Shed", 1);
  expect(opened.list()).toEqual([{ url: board(1), title: "Shed", opened: 1 }]);
  opened.forget(board(1));
  localStorage.setItem(localStorage.key(1) as string, "{");
  expect(opened.list()).toEqual([]);
});
it("goes without a list when the browser stores nothing", () => {
  // A browser that blocks storage refuses at the first mention of it.
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    get() {
      throw new Error("blocked");
    },
  });
  const opened = new OpenedBoards(ME, ROOT);
  expect(opened.remember(board(1), "Shed")).toEqual([]);
  expect(opened.unsent(board(1))).toBe(false);
});
