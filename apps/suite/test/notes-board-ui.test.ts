// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NotesPreferences } from "../src/apps/notes/lib/model/prefs";
import type { StoredNote } from "../src/apps/notes/lib/model/store";
import { LONG_PRESS_MS } from "../src/apps/notes/state/use-long-press";
import { act, click, h, key, mount } from "./drive-ui-dom";

const mocks = vi.hoisted(() => ({
  context: {} as Record<string, unknown>,
  toast: { error: vi.fn(), success: vi.fn(), dismiss: vi.fn() },
}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/notes",
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock("../src/apps/notes/state/notes-context", () => ({ useNotesContext: () => mocks.context }));
vi.mock("@jeswr/suite-ui", async (original) => ({
  ...(await original<typeof import("@jeswr/suite-ui")>()),
  toast: mocks.toast,
}));
vi.mock("../src/apps/notes/components/capture-bar", () => ({
  CaptureBar: () => h("input", { "aria-label": "Take a note" }),
}));
const { NotesGrid } = await import("../src/apps/notes/components/notes-grid");
const { ShortcutsProvider } = await import("../src/shell/shortcuts/provider");

const note = (title: string, extra: Partial<StoredNote> = {}): StoredNote => ({
  url: `https://pod.example/notes/${title}.ttl`,
  title,
  body: "",
  labels: [],
  format: "text/html",
  location: "active",
  revisions: [],
  etag: '"v1"',
  ...extra,
});
let prefs: NotesPreferences;
let notes: StoredNote[];
let ui: Awaited<ReturnType<typeof mount>>;
const tree = (view = "active") =>
  h(ShortcutsProvider, { children: h(NotesGrid, { view } as never) });
const redraw = () => {
  mocks.context = { ...mocks.context, prefs, notes };
  return ui.render(tree());
};
const titles = () =>
  [...document.querySelectorAll(".notes-card h3")].map((element) => element.textContent);
const card = (title: string) =>
  [...document.querySelectorAll<HTMLElement>(".notes-card")].find(
    (element) => element.querySelector("h3")?.textContent === title,
  ) as HTMLElement;
const button = (name: string, root: ParentNode = document) =>
  [...root.querySelectorAll<HTMLButtonElement>('button, [role="menuitem"]')].find(
    (item) => item.getAttribute("aria-label") === name || item.textContent?.trim() === name,
  ) as HTMLButtonElement;
const pointer = (
  target: EventTarget,
  type: string,
  clientX: number,
  clientY: number,
  pointerType = "mouse",
) => {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX, clientY });
  Object.defineProperty(event, "pointerType", { value: pointerType });
  Object.defineProperty(event, "isPrimary", { value: true });
  return act(() => target.dispatchEvent(event));
};
const store = () =>
  mocks.context as unknown as {
    move: ReturnType<typeof vi.fn>;
    mutations: { save: ReturnType<typeof vi.fn> };
    openNote: ReturnType<typeof vi.fn>;
  };

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  prefs = {
    pinned: [note("Pinned").url],
    colours: {},
    view: "grid",
    order: [],
    showTicked: false,
  };
  notes = [note("Pinned"), note("Alpha"), note("Beta"), note("Gamma")];
  const resource = { data: notes, loading: false, error: undefined };
  mocks.context = {
    notes,
    prefs,
    labels: [],
    session: {
      storageUrl: "https://pod.example/",
      fetch: vi.fn(),
      webId: "https://pod.example/#me",
    },
    active: resource,
    archived: { ...resource, data: [] },
    trashed: { ...resource, data: [] },
    refresh: vi.fn(async () => {}),
    commit: vi.fn(),
    store: {},
    updatePrefs: vi.fn((change: (value: NotesPreferences) => NotesPreferences) => {
      prefs = change(prefs);
    }),
    move: vi.fn(async (item: StoredNote, action: string) => ({
      ...item,
      url: item.url.replace("/notes/", `/notes/${action}/`),
      reminder: undefined,
    })),
    mutations: { save: vi.fn(async (item: StoredNote, changes) => ({ ...item, ...changes })) },
    pin: vi.fn(),
    colour: vi.fn(),
    openNote: vi.fn(),
    openShare: vi.fn(),
    create: vi.fn(),
    attempt: (work: () => Promise<unknown>) => void work(),
    offlineChanges: { queue: vi.fn() },
  };
});

/** The Undo of the last message, pressed. */
const undo = () =>
  act(async () => {
    const [, options] = mocks.toast.success.mock.lastCall as [
      string,
      { action: { label: string; onClick: () => void } },
    ];
    expect(options.action.label).toBe("Undo");
    options.action.onClick();
  });

