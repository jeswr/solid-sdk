// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { StoredNote } from "../src/apps/notes/lib/model/store";
import { QUEUED_NOTE_PREFIX } from "../src/apps/notes/lib/offline/capture-queue";
import { act, click, h, key, mount } from "./drive-ui-dom";

const mocks = vi.hoisted(() => ({ context: {} as Record<string, unknown> }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/notes",
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock("../src/apps/notes/state/notes-context", () => ({ useNotesContext: () => mocks.context }));
vi.mock("../src/apps/notes/components/capture-bar", () => ({ CaptureBar: () => null }));

const { NotesGrid } = await import("../src/apps/notes/components/notes-grid");
const { ShortcutsProvider } = await import("../src/shell/shortcuts/provider");

const note = (index: number, extra: Partial<StoredNote> = {}): StoredNote => ({
  url: `https://pod.example/notes/${index}.ttl`,
  title: `Note ${index}`,
  body: "<p>Words</p>",
  labels: [],
  format: "text/html",
  location: "active",
  revisions: [],
  etag: '"v1"',
  modified: new Date(Date.UTC(2026, 0, 1) - index * 60_000).toISOString(),
  ...extra,
});
const observers = new Set<{ callback: IntersectionObserverCallback; targets: Set<Element> }>();
/** The end of the drawn cards comes near the window. */
const reachEnd = () =>
  act(() => {
    const end = document.querySelector(".notes-more");
    for (const { callback, targets } of [...observers])
      if (end && targets.has(end))
        callback([{ isIntersecting: true } as IntersectionObserverEntry], {} as never);
  });
const cards = () => document.querySelectorAll(".notes-card").length;
const button = (name: string) =>
  [...document.querySelectorAll<HTMLButtonElement>("button")].find(
    (element) =>
      element.textContent?.trim() === name || element.getAttribute("aria-label") === name,
  ) as HTMLButtonElement;
const render = (props: object = {}) =>
  h(ShortcutsProvider, { children: h(NotesGrid, props as never) });

beforeEach(() => {
  observers.clear();
  localStorage.clear();
  Object.assign(globalThis, {
    IntersectionObserver: class {
      own: { callback: IntersectionObserverCallback; targets: Set<Element> };
      constructor(callback: IntersectionObserverCallback) {
        this.own = { callback, targets: new Set() };
        observers.add(this.own);
      }
      observe(element: Element) {
        this.own.targets.add(element);
      }
      disconnect() {
        observers.delete(this.own);
      }
    },
  });
  const notes = Array.from({ length: 200 }, (_, index) => note(index));
  mocks.context = {
    notes,
    labels: ["Garden", "Work"],
    prefs: {
      pinned: [notes[3]?.url, notes[150]?.url],
      colours: {},
      view: "grid",
      order: [],
      showTicked: false,
    },
    session: {
      storageUrl: "https://pod.example/",
      fetch: vi.fn(),
      webId: "https://pod.example/#me",
    },
    active: { data: notes },
    archived: { data: [] },
    trashed: { data: [] },
    updatePrefs: vi.fn(),
    openNote: vi.fn(),
    wantSharing: vi.fn(),
    wantAllSharing: vi.fn(),
    offlineChanges: { queue: vi.fn() },
  };
});
afterEach(() => Reflect.deleteProperty(globalThis, "IntersectionObserver"));

it("shows only this device's new notes before a first read and when the list is unavailable", async () => {
  const local = note(1, {
    url: `https://pod.example/notes/${QUEUED_NOTE_PREFIX}first.ttl`,
    etag: null,
  });
  const refresh = vi.fn();
  Object.assign(mocks.context, { notes: [local, note(2)], active: { loading: true }, refresh });
  const ui = await mount(render());
  expect(cards()).toBe(1);
  expect(document.querySelector(".notes-card")?.textContent).toContain("Saved on this device");
  expect(document.body.textContent).toContain("Loading your other notes");
  mocks.context.active = { error: new Error("Offline") };
  await ui.render(render());
  expect(cards()).toBe(1);
  expect(document.body.textContent).toContain("Your other notes couldn't be loaded");
  expect(document.body.textContent).not.toContain("Note 2");
  await click(button("Retry"));
  expect(refresh).toHaveBeenCalledOnce();
  mocks.context.active = { data: [note(2)] };
  await ui.render(render());
  expect(cards()).toBe(2);
  expect(document.body.textContent).not.toContain("Your other notes couldn't be loaded");
});

it("draws a long list as far as it is read, and starts again in another view", async () => {
  const ui = await mount(render());
  expect(cards()).toBe(60);
  expect(document.querySelectorAll('[aria-label="Pinned"] .notes-card')).toHaveLength(2);
  await reachEnd();
  expect(cards()).toBe(120);
  await reachEnd();
  await reachEnd();
  expect(cards()).toBe(200);
  expect(document.querySelector(".notes-more")).toBeNull();
  await ui.render(render({ view: "search", filters: { q: "words" } }));
  expect(document.querySelector(".notes-search-count")?.textContent).toBe("200 notes found");
  expect(cards()).toBe(60);
});

it("asks about sharing for the cards near the window only, unless a sharing filter needs all", async () => {
  const ui = await mount(render());
  expect(mocks.context.wantSharing).not.toHaveBeenCalled();
  expect(mocks.context.wantAllSharing).not.toHaveBeenCalledWith(true);
  await ui.render(render({ view: "search", filters: { q: "words" } }));
  expect(mocks.context.wantAllSharing).not.toHaveBeenCalledWith(true);
  await ui.render(render({ view: "search", filters: { q: "", shared: "any" } }));
  expect(mocks.context.wantAllSharing).toHaveBeenLastCalledWith(true);
  await ui.render(render());
  expect(mocks.context.wantAllSharing).toHaveBeenLastCalledWith(false);
});

it("goes to a card further down by keyboard, drawing it first", async () => {
  await mount(render());
  await key(document.body, "k");
  expect(document.activeElement?.closest<HTMLElement>(".notes-card")?.dataset.noteUrl).toBe(
    "https://pod.example/notes/199.ttl",
  );
});

it("selects every note, also those not drawn yet", async () => {
  await mount(render());
  await click(document.querySelector('[aria-label="Select Note 0"]') as Element);
  expect(document.querySelector("h1")?.textContent).toBe("1 selected");
  await click(button("Select all"));
  expect(document.querySelector("h1")?.textContent).toBe("200 selected");
  expect(button("Select all")).toBeUndefined();
  await key(document.body, "Escape");
  await act(() => document.querySelector<HTMLElement>(".notes-card-body")?.focus());
  await act(() =>
    document.activeElement?.dispatchEvent(
      new KeyboardEvent("keydown", { key: "a", ctrlKey: true, bubbles: true, cancelable: true }),
    ),
  );
  expect(document.querySelector("h1")?.textContent).toBe("200 selected");
  await click(button("Labels"));
  expect(
    [...document.querySelectorAll<HTMLOptionElement>("datalist option")].map((item) => item.value),
  ).toEqual(["Garden", "Work"]);
});

it("offers notes with a similar word when none has the word, and says so", async () => {
  mocks.context.notes = [note(0, { title: "Restaurant in Porto" }), note(1), note(2)];
  await mount(render({ view: "search", filters: { q: "restuarant" } }));
  expect(cards()).toBe(1);
  expect(document.querySelector(".notes-search-count")?.textContent).toBe(
    "No note has “restuarant”. 1 note has a similar word.",
  );
});
