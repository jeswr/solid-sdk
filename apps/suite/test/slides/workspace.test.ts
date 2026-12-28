// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
import {
  type DeckRepository,
  newDeck,
  newSlide,
  type Slide,
  type StoredDeck,
} from "@jeswr/solid-slides";
import type { ComponentProps, ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import type { PptxImage } from "../../src/apps/slides/lib/pptx";
import { act, click, deferred, h, mount } from "../drive-ui-dom";

const fixtures = vi.hoisted(() => ({
  shared: [] as Record<string, unknown>[],
  collect: vi.fn(),
  copyPictures: vi.fn(async (..._args: unknown[]) => 0),
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
}));
vi.mock("@/shell/app-frame", () => ({
  AppFrame: ({
    children,
    context,
    actions,
  }: {
    children: ReactNode;
    context?: ReactNode;
    actions?: ReactNode;
  }) => h("div", null, h("input", { type: "search" }), context, actions, children),
  AppHeading: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("next/navigation", async () => {
  const { useSyncExternalStore } = await import("react");
  // The app moves with the History API, as Next reports it.
  const listeners = new Set<() => void>();
  for (const method of ["pushState", "replaceState"] as const) {
    const move = window.history[method].bind(window.history);
    window.history[method] = (...args) => {
      move(...args);
      for (const listener of listeners) listener();
    };
  }
  vi.stubGlobal("history", window.history);
  return {
    useSearchParams: () =>
      new URLSearchParams(
        useSyncExternalStore(
          (listener) => {
            listeners.add(listener);
            return () => listeners.delete(listener);
          },
          () => window.location.search,
        ),
      ),
  };
});
// Menus open in their own layer, which this DOM can't lay out; their items are what is under test.
vi.mock("@jeswr/suite-ui", async (original) => {
  const inline = ({ children }: { children?: ReactNode }) => h("div", null, children);
  // What was chosen runs once the menu has closed and handed the focus back.
  const content = ({
    children,
    onCloseAutoFocus,
  }: {
    children?: ReactNode;
    onCloseAutoFocus?: (event: unknown) => void;
  }) =>
    h("div", null, children, h("button", { type: "button", onClick: onCloseAutoFocus }, "Close"));
  const none = () => null;
  const item = ({
    children,
    disabled,
    onSelect,
  }: {
    children?: ReactNode;
    disabled?: boolean;
    onSelect?: () => void;
  }) => h("button", { type: "button", role: "menuitem", disabled, onClick: onSelect }, children);
  return {
    ...(await original<typeof import("@jeswr/suite-ui")>()),
    toast: fixtures.toast,
    ...Object.fromEntries(["", "Sub", "SubContent"].map((part) => [`DropdownMenu${part}`, inline])),
    DropdownMenuContent: content,
    DropdownMenuTrigger: none,
    DropdownMenuSubTrigger: none,
    DropdownMenuItem: item,
  };
});
vi.mock("../../src/apps/slides/lib/pptx", async (original) => ({
  ...(await original<typeof import("../../src/apps/slides/lib/pptx")>()),
  collectPptxImages: fixtures.collect,
}));
vi.mock("../../src/apps/slides/lib/copy", async (original) => ({
  ...(await original<typeof import("../../src/apps/slides/lib/copy")>()),
  copyPictures: fixtures.copyPictures,
}));
vi.mock("@/shell/sync/connection-state", () => ({ useConnectionState: () => "online" }));
vi.mock("../../src/apps/slides/components/presenter", () => ({ Presenter: () => "presenting" }));
vi.mock("../../src/apps/slides/components/deck-library", () => ({
  DeckLibrary: ({ onOpen }: { onOpen: (url: string) => void }) => {
    const { store } = useSlides();
    return h("button", { type: "button", onClick: () => onOpen(store.add(blankDeck())) }, "Blank");
  },
}));
vi.mock("../../src/apps/slides/components/editor-toolbar", () => ({
  EditorToolbar: ({ onStep, canUndo, canRedo, onLinkPicture, onMarkdown }: EditorToolbarProps) =>
    h(
      "div",
      null,
      h("button", { "aria-label": "Undo", disabled: !canUndo, onClick: () => onStep("undo") }),
      h("button", { "aria-label": "Redo", disabled: !canRedo, onClick: () => onStep("redo") }),
      h("button", { "aria-label": "Picture address", onClick: onLinkPicture }),
      h("button", { "aria-label": "Markdown", onClick: onMarkdown }),
    ),
}));
// Typing into the slide itself is covered in the browser (e2e/slides.spec.ts).
vi.mock("../../src/apps/slides/components/slide-stage", () => ({
  SlideStage: ({ slide, update }: { slide: Slide; update: UpdateSlide }) =>
    h("input", {
      id: "stage-title",
      "data-sld-deck-field": "",
      value: slide.title ?? "",
      onChange: (event: { target: HTMLInputElement }) =>
        update({ title: event.target.value }, "title"),
    }),
  ViewedSlide: ({ slide }: { slide: Slide }) => h("p", null, `Picture of ${slide.title}`),
}));
vi.mock("../../src/apps/slides/components/share-deck", () => ({
  ShareDeck: (props: Record<string, unknown>) => {
    fixtures.shared.push(props);
    return null;
  },
}));

import type { EditorToolbar } from "../../src/apps/slides/components/editor-toolbar";
import type { UpdateSlide } from "../../src/apps/slides/components/slide-stage";
import { SlidesWorkspace } from "../../src/apps/slides/components/slides-workspace";
import { blankDeck } from "../../src/apps/slides/lib/templates";
import {
  SlidesContext,
  type SlidesOpening,
  useSlides,
} from "../../src/apps/slides/state/slides-context";
import { SlidesStore } from "../../src/apps/slides/state/slides-store";

type EditorToolbarProps = ComponentProps<typeof EditorToolbar>;
vi.stubGlobal("matchMedia", () => ({ matches: false }));
const container = "https://pod.example/slides/";
const url = `${container}one.ttl`;
function stored(): StoredDeck {
  return {
    url,
    etag: '"1"',
    deck: {
      ...newDeck("Deck", new Date(0)),
      slides: [
        { ...newSlide("a"), title: "First" },
        { ...newSlide("b"), title: "Second", position: 1 },
      ],
    },
  };
}
async function open(search = `?deck=${encodeURIComponent(url)}`, elsewhere?: StoredDeck) {
  window.history.replaceState(null, "", `/slides${search}`);
  const repository = {
    container,
    isOwn: (address: string) => address.startsWith("https://pod.example/"),
    read: vi.fn(async () => {
      if (elsewhere) return elsewhere;
      throw Object.assign(new Error("gone"), { status: 404 });
    }),
    create: vi.fn(async (deck) => ({ url: `${container}created.ttl`, etag: '"2"', deck })),
    save: vi.fn(async (current, deck) => ({ ...current, etag: '"2"', deck })),
    remove: vi.fn(),
  } as unknown as DeckRepository;
  const store = new SlidesStore(repository, [stored()], vi.fn());
  const session = {
    mode: "demo",
    webId: "https://pod.example/me",
    storageUrl: container,
    fetch: async () => new Response(null, { status: 404 }),
    subscribe: () => () => {},
  };
  const earlier = { ...stored().deck, name: "Before", slides: stored().deck.slides.slice(0, 1) };
  const versions = {
    covers: (address: string) => address.startsWith(container),
    list: vi.fn(async () => [{ url: "v1", createdAt: new Date(Date.now() - 3 * 3_600_000) }]),
    open: vi.fn(async () => earlier),
    keep: vi.fn(async () => {}),
  };
  const view = await mount(
    h(
      SlidesContext,
      {
        value: {
          store,
          repository,
          versions,
          session,
          sharedKey: "shared",
          device: () => localStorage,
        } as never,
      },
      h(SlidesWorkspace),
    ),
  );
  await act(async () => {});
  const labelled = (label: string) =>
    view.host.querySelector<HTMLButtonElement>(
      `button[aria-label="${label}"]`,
    ) as HTMLButtonElement;
  const off = (label: string) => labelled(label).disabled;
  const button = (text: string) =>
    [...view.host.querySelectorAll("button")].findLast(
      (entry) => entry.textContent === text,
    ) as HTMLButtonElement;
  const fields: Record<string, () => Element | null> = {
    name: () => view.host.querySelector("[aria-label='Presentation name']"),
    title: () => document.getElementById("stage-title"),
    notes: () => view.host.querySelector("textarea"),
    address: () => document.querySelector("[inputmode='url']"),
  };
  const field = (id: string) => fields[id]?.() as HTMLInputElement;
  const type = async (id: string, value: string) => {
    const element = field(id);
    const prototype = element.tagName === "TEXTAREA" ? "HTMLTextAreaElement" : "HTMLInputElement";
    const set = Object.getOwnPropertyDescriptor(
      (window as unknown as Record<string, { prototype: object }>)[prototype]?.prototype,
      "value",
    )?.set;
    await act(async () => {
      set?.call(element, value);
      element.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };
  const press = async (target: Element, init: KeyboardEventInit) => {
    const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
    await act(async () => {
      target.dispatchEvent(event);
    });
    return event.defaultPrevented;
  };
  const titles = () => store.getSnapshot().decks[0]?.deck.slides.map((slide) => slide.title);
  return { view, store, versions, labelled, off, button, field, type, press, titles };
}
afterEach(() => {
  window.history.replaceState(null, "", "/slides");
  fixtures.shared.length = 0;
  fixtures.collect.mockReset();
  for (const notify of Object.values(fixtures.toast)) notify.mockReset();
});

it("opens the linked deck with undo and redo disabled until something changes", async () => {
  const { view, off, field, store } = await open();
  expect(field("name").value).toBe("Deck");
  expect(off("Undo")).toBe(true);
  expect(off("Redo")).toBe(true);
  store.dispose();
  await view.unmount();
});
it("hands focus to the comments panel after the File menu closes", async () => {
  const { view, button, labelled, store } = await open();
  const toggle = labelled("Comments, 0 open");
  await click(button("Show comments"));
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  await click(button("Close"));
  expect(toggle.getAttribute("aria-expanded")).toBe("true");
  store.dispose();
  await view.unmount();
});
it("checks access to the presentation list again only when asked", async () => {
  const retry = vi.fn();
  const view = await mount(h(SlidesWorkspace, { opening: { error: "forbidden", retry } }));
  expect(retry).not.toHaveBeenCalled();
  const check = view.host.querySelector<HTMLButtonElement>('[role="alert"] button');
  expect(check?.textContent).toBe("Try again");
  await click(check as HTMLButtonElement);
  expect(retry).toHaveBeenCalledOnce();
  await view.unmount();
});
// The search field was replaced as the presentations arrived, and took the typed words with it.
it("keeps the header's search while presentations load", async () => {
  window.history.replaceState(null, "", "/slides");
  const store = new SlidesStore({ container } as never, [], vi.fn());
  const value = { store, repository: { container }, session: {}, sharedKey: "shared" } as never;
  const page = (opening?: SlidesOpening) =>
    h(SlidesContext, { value }, h(SlidesWorkspace, { opening }));
  const view = await mount(page({ error: undefined, retry: () => {} }));
  const search = view.host.querySelector("input[type='search']");
  expect(search).toBeTruthy();
  await view.render(page());
  expect(view.host.textContent).toContain("Blank");
  expect(view.host.querySelector("input[type='search']")).toBe(search);
  store.dispose();
  await view.unmount();
});
// Slides only deletes from its own folder, so elsewhere Delete did nothing.
it("offers Delete only for presentations in the slides folder", async () => {
  const kept = await open();
  expect(kept.button("Delete presentation")).toBeDefined();
  kept.store.dispose();
  await kept.view.unmount();
  const address = "https://pod.example/projects/plan.ttl";
  const other = await open(`?deck=${encodeURIComponent(address)}`, { ...stored(), url: address });
  expect(other.field("name").value).toBe("Deck");
  expect(other.button("Delete presentation")).toBeUndefined();
  expect(other.button("Make a copy")).toBeDefined();
  other.store.dispose();
  await other.view.unmount();
});
it("undoes typing as one step from the toolbar, then redoes it", async () => {
  const { view, labelled, off, field, type, titles, store } = await open();
  await type("title", "F");
  await type("title", "Fi");
  await type("title", "Fin");
  expect(titles()).toEqual(["Fin", "Second"]);
  expect(off("Undo")).toBe(false);
  await click(labelled("Undo"));
  expect(titles()).toEqual(["First", "Second"]);
  expect(field("title").value).toBe("First");
  expect(off("Undo")).toBe(true);
  await click(labelled("Redo"));
  expect(titles()).toEqual(["Fin", "Second"]);
  expect(off("Redo")).toBe(true);
  store.dispose();
  await view.unmount();
});
it("undoes a deleted slide with the keyboard and shows the restored slide", async () => {
  const { view, labelled, field, press, titles, store } = await open();
  expect(await press(labelled("Slide 1: First"), { key: "Delete" })).toBe(true);
  expect(titles()).toEqual(["Second"]);
  expect(await press(document.body, { key: "z", ctrlKey: true })).toBe(true);
  expect(titles()).toEqual(["First", "Second"]);
  expect(field("title").value).toBe("First");
  expect(await press(document.body, { key: "z", metaKey: true, shiftKey: true })).toBe(true);
  expect(titles()).toEqual(["Second"]);
  store.dispose();
  await view.unmount();
});
it("takes the shortcut inside deck fields but leaves other fields to the browser", async () => {
  const { view, labelled, off, field, type, press, titles, store } = await open();
  await type("notes", "Say hello");
  expect(await press(field("notes"), { key: "z", metaKey: true })).toBe(true);
  expect(store.getSnapshot().decks[0]?.deck.slides[0]?.notes).toBe("");
  await type("title", "Changed");
  await click(labelled("Picture address"));
  expect(await press(field("address"), { key: "z", metaKey: true })).toBe(false);
  expect(titles()).toEqual(["Changed", "Second"]);
  // An unrelated key is left alone too.
  expect(await press(document.body, { key: "a", metaKey: true })).toBe(false);
  expect(off("Undo")).toBe(false);
  store.dispose();
  await view.unmount();
});
it("puts the presentation menus together below the desktop title", async () => {
  const { view, field, store } = await open();
  const menus = view.host.querySelector('nav[aria-label="Presentation menus"]');
  expect(menus?.textContent).toContain("Make a copy");
  expect(menus?.textContent).toContain("Select all objects");
  expect(menus?.textContent).toContain("Chart from Sheets");
  expect(menus?.contains(field("name"))).toBe(false);
  expect(menus?.closest(".sld-editor")).toBeTruthy();
  await store.dispose();
  await view.unmount();
});
it("opens sharing for a saved deck and pauses the shortcut while it is open", async () => {
  const { view, button, type, press, titles, store } = await open();
  await type("title", "Changed");
  await click(button("Share"));
  await act(async () => {});
  // The menu's entry comes first in the page; the button is the one people see.
  const share = [...view.host.querySelectorAll("button")].findLast(
    (button) => button.textContent === "Share",
  ) as HTMLButtonElement;
  await click(share);
  expect(fixtures.shared.at(-1)).toMatchObject({ url, deck: { name: "Deck" } });
  expect(await press(document.body, { key: "z", metaKey: true })).toBe(false);
  expect(titles()).toEqual(["Changed", "Second"]);
  const close = fixtures.shared.at(-1)?.onClose as () => void;
  await act(async () => close());
  expect(await press(document.body, { key: "z", metaKey: true })).toBe(true);
  expect(titles()).toEqual(["First", "Second"]);
  store.dispose();
  await view.unmount();
});
it("shares a new presentation only once it has saved, and names it in the address", async () => {
  const { view, button, field, type, store } = await open("");
  await click(button("Blank"));
  // An unnamed presentation takes the name of its first title.
  await type("title", "Open day");
  expect(field("name").value).toBe("Open day");
  const share = () =>
    [...view.host.querySelectorAll("button")].findLast(
      (button) => button.textContent === "Share",
    ) as HTMLButtonElement;
  await click(share());
  expect(fixtures.shared).toHaveLength(0);
  expect(fixtures.toast.info).toHaveBeenCalledWith(
    "You can share this presentation in a moment, once it has saved.",
  );
  const editing = field("title");
  await act(() => store.flush());
  // Saving moves it to its real address without taking the cursor out of the text.
  expect(new URLSearchParams(window.location.search).get("deck")).toBe(`${container}created.ttl`);
  expect(field("title")).toBe(editing);
  await click(share());
  expect(fixtures.shared.at(-1)).toMatchObject({ deck: { name: "Open day" } });
  store.dispose();
  await view.unmount();
});
it("says so when a link names a presentation that is no longer there", async () => {
  const { view, button, store } = await open(
    `?deck=${encodeURIComponent("https://other.example/x.ttl")}`,
  );
  expect(view.host.textContent).toContain("This presentation isn't here any more");
  await click(button("All presentations"));
  expect(button("Blank")).toBeDefined();
  store.dispose();
  await view.unmount();
});
/** What another person saved arrives as the store's new deck. */
const meanwhile = (store: SlidesStore, change: (slides: Slide[]) => Slide[]) =>
  act(async () => {
    const deck = store.getSnapshot().decks[0]?.deck as StoredDeck["deck"];
    store.edit(url, {
      ...deck,
      slides: change(deck.slides).map((slide, position) => ({ ...slide, position })),
    });
  });
const dialogText = () =>
  document.querySelector<HTMLTextAreaElement>("[role='dialog'] textarea") as HTMLTextAreaElement;
const dialogButton = (text: string) =>
  [...document.querySelectorAll<HTMLButtonElement>("[role='dialog'] button")].find(
    (entry) => entry.textContent === text,
  ) as HTMLButtonElement;
const write = (field: HTMLTextAreaElement, value: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")?.set?.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
const bodies = (store: SlidesStore) =>
  store.getSnapshot().decks[0]?.deck.slides.map(({ body }) => body ?? "");

// What was meant for the deleted slide used to be written on the one beside it.
it("never writes on another slide when someone deletes the one being worked on", async () => {
  const { view, labelled, field, store } = await open();
  await click(labelled("Markdown"));
  await write(dialogText(), "Mine");
  await meanwhile(store, (slides) => slides.slice(1));
  await click(dialogButton("Update slide"));
  expect(bodies(store)).toEqual([""]);
  expect(document.querySelector("[role='dialog'] [role='alert']")?.textContent).toContain(
    "deleted",
  );
  expect(dialogText().value).toBe("Mine");
  await click(dialogButton("Cancel"));
  expect(fixtures.toast.info).toHaveBeenCalledExactlyOnceWith(
    "The slide you were on has been deleted.",
  );
  await meanwhile(store, (slides) => [...slides, { ...newSlide("c"), title: "Third" }]);
  const notes = field("notes");
  await act(async () => notes.focus());
  await meanwhile(store, (slides) => slides.slice(1));
  expect(field("notes")).not.toBe(notes);
  expect(document.activeElement).not.toBe(field("notes"));
  store.dispose();
  await view.unmount();
});
it("asks before Markdown replaces what someone else wrote meanwhile", async () => {
  const { view, labelled, store } = await open();
  const theirs = () =>
    meanwhile(store, ([first, ...rest]) => [{ ...(first as Slide), body: "Theirs" }, ...rest]);
  await click(labelled("Markdown"));
  await theirs();
  // Nothing was written, so theirs stays without a question.
  await click(dialogButton("Update slide"));
  expect(bodies(store)).toEqual(["Theirs", ""]);
  await click(labelled("Markdown"));
  await write(dialogText(), "Mine");
  await meanwhile(store, ([first, ...rest]) => [{ ...(first as Slide), body: "Newer" }, ...rest]);
  await click(dialogButton("Update slide"));
  expect(bodies(store)).toEqual(["Newer", ""]);
  await click(dialogButton("Replace their text"));
  expect(bodies(store)).toEqual(["Mine", ""]);
  expect(dialogText()).toBeNull();
  store.dispose();
  await view.unmount();
});
it("keeps the focus among the slides when someone deletes the focused one", async () => {
  const { view, labelled, store } = await open();
  await act(async () => labelled("Slide 1: First").focus());
  await meanwhile(store, (slides) => slides.slice(1));
  await act(() => new Promise((done) => requestAnimationFrame(() => done(undefined))));
  expect(document.activeElement).toBe(labelled("Slide 1: Second"));
  store.dispose();
  await view.unmount();
});
it("undoes a new slide without saying that someone deleted it", async () => {
  const { view, labelled, press, titles, store } = await open();
  await press(labelled("Slide 2: Second"), { key: "d", ctrlKey: true });
  expect(titles()).toHaveLength(3);
  await click(labelled("Undo"));
  expect(titles()).toHaveLength(2);
  expect(fixtures.toast.info).not.toHaveBeenCalled();
  expect(
    view.host.querySelector(".sld-editor > [role='status'][aria-live='polite']")?.textContent,
  ).toBe("Undid change to the presentation");
  store.dispose();
  await view.unmount();
});
it("announces what undo and redo changed through a polite live region (review L6)", async () => {
  const { view, labelled, type, press, store } = await open();
  const live = () =>
    view.host.querySelector(".sld-editor > [role='status'][aria-live='polite']")?.textContent;
  expect(live()).toBe("");
  expect(await press(document.body, { key: "z", ctrlKey: true })).toBe(true);
  expect(live()).toBe("Nothing to undo");
  expect(await press(document.body, { key: "z", ctrlKey: true })).toBe(true);
  // The same message again changes the text, so it is read out again.
  expect(live()).toBe("Nothing to undo\u00a0");
  expect(await press(document.body, { key: "y", ctrlKey: true })).toBe(true);
  expect(live()).toBe("Nothing to redo");
  // Select the second slide, then change it.
  await click(labelled("Slide 2: Second"));
  await type("title", "Changed");
  await click(labelled("Undo"));
  expect(live()).toBe("Undid change on slide 2");
  await click(labelled("Redo"));
  expect(live()).toBe("Redid change on slide 2");
  // A reorder changes no slide's content, so it names the presentation instead.
  await press(labelled("Slide 2: Changed"), { key: "ArrowUp", altKey: true });
  expect(live()).toBe("Moved to position 1 of 2");
  await click(labelled("Undo"));
  expect(live()).toBe("Undid change to the presentation");
  store.dispose();
  await view.unmount();
});
it("exports PowerPoint once at a time and warns about what it leaves out (review L3, L4)", async () => {
  const { view, button, store } = await open();
  URL.createObjectURL = vi.fn(() => "blob:pptx");
  URL.revokeObjectURL = vi.fn();
  const download = vi
    .spyOn(window.HTMLAnchorElement.prototype, "click")
    .mockImplementation(() => {});
  const [first] = store.getSnapshot().decks;
  await act(async () =>
    store.edit(url, {
      ...(first as StoredDeck).deck,
      slides: (first as StoredDeck).deck.slides.map((slide) => ({
        ...slide,
        drawing: "https://pod.example/whiteboard/board.ttl",
      })),
    }),
  );
  const pending = deferred<{ images: Map<string, PptxImage>; skipped: number }>();
  fixtures.collect.mockReturnValueOnce(pending.promise);
  const powerpoint = () => button("PowerPoint (.pptx)");
  await click(powerpoint());
  await click(powerpoint());
  expect(fixtures.collect).toHaveBeenCalledTimes(1);
  expect(powerpoint().disabled).toBe(true);
  await act(async () => pending.resolve({ images: new Map(), skipped: 1 }));
  expect(download).toHaveBeenCalledTimes(1);
  expect(fixtures.toast.warning).toHaveBeenCalledWith(
    "1 image couldn't be included. PowerPoint export supports PNG, JPEG and GIF images. 2 slides' drawings aren't included. Linked drawings aren't exported to PowerPoint.",
  );
  expect(powerpoint().disabled).toBe(false);
  // A failure says so and frees the button for another try.
  fixtures.collect.mockRejectedValueOnce(new Error("offline"));
  await click(powerpoint());
  await act(async () => {});
  expect(fixtures.toast.error).toHaveBeenCalledWith(
    "Couldn't make the PowerPoint file. Try again.",
  );
  expect(powerpoint().disabled).toBe(false);
  // Nothing left out means no warning.
  fixtures.collect.mockResolvedValueOnce({ images: new Map(), skipped: 0 });
  await act(async () => store.edit(url, { ...(first as StoredDeck).deck }));
  await click(powerpoint());
  await act(async () => {});
  expect(fixtures.toast.warning).toHaveBeenCalledTimes(1);
  expect(download).toHaveBeenCalledTimes(2);
  download.mockRestore();
  store.dispose();
  await view.unmount();
});

it("prints each slide with its speaker notes, or the slides alone", async () => {
  const print = vi.fn();
  Object.assign(window, { print });
  const { type, button } = await open();
  await type("notes", "Say hello\n\nThen begin");
  await click(button("Print with speaker notes"));
  await click(button("Close"));
  await vi.waitFor(() => expect(print).toHaveBeenCalledOnce());
  const paper = () => document.querySelector<HTMLElement>(".sld-print-deck");
  const notes = () =>
    [...document.querySelectorAll(".sld-print-notes")].map((page) =>
      [...page.querySelectorAll("p")].map((line) => line.textContent),
    );
  expect(paper()?.dataset.notes).toBe("");
  // The deck's own ratio would put the notes on paper the shape of a slide.
  expect(paper()?.dataset.ratio).toBeUndefined();
  expect(notes()).toEqual([["Deck · 1 of 2", "Say hello\n\nThen begin"], ["Deck · 2 of 2"]]);
  await act(async () => {
    window.dispatchEvent(new Event("afterprint"));
  });
  expect(paper()).toBeNull();
  await click(button("Print or save as PDFCtrl P"));
  await click(button("Close"));
  await vi.waitFor(() => expect(print).toHaveBeenCalledTimes(2));
  expect(paper()?.dataset.ratio).toBe("16:9");
  expect(notes()).toEqual([]);
});

it("goes back to an earlier version as one undoable change, keeping the present one first", async () => {
  const { store, versions, button } = await open();
  await click(button("Version history"));
  await click(button("Close"));
  const dialog = () => document.querySelector('[role="dialog"]') as HTMLElement;
  const inside = (text: string) =>
    [...dialog().querySelectorAll("button")].find((entry) => entry.textContent?.includes(text));
  expect(dialog().textContent).toContain("Picture of Second");
  await click(inside("Before changes made") as HTMLElement);
  expect(dialog().textContent).toContain("Since this version: 1 slide added, renamed.");
  expect(dialog().textContent).not.toContain("Picture of Second");
  await click(inside("Restore this version") as HTMLElement);
  expect(versions.keep).toHaveBeenCalledWith(url, { now: true });
  expect(dialog()).toBeNull();
  expect(store.getSnapshot().decks[0]?.deck.name).toBe("Before");
  await act(async () => void store.undoEdit(url));
  expect(store.getSnapshot().decks[0]?.deck.name).toBe("Deck");
});

it("changes nothing when the present version can't be kept first", async () => {
  const { store, versions, button } = await open();
  versions.keep.mockRejectedValue(new Error("offline"));
  await click(button("Version history"));
  await click(button("Close"));
  const inside = (text: string) =>
    [...document.querySelectorAll('[role="dialog"] button')].find((entry) =>
      entry.textContent?.includes(text),
    ) as HTMLElement;
  await click(inside("Before changes"));
  await click(inside("Restore this version"));
  expect(fixtures.toast.error).toHaveBeenCalledWith(expect.stringContaining("nothing was changed"));
  expect(store.getSnapshot().decks[0]?.deck.name).toBe("Deck");
});

it("offers to try again when the versions or one of them can't be loaded", async () => {
  const { versions, button } = await open();
  versions.list.mockRejectedValueOnce(new Error("offline"));
  versions.open.mockRejectedValueOnce(new Error("offline"));
  await click(button("Version history"));
  await click(button("Close"));
  const inside = (text: string) =>
    [...document.querySelectorAll('[role="dialog"] button')].find((entry) =>
      entry.textContent?.includes(text),
    ) as HTMLElement;
  expect(document.querySelector('[role="dialog"] [role="alert"]')?.textContent).toBe(
    "Couldn't load earlier versions.",
  );
  await click(inside("Try again"));
  await click(inside("Before changes"));
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain(
    "This version couldn't be opened",
  );
  expect(inside("Restore this version")).toBeUndefined();
});
it("offers to keep or discard unsaved edits to a missing presentation", async () => {
  const { store } = await open();
  const remote = stored();
  const local = { ...remote.deck, name: "New title" };
  await act(async () =>
    store.restore(JSON.stringify({ conflicts: [{ local, remote, missing: true }] })),
  );
  const dialog = document.querySelector("[role='dialog']") as HTMLElement;
  expect(dialog.textContent).toContain("can’t be found");
  expect(dialog.textContent).toContain("Keep mine as a copy");
  expect(dialog.textContent).toContain("Download my version");
  expect(dialog.textContent).not.toContain("Use saved version");
  await click(
    [...dialog.querySelectorAll("button")].find(
      (entry) => entry.textContent === "Discard my changes",
    ) as HTMLButtonElement,
  );
  expect(store.getSnapshot().conflict).toBeNull();
  expect(store.getSnapshot().decks[0]?.deck.name).toBe(remote.deck.name);
});
// The copy used to go on showing the other presentation's picture files.
it("gives a version kept as a copy its own pictures", async () => {
  const { view, store } = await open();
  const upload = `${container}3f0c1f9e-8a0b-4c6d-9e2f-0123456789ab-one.ttl-plot.png`;
  const remote = stored();
  const local = { ...remote.deck, slides: [{ ...newSlide("a"), image: upload }] };
  const keep = async () => {
    await act(async () => store.restore(JSON.stringify({ conflicts: [{ local, remote }] })));
    const dialog = document.querySelector("[role='dialog']");
    await click(
      [...(dialog?.querySelectorAll("button") ?? [])].find(
        (entry) => entry.textContent === "Keep mine as a copy",
      ) as HTMLButtonElement,
    );
  };
  await keep();
  expect(store.getSnapshot().decks[0]?.deck.name).toBe("Deck (your copy)");
  expect(fixtures.copyPictures).toHaveBeenCalledExactlyOnceWith(
    expect.anything(),
    url,
    store.getSnapshot().decks[0]?.url,
    [upload],
  );
  expect(fixtures.toast.warning).not.toHaveBeenCalled();
  fixtures.copyPictures.mockResolvedValueOnce(1);
  await keep();
  expect(fixtures.toast.warning).toHaveBeenCalledExactlyOnceWith(
    "1 picture couldn't be copied and may stop showing.",
  );
  store.dispose();
  await view.unmount();
});