describe("reordering cards", () => {
  it("leaves the places of notes that are not shown here as they are", async () => {
    const url = (title: string) => note(title).url;
    // One is archived and still loading, the other is not on this device while offline.
    prefs = { ...prefs, order: ["Gamma", "Older", "Alpha", "Beta", "Archived"].map(url) };
    mocks.context = { ...mocks.context, prefs };
    ui = await mount(tree());
    expect(titles()).toEqual(["Pinned", "Gamma", "Alpha", "Beta"]);
    await act(() => card("Gamma").querySelector<HTMLElement>(".notes-card-body")?.focus());
    await key(document.activeElement as Element, "J", true);
    expect(prefs.order).toEqual(["Alpha", "Gamma", "Beta", "Older", "Archived"].map(url));
  });
  /** Three cards side by side under the pinned one. */
  function layOut() {
    for (const [index, title] of ["Alpha", "Beta", "Gamma"].entries())
      card(title).getBoundingClientRect = () => new DOMRect(index * 100, 100, 90, 100);
  }
  it("puts a dragged card where it is dropped, and doesn't open it", async () => {
    ui = await mount(tree());
    layOut();
    const body = card("Alpha").querySelector(".notes-card-body") as HTMLElement;
    await pointer(body, "pointerdown", 10, 110);
    await pointer(window, "pointermove", 12, 110);
    expect(card("Alpha").dataset.dragging).toBeUndefined();
    await pointer(window, "pointermove", 250, 190);
    expect(card("Alpha").dataset.dragging).toBe("true");
    expect(card("Gamma").dataset.drop).toBe("after");
    // A browser sends the click in the same breath as the release.
    await act(() => {
      window.dispatchEvent(new MouseEvent("pointerup", { clientX: 250, clientY: 190 }));
      body.click();
    });
    expect(store().openNote).not.toHaveBeenCalled();
    expect(card("Gamma").dataset.drop).toBeUndefined();
    await redraw();
    expect(titles()).toEqual(["Pinned", "Beta", "Gamma", "Alpha"]);
  });
  it("leaves cards alone on Escape, on touch, from a control and between cards", async () => {
    ui = await mount(tree());
    layOut();
    const body = card("Alpha").querySelector(".notes-card-body") as HTMLElement;
    await pointer(body, "pointerdown", 10, 110);
    await pointer(window, "pointermove", 250, 190);
    await key(document.body, "Escape");
    await pointer(window, "pointerup", 250, 190);
    await pointer(body, "pointerdown", 10, 110);
    await pointer(window, "pointermove", 250, 190);
    await pointer(window, "pointermove", 900, 600);
    expect(card("Gamma").dataset.drop).toBeUndefined();
    await pointer(window, "pointerup", 900, 600);
    await pointer(body, "pointerdown", 10, 110, "touch");
    await pointer(window, "pointermove", 250, 190);
    await pointer(window, "pointerup", 250, 190);
    await pointer(button("Pin note", card("Alpha")), "pointerdown", 10, 110);
    await pointer(window, "pointermove", 250, 190);
    await pointer(window, "pointerup", 250, 190);
    expect(prefs.order).toEqual([]);
  });
  it("moves a card that a finger holds first, and puts the selection back", async () => {
    ui = await mount(tree());
    layOut();
    const body = card("Alpha").querySelector(".notes-card-body") as HTMLElement;
    const scrolls = () => {
      const move = new Event("touchmove", { bubbles: true, cancelable: true });
      body.dispatchEvent(move);
      return !move.defaultPrevented;
    };
    const hold = () => act(() => new Promise((resolve) => setTimeout(resolve, LONG_PRESS_MS + 40)));
    await pointer(body, "pointerdown", 10, 110, "touch");
    expect(scrolls()).toBe(true);
    await hold();
    expect(document.body.textContent).toContain("1 selected");
    expect(scrolls()).toBe(false);
    // A finger is never quite still.
    await pointer(window, "pointermove", 14, 112, "touch");
    expect(card("Alpha").dataset.dragging).toBeUndefined();
    await pointer(window, "pointermove", 250, 190, "touch");
    expect(card("Alpha").dataset.dragging).toBe("true");
    expect(document.body.textContent).toContain("0 selected");
    await pointer(window, "pointerup", 250, 190, "touch");
    await redraw();
    expect(titles()).toEqual(["Pinned", "Beta", "Gamma", "Alpha"]);
    expect(scrolls()).toBe(true);
    // A second finger, or a scroll that the browser took over, lets go of the card.
    await pointer(body, "pointerdown", 10, 110, "touch");
    await hold();
    await pointer(window, "pointercancel", 10, 110, "touch");
    expect(scrolls()).toBe(true);
    expect(store().openNote).not.toHaveBeenCalled();
  });
  it("moves the focused card with Shift+J and Shift+K, within its section", async () => {
    ui = await mount(tree());
    const focus = (title: string) =>
      act(() => card(title).querySelector<HTMLElement>(".notes-card-body")?.focus());
    await focus("Alpha");
    await key(document.activeElement as Element, "J", true);
    await redraw();
    expect(titles()).toEqual(["Pinned", "Beta", "Alpha", "Gamma"]);
    await act(() => new Promise((resolve) => setTimeout(resolve, 5)));
    expect(document.activeElement?.textContent).toBe("Alpha");
    await key(document.activeElement as Element, "K", true);
    await redraw();
    await key(document.activeElement as Element, "K", true);
    await redraw();
    expect(titles()).toEqual(["Pinned", "Alpha", "Beta", "Gamma"]);
  });
  it("moves the newly focused card after Escape returns focus from the colour picker", async () => {
    ui = await mount(tree());
    const colour = button("Note colour", card("Gamma"));
    await click(colour);
    const teal = document.querySelector('input[aria-label="Teal"]') as HTMLInputElement;
    await act(() => teal.focus());
    await click(teal);
    expect(mocks.context.colour).toHaveBeenCalledWith(note("Gamma").url, "teal");
    await key(teal, "Escape");
    await vi.waitFor(() => expect(document.activeElement).toBe(colour));
    const target = card("Alpha").querySelector(".notes-card-body") as HTMLButtonElement;
    await act(() => target.focus());
    await key(document.activeElement as Element, "J", true);
    await redraw();
    expect(titles()).toEqual(["Pinned", "Beta", "Alpha", "Gamma"]);
    await vi.waitFor(() => expect(document.activeElement).toBe(target));
  });
  it("offers the same moves in the card's menu, and a way back to newest first", async () => {
    ui = await mount(tree());
    await click(button("More note actions", card("Alpha")));
    expect(button("Move earlier").disabled).toBe(true);
    await click(button("Move later"));
    await redraw();
    expect(titles()).toEqual(["Pinned", "Beta", "Alpha", "Gamma"]);
    await key(button("More list options"), "ArrowDown");
    await click(button("Sort newest first"));
    await redraw();
    expect(titles()).toEqual(["Pinned", "Alpha", "Beta", "Gamma"]);
  });
  it("moves a selected card from the toolbar, for screens without card actions", async () => {
    ui = await mount(tree());
    const tick = (title: string) =>
      click(card(title).querySelector('input[type="checkbox"]') as Element);
    await tick("Alpha");
    await click(button("Move later"));
    await redraw();
    await click(button("Move later"));
    await redraw();
    expect(titles()).toEqual(["Pinned", "Beta", "Gamma", "Alpha"]);
    expect(document.body.textContent).toContain("1 selected");
    await tick("Beta");
    expect(button("Move later")).toBeUndefined();
  });
  it("switches between grid and list", async () => {
    ui = await mount(tree());
    await click(button("List view"));
    expect(prefs.view).toBe("list");
    await redraw();
    expect(button("Grid view").getAttribute("aria-pressed")).toBe("true");
  });
});

