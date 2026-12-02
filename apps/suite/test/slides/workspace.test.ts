// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.5
import { type DeckRepository, newDeck, newSlide, type StoredDeck } from "@jeswr/solid-slides";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import type { PptxImage } from "../../src/apps/slides/lib/pptx";
import { act, click, deferred, h, mount } from "../drive-ui-dom";

const fixtures = vi.hoisted(() => ({
  shared: [] as Record<string, unknown>[],
  collect: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
}));
vi.mock("@/shell/app-frame", () => ({
  AppFrame: ({ children }: { children: ReactNode }) => children,
  AppHeading: ({ children }: { children: ReactNode }) => children,
}));
// Radix Select needs DOM classes the shared harness does not expose; the choices are not under test.
vi.mock("@jeswr/suite-ui", async (original) => ({
  ...(await original<typeof import("@jeswr/suite-ui")>()),
  toast: fixtures.toast,
  Select: () => null,
  SelectTrigger: () => null,
  SelectContent: () => null,
  SelectItem: () => null,
  SelectValue: () => null,
}));
vi.mock("../../src/apps/slides/lib/pptx", async (original) => ({
  ...(await original<typeof import("../../src/apps/slides/lib/pptx")>()),
  collectPptxImages: fixtures.collect,
}));
vi.mock("@/shell/sync/connection-state", () => ({ useConnectionState: () => "online" }));
vi.mock("../../src/apps/slides/components/presenter", () => ({ Presenter: () => "presenting" }));
vi.mock("../../src/apps/slides/components/share-deck", () => ({
  ShareDeck: (props: Record<string, unknown>) => {
    fixtures.shared.push(props);
    return null;
  },
}));

import { SlidesWorkspace } from "../../src/apps/slides/components/slides-workspace";
import { SlidesContext } from "../../src/apps/slides/state/slides-context";
import { SlidesStore } from "../../src/apps/slides/state/slides-store";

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
async function open(search = `?deck=${encodeURIComponent(url)}`) {
  window.history.replaceState(null, "", `/slides${search}`);
  const repository = {
    container,
    create: vi.fn(async (deck) => ({ url: `${container}created.ttl`, etag: '"2"', deck })),
    save: vi.fn(async (current, deck) => ({ ...current, etag: '"2"', deck })),
    remove: vi.fn(),
  } as unknown as DeckRepository;
  const store = new SlidesStore(repository, [stored()], vi.fn());
  const session = { mode: "demo", webId: "https://pod.example/me", storageUrl: container };
  const view = await mount(
    h(SlidesContext, { value: { store, repository, session } as never }, h(SlidesWorkspace)),
  );
  await act(async () => {});
  const labelled = (label: string) =>
    view.host.querySelector<HTMLButtonElement>(
      `button[aria-label="${label}"]`,
    ) as HTMLButtonElement;
  // Icon buttons stay focusable when unavailable, so they report it through ARIA.
  const off = (label: string) => labelled(label).getAttribute("aria-disabled") === "true";
  const field = (id: string) => document.getElementById(id) as HTMLInputElement;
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
  return { view, store, labelled, off, field, type, press, titles };
}
afterEach(() => {
  window.history.replaceState(null, "", "/slides");
  fixtures.shared.length = 0;
  fixtures.collect.mockReset();
  for (const notify of Object.values(fixtures.toast)) notify.mockReset();
});