describe("selecting notes by touch", () => {
  const hold = (ms: number) => act(() => new Promise((resolve) => setTimeout(resolve, ms)));
  it("selects on press and hold without opening the note, then on a tap", async () => {
    ui = await mount(tree());
    const alpha = card("Alpha");
    const body = alpha.querySelector(".notes-card-body") as HTMLElement;
    await pointer(body, "pointerdown", 10, 10, "touch");
    await hold(LONG_PRESS_MS + 40);
    const menu = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    await act(() => body.dispatchEvent(menu));
    expect(menu.defaultPrevented).toBe(true);
    await pointer(body, "pointerup", 10, 10, "touch");
    await click(body);
    expect(document.body.textContent).toContain("1 selected");
    await click(card("Beta").querySelector(".notes-card-body") as Element);
    expect(document.body.textContent).toContain("2 selected");
    expect(store().openNote).not.toHaveBeenCalled();
  });
  it("takes a scroll or a short tap for what it is", async () => {
    ui = await mount(tree());
    const body = card("Alpha").querySelector(".notes-card-body") as HTMLElement;
    await pointer(body, "pointerdown", 10, 10, "touch");
    await pointer(body, "pointermove", 10, 40, "touch");
    await hold(LONG_PRESS_MS + 40);
    await pointer(body, "pointerdown", 10, 10, "touch");
    await pointer(body, "pointerup", 10, 10, "touch");
    await click(body);
    expect(document.body.textContent).toContain("0 selected");
    expect(store().openNote).toHaveBeenCalledOnce();
  });
  // Menus and dialogs of a card bubble through it; a hold in one used to select the card.
  it("leaves a hold inside the card's own menu alone", async () => {
    ui = await mount(tree());
    await click(button("Edit note labels", card("Alpha")));
    const input = document.querySelector('[aria-label="New label"]') as HTMLElement;
    expect(card("Alpha").contains(input)).toBe(false);
    await pointer(input, "pointerdown", 10, 10, "touch");
    await hold(LONG_PRESS_MS + 40);
    const menu = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    await act(() => input.dispatchEvent(menu));
    expect(menu.defaultPrevented).toBe(false);
    expect(document.body.textContent).toContain("0 selected");
  });
  it("has a Select notes mode that needs no gesture", async () => {
    ui = await mount(tree());
    await key(button("More list options"), "ArrowDown");
    await click(button("Select notes"));
    const workspace = document.querySelector<HTMLElement>(".notes-workspace");
    expect(workspace?.dataset.selecting).toBe("true");
    expect(document.querySelector("h1")?.textContent).toBe("Select notes");
    await click(button("Cancel"));
    expect(workspace?.dataset.selecting).toBeUndefined();
  });
});

describe("undoing moves", () => {
  it("names the note it deleted, by its text when it has no title", async () => {
    const long = "word ".repeat(30).trim();
    notes = [note("Alpha"), note("", { url: "https://pod.example/notes/x.ttl", body: long })];
    notes.push(note("", { url: "https://pod.example/notes/y.ttl" }));
    mocks.context = { ...mocks.context, notes };
    ui = await mount(tree());
    const names: string[] = [];
    for (const article of document.querySelectorAll<HTMLElement>(".notes-card")) {
      const trigger = button("More note actions", article);
      await click(trigger);
      // On a busy machine the menu can come a moment after the press.
      await vi.waitFor(() => expect(button("Delete")).toBeDefined());
      await click(button("Delete"));
      names.push(mocks.toast.success.mock.lastCall?.[0] as string);
      await key(document.body, "Escape");
      // A late return of focus can dismiss the next card's menu.
      await vi.waitFor(() => expect(document.activeElement).toBe(trigger));
    }
    expect(names[0]).toBe("Deleted 'Alpha'");
    expect(names[1]).toMatch(/^Deleted '(word )+word…'$/);
    expect(names[1]?.length).toBeLessThan(75);
    expect(names[2]).toBe("Deleted 'Untitled note'");
    await undo();
    expect(store().move).toHaveBeenLastCalledWith(expect.anything(), "restore");
  });
  it("brings back an archived note", async () => {
    ui = await mount(tree());
    await click(button("Archive note", card("Alpha")));
    expect(mocks.toast.success).toHaveBeenCalledWith("Note archived", expect.anything());
    await undo();
    expect(store().move).toHaveBeenLastCalledWith(
      expect.objectContaining({ url: "https://pod.example/notes/archive/Alpha.ttl" }),
      "unarchive",
    );
  });
  it("retries a refused reminder on the restored note, then finishes Undo without moving it again", async () => {
    const reminder = "2030-01-01T08:00:00.000Z";
    notes = [note("Alpha", { reminder, repeat: "weekly" }), note("Beta")];
    let retry!: () => Promise<unknown>;
    mocks.context = {
      ...mocks.context,
      notes,
      attempt: (work: typeof retry) => {
        retry = work;
      },
    };
    ui = await mount(tree());
    for (const title of ["Alpha", "Beta"])
      await click(card(title).querySelector('input[type="checkbox"]') as Element);
    await click(button("Delete"));
    const save = store().mutations.save;
    save.mockRejectedValueOnce({ status: 403 });
    await undo();
    await expect(retry()).rejects.toMatchObject({ status: 403 });
    const restored = save.mock.calls[0]?.[0];
    await retry();
    expect(store().move.mock.calls.map(([item, action]) => `${action} ${item.title}`)).toEqual([
      "trash Alpha",
      "trash Beta",
      "restore Alpha",
      "restore Beta",
    ]);
    expect(save).toHaveBeenCalledTimes(2);
    expect(save).toHaveBeenLastCalledWith(restored, { reminder, repeat: "weekly" });
  });
  it("brings back several notes at once, with the reminder Trash cleared", async () => {
    notes = [note("Alpha", { reminder: "2030-01-01T08:00:00.000Z" }), note("Beta")];
    mocks.context = { ...mocks.context, notes };
    ui = await mount(tree());
    for (const title of ["Alpha", "Beta"])
      await click(card(title).querySelector('input[type="checkbox"]') as Element);
    await click(button("Delete"));
    expect(mocks.toast.success).toHaveBeenCalledWith("Deleted 2 notes", expect.anything());
    await undo();
    expect(store().move.mock.calls.map(([item, action]) => `${action} ${item.title}`)).toEqual([
      "trash Alpha",
      "trash Beta",
      "restore Alpha",
      "restore Beta",
    ]);
    expect(store().mutations.save).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ title: "Alpha" }),
      { reminder: "2030-01-01T08:00:00.000Z", repeat: null },
    );
  });
});