it("opens the linked deck with undo and redo disabled until something changes", async () => {
  const { view, off, field, store } = await open();
  expect(field("sld-deck-name").value).toBe("Deck");
  expect(off("Undo")).toBe(true);
  expect(off("Redo")).toBe(true);
  store.dispose();
  await view.unmount();
});
it("undoes typing as one step from the toolbar, then redoes it", async () => {
  const { view, labelled, off, field, type, titles, store } = await open();
  await type("sld-slide-title", "F");
  await type("sld-slide-title", "Fi");
  await type("sld-slide-title", "Fin");
  expect(titles()).toEqual(["Fin", "Second"]);
  expect(off("Undo")).toBe(false);
  await click(labelled("Undo"));
  expect(titles()).toEqual(["First", "Second"]);
  expect(field("sld-slide-title").value).toBe("First");
  expect(off("Undo")).toBe(true);
  await click(labelled("Redo"));
  expect(titles()).toEqual(["Fin", "Second"]);
  expect(off("Redo")).toBe(true);
  store.dispose();
  await view.unmount();
});
it("undoes a deleted slide with the keyboard and shows the restored slide", async () => {
  const { view, labelled, field, press, titles, store } = await open();
  await click(labelled("Delete selected slide"));
  expect(titles()).toEqual(["Second"]);
  expect(await press(document.body, { key: "z", ctrlKey: true })).toBe(true);
  expect(titles()).toEqual(["First", "Second"]);
  expect(field("sld-slide-title").value).toBe("First");
  expect(await press(document.body, { key: "z", metaKey: true, shiftKey: true })).toBe(true);
  expect(titles()).toEqual(["Second"]);
  store.dispose();
  await view.unmount();
});
it("takes the shortcut inside deck fields but leaves other fields to the browser", async () => {
  const { view, off, field, type, press, titles, store } = await open();
  await type("sld-speaker-notes", "Say hello");
  expect(await press(field("sld-speaker-notes"), { key: "z", metaKey: true })).toBe(true);
  expect(store.getSnapshot().decks[0]?.deck.slides[0]?.notes).toBe("");
  await type("sld-slide-title", "Changed");
  await click(
    [...view.host.querySelectorAll("button")].find(
      (button) => button.textContent === "Image",
    ) as HTMLButtonElement,
  );
  expect(await press(field("sld-image-url"), { key: "z", metaKey: true })).toBe(false);
  expect(titles()).toEqual(["Changed", "Second"]);
  // An unrelated key and a key another handler already used are left alone too.
  expect(await press(document.body, { key: "a", metaKey: true })).toBe(false);
  expect(off("Undo")).toBe(false);
  store.dispose();
  await view.unmount();
});
it("opens sharing for a saved deck and pauses the shortcut while it is open", async () => {
  const { view, type, press, titles, store } = await open();
  await type("sld-slide-title", "Changed");
  const share = [...view.host.querySelectorAll("button")].find(
    (button) => button.textContent === "Share",
  ) as HTMLButtonElement;
  expect(share.disabled).toBe(false);
  await click(share);
  expect(fixtures.shared.at(-1)).toMatchObject({ url, title: "Deck" });
  expect(await press(document.body, { key: "z", metaKey: true })).toBe(false);
  expect(titles()).toEqual(["Changed", "Second"]);
  const close = fixtures.shared.at(-1)?.onClose as () => void;
  await act(async () => close());
  expect(await press(document.body, { key: "z", metaKey: true })).toBe(true);
  expect(titles()).toEqual(["First", "Second"]);
  store.dispose();
  await view.unmount();
});
it("keeps Share off until a new presentation has saved", async () => {
  const { view, store } = await open("");
  await click(
    [...view.host.querySelectorAll("button")].find(
      (button) => button.textContent === "New presentation",
    ) as HTMLButtonElement,
  );
  const share = () =>
    [...view.host.querySelectorAll("button")].find(
      (button) => button.textContent === "Share",
    ) as HTMLButtonElement;
  // It stays focusable and points at visible text giving the reason (review L5).
  expect(share().disabled).toBe(false);
  expect(share().getAttribute("aria-disabled")).toBe("true");
  const help = document.getElementById(share().getAttribute("aria-describedby") as string);
  expect(help?.textContent).toBe("Sharing is available once this presentation saves.");
  await click(share());
  expect(fixtures.shared).toHaveLength(0);
  expect(fixtures.toast.info).toHaveBeenCalledWith(
    "You can share this presentation once it has saved to your pod.",
  );
  await act(() => store.flush());
  expect(share().hasAttribute("aria-disabled")).toBe(false);
  expect(share().hasAttribute("aria-describedby")).toBe(false);
  expect(view.host.textContent).not.toContain("Sharing is available once");
  store.dispose();
  await view.unmount();
});
it("says so when a link names a presentation that is not in this pod", async () => {
  const { view, store } = await open(`?deck=${encodeURIComponent("https://other.example/x.ttl")}`);
  expect(view.host.textContent).toContain("The linked presentation isn't in your pod");
  expect(view.host.textContent).toContain("Your presentations");
  store.dispose();
  await view.unmount();
});
it("announces what undo and redo changed through a polite live region (review L6)", async () => {
  const { view, labelled, type, press, store } = await open();
  const live = () =>
    view.host.querySelector(".sld-editor-header [role='status'][aria-live='polite']")?.textContent;
  expect(live()).toBe("");
  expect(await press(document.body, { key: "z", ctrlKey: true })).toBe(true);
  expect(live()).toBe("Nothing to undo");
  expect(await press(document.body, { key: "z", ctrlKey: true })).toBe(true);
  // The same message again changes the text, so it is read out again.
  expect(live()).toBe("Nothing to undo\u00a0");
  expect(await press(document.body, { key: "y", ctrlKey: true })).toBe(true);
  expect(live()).toBe("Nothing to redo");
  // Select the second slide, then change it.
  await click(
    [...view.host.querySelectorAll("button")].find((button) =>
      button.textContent?.includes("2. Second"),
    ) as HTMLButtonElement,
  );
  await type("sld-slide-title", "Changed");
  await click(labelled("Undo"));
  expect(live()).toBe("Undid change on slide 2");
  await click(labelled("Redo"));
  expect(live()).toBe("Redid change on slide 2");
  // A reorder changes no slide's content, so it names the presentation instead.
  await click(labelled("Move slide 2 up"));
  await click(labelled("Undo"));
  expect(live()).toBe("Undid change to the presentation");
  store.dispose();
  await view.unmount();
});
it("exports PowerPoint once at a time and warns about what it leaves out (review L3, L4)", async () => {
  const { view, labelled, store } = await open();
  const created = vi.fn(() => "blob:pptx");
  const revoked = vi.fn();
  URL.createObjectURL = created;
  URL.revokeObjectURL = revoked;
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
  const button = labelled("Export PowerPoint");
  await click(button);
  await click(button);
  expect(fixtures.collect).toHaveBeenCalledTimes(1);
  expect(button.getAttribute("aria-busy")).toBe("true");
  expect(button.getAttribute("aria-disabled")).toBe("true");
  await act(async () => pending.resolve({ images: new Map(), skipped: 1 }));
  expect(download).toHaveBeenCalledTimes(1);
  expect(fixtures.toast.warning).toHaveBeenCalledWith(
    "1 image couldn't be included. PowerPoint export supports PNG, JPEG and GIF images. 2 slides' drawings aren't included. Linked drawings aren't exported to PowerPoint.",
  );
  expect(button.hasAttribute("aria-busy")).toBe(false);
  // A failure says so and frees the button for another try.
  fixtures.collect.mockRejectedValueOnce(new Error("offline"));
  await click(labelled("Export PowerPoint"));
  await act(async () => {});
  expect(fixtures.toast.error).toHaveBeenCalledWith(
    "Couldn't export this presentation to PowerPoint. Try again.",
  );
  expect(labelled("Export PowerPoint").hasAttribute("aria-disabled")).toBe(false);
  // Nothing left out means no warning.
  fixtures.collect.mockResolvedValueOnce({ images: new Map(), skipped: 0 });
  await act(async () => store.edit(url, { ...(first as StoredDeck).deck }));
  await click(labelled("Export PowerPoint"));
  await act(async () => {});
  expect(fixtures.toast.warning).toHaveBeenCalledTimes(1);
  expect(download).toHaveBeenCalledTimes(2);
  download.mockRestore();
  store.dispose();
  await view.unmount();
});
