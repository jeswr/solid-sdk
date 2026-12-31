// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
import { beforeEach, expect, it, vi } from "vitest";
import { PodUnreachableError } from "../src/apps/notes/lib/offline/snapshot";
import { taskListHtml } from "../src/apps/notes/lib/ui/capture";
import { type PickRequest, setPickerHost } from "../src/shell/pickers/pick";
import { act, click, deferred, h, mount } from "./drive-ui-dom";

const mocks = vi.hoisted(() => ({
  context: {} as Record<string, unknown>,
  online: true,
  toast: { error: vi.fn(), success: vi.fn(), dismiss: vi.fn() },
}));
vi.mock("../src/apps/notes/state/notes-context", () => ({ useNotesContext: () => mocks.context }));
vi.mock("@/shell/sync/connection-state", () => ({
  useConnectionState: () => (mocks.online ? "online" : "offline"),
}));
vi.mock("@jeswr/suite-ui", async (original) => ({
  ...(await original<typeof import("@jeswr/suite-ui")>()),
  toast: mocks.toast,
}));
vi.mock("../src/apps/notes/components/note-cover", () => ({
  NoteCover: ({ src }: { src: string }) => h("img", { src, alt: "" }),
}));
const { Dialog, DialogContent, DialogTitle } = await import("@jeswr/suite-ui");
const { CaptureBar } = await import("../src/apps/notes/components/capture-bar");

const frame = () => act(() => new Promise((resolve) => setTimeout(resolve, 5)));
const field = <T extends HTMLElement>(label: string) => {
  const found = document.querySelector<T>(`[aria-label="${label}"]`);
  expect(found, label).toBeTruthy();
  return found as T;
};
const button = (name: string) =>
  [...document.querySelectorAll<HTMLButtonElement>("button")].find(
    (item) => item.getAttribute("aria-label") === name || item.textContent?.trim() === name,
  ) as HTMLButtonElement;
async function fill(label: string, value: string) {
  const element = field<HTMLInputElement | HTMLTextAreaElement>(label);
  await act(() => {
    const prototype =
      element.tagName === "TEXTAREA"
        ? window.HTMLTextAreaElement.prototype
        : window.HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, "value")?.set?.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function press(element: Element, name: string, modifiers: KeyboardEventInit = {}) {
  const event = new KeyboardEvent("keydown", {
    key: name,
    bubbles: true,
    cancelable: true,
    ...modifiers,
  });
  await act(() => element.dispatchEvent(event));
  await frame();
  return event;
}
const items = () =>
  [...document.querySelectorAll<HTMLElement>(".notes-capture-row")].map((row) => {
    const text = row.querySelector<HTMLInputElement>('input:not([type="checkbox"])')?.value;
    return `${"-".repeat(Number.parseInt(row.style.marginInlineStart || "0", 10) / 28)}${text}`;
  });
const create = () => mocks.context.create as ReturnType<typeof vi.fn>;
async function openList(...texts: string[]) {
  const ui = await mount(h(CaptureBar));
  await click(button("New list"));
  for (const [index, text] of texts.entries()) {
    if (index) await press(field(`List item ${index}`), "Enter");
    await fill(`List item ${index + 1}`, text);
  }
  expect(items()).toEqual(texts);
  return ui;
}
function transfer(type: "paste" | "drop" | "dragover", files: File[], text = "") {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, type === "paste" ? "clipboardData" : "dataTransfer", {
    value: { files, types: files.length ? ["Files"] : ["text/plain"], getData: () => text },
  });
  return event;
}
const png = (name = "bird.png") => new File(["x"], name, { type: "image/png" });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.online = true;
  localStorage.clear();
  mocks.context = {
    active: {},
    archived: {},
    trashed: {},
    labels: [],
    create: vi.fn(async () => ({})),
    store: { uploadImage: vi.fn(async (file: File) => `https://pod.example/media/${file.name}`) },
    session: { fetch: vi.fn(), webId: "https://pod.example/#me" },
    prefs: { pinned: [], colours: {}, view: "grid", order: [], showTicked: false },
  };
});

it("opens this phone's pictures first and still offers Drive and Photos while writing a note", async () => {
  const previous = globalThis.matchMedia;
  const media = window.matchMedia.bind(window);
  vi.stubGlobal("matchMedia", (query: string) => ({
    ...media(query),
    matches: query.includes("pointer: coarse"),
  }));
  const host = vi.fn();
  const release = setPickerHost(host);
  try {
    await mount(h(CaptureBar));
    await act(() => field("Take a note").click());
    const input = field<HTMLInputElement>("Choose images");
    const opened = vi.spyOn(input, "click");
    await click(button("Add image"));
    expect(opened).toHaveBeenCalledOnce();
    expect(host).not.toHaveBeenCalled();
    await click(button("Photos or Drive"));
    expect(host).toHaveBeenCalledWith(
      expect.objectContaining({ multiple: true, give: "files", maxBytes: 20 * 1024 * 1024 }),
    );
  } finally {
    release();
    vi.stubGlobal("matchMedia", previous);
  }
});

// Every press in the picker counted as one outside the box, which saved the note without its picture.
it("stays open while its picker is, and takes the picture that is chosen there", async () => {
  await mount(h(CaptureBar));
  await act(() => field("Take a note").click());
  await fill("Note text", "Two birds");
  let asked: PickRequest | undefined;
  const release = setPickerHost((request) => {
    asked = request;
  });
  await click(button("Add image"));
  release();
  const picker = await mount(
    h(
      Dialog,
      { open: true },
      h(
        DialogContent,
        { "aria-describedby": undefined },
        h(DialogTitle, null, "Add a picture"),
        h("button", { type: "button" }, "bird.png"),
      ),
    ),
  );
  for (const target of [
    button("bird.png"),
    document.querySelector('[data-slot="dialog-overlay"]') as Element,
  ])
    await act(() => {
      target.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
      target.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
  await picker.unmount();
  expect(create()).not.toHaveBeenCalled();
  expect(field<HTMLTextAreaElement>("Note text").value).toBe("Two birds");
  expect(asked).toMatchObject({ give: "files", multiple: true });
  const input = field<HTMLInputElement>("Choose images");
  Object.defineProperty(input, "files", { value: [png()], configurable: true });
  await act(() => input.dispatchEvent(new Event("change", { bubbles: true })));
  await click(button("Close"));
  expect(create()).toHaveBeenCalledOnce();
  expect(JSON.stringify(create().mock.calls[0]?.[0])).toContain("media/bird.png");
});

// On a pod that took its time the keyboard was left on the button that had gone.
it("gives the keyboard back to the closed box once a slow pod has the note", async () => {
  for (const close of ["Enter", "Escape", "mouse"]) {
    const saved = deferred<object>();
    create().mockReturnValueOnce(saved.promise);
    const ui = await mount(h(CaptureBar));
    await act(() => field("Take a note").click());
    await fill("Note text", "Ring the plumber");
    button("Close").focus();
    if (close === "Escape") await press(field("Note text"), "Escape");
    else
      await act(() =>
        button("Close").dispatchEvent(
          new MouseEvent("click", { bubbles: true, detail: close === "mouse" ? 1 : 0 }),
        ),
      );
    const saving = () => document.querySelector(".notes-capture-footer [role='status']");
    expect(saving()?.textContent).toBe("Saving…");
    expect(field<HTMLTextAreaElement>("Note text").value).toBe("Ring the plumber");
    await act(() => (document.activeElement as HTMLElement | null)?.blur());
    await act(async () => saved.resolve({}));
    await frame();
    expect(saving()).toBeNull();
    expect(document.activeElement === field("Take a note"), close).toBe(close !== "mouse");
    await ui.unmount();
  }
});

it("goes from the title to the text on Enter", async () => {
  await mount(h(CaptureBar));
  await act(() => field("Take a note").click());
  await act(() => field("Note title").focus());
  expect((await press(field("Note title"), "Enter")).defaultPrevented).toBe(true);
  expect(document.activeElement).toBe(field("Note text"));
});

it("lets go of the closed box on Escape, so that the next letter is a shortcut", async () => {
  await mount(h(CaptureBar));
  const closed = field<HTMLInputElement>("Take a note");
  await act(() => closed.focus());
  await press(closed, "Escape", { isComposing: true });
  expect(document.activeElement).toBe(closed);
  await press(closed, "Escape");
  expect(document.activeElement).toBe(document.body);
  expect(document.querySelector('[aria-label="Note text"]')).toBeNull();
});

it("opens on a click, Enter or a typed letter, and not on a shortcut", async () => {
  await mount(h(CaptureBar));
  const closed = () => field<HTMLInputElement>("Take a note");
  await press(closed(), "Shift");
  await act(() => {
    closed().dispatchEvent(
      new KeyboardEvent("keydown", { key: "k", ctrlKey: true, bubbles: true }),
    );
  });
  expect(document.querySelector('[aria-label="Note text"]')).toBeNull();
  // The letter itself goes on into the box; Enter would only start it with an empty line.
  expect((await press(closed(), "k")).defaultPrevented).toBe(false);
  expect(document.activeElement).toBe(field("Note text"));
  await press(field("Note text"), "Escape");
  expect((await press(closed(), "Enter")).defaultPrevented).toBe(true);
  expect(document.activeElement).toBe(field("Note text"));
});

it("takes in what is pasted, dictated or composed, and what AltGr types", async () => {
  await mount(h(CaptureBar));
  const closed = () => field<HTMLInputElement>("Take a note");
  const text = () => field<HTMLTextAreaElement>("Note text");
  const enter = (value: string, isComposing: boolean) =>
    act(() => {
      const box = closed();
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(box, value);
      box.dispatchEvent(Object.assign(new Event("input", { bubbles: true }), { isComposing }));
    });
  // Focus alone, as on coming back from another window, leaves it closed.
  await act(() => closed().focus());
  await enter("Pasted words", false);
  expect(text().value).toBe("Pasted words");
  expect(text().selectionStart).toBe(12);
  await fill("Note text", "");
  await press(text(), "Escape");
  await press(closed(), "Process");
  await enter("かな", true);
  // Swapping the field now would break the input method.
  expect(closed().value).toBe("かな");
  await act(() => {
    closed().dispatchEvent(new Event("compositionend", { bubbles: true }));
  });
  expect(text().value).toBe("かな");
  await fill("Note text", "");
  await press(text(), "Escape");
  await act(() => {
    closed().dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "€",
        ctrlKey: true,
        altKey: true,
        modifierAltGraph: true,
        bubbles: true,
      }),
    );
  });
  expect(document.activeElement).toBe(text());
});

it("keeps the line breaks of a paste into the closed box, even when there is also a picture", async () => {
  await mount(h(CaptureBar));
  const closed = field<HTMLInputElement>("Take a note");
  await act(() => closed.focus());
  const paste = transfer(
    "paste",
    [png()],
    "Bakery\r\nBring a bag\r\n[ ] Bread\r\nAsk for a receipt",
  );
  await act(() => closed.dispatchEvent(paste));
  expect(paste.defaultPrevented).toBe(true);
  const text = field<HTMLTextAreaElement>("Note text");
  expect(text.value).toBe("Bakery\nBring a bag\n[ ] Bread\nAsk for a receipt");
  expect(document.activeElement).toBe(text);
  expect(text.selectionStart).toBe(text.value.length);
  await click(button("Close"));
  expect(create().mock.calls[0]?.[0]).toEqual({
    title: "Bakery",
    body:
      "<p>Bring a bag</p>" +
      taskListHtml([{ text: "Bread", checked: false }]) +
      "<p>Ask for a receipt</p>",
    labels: [],
  });
});

it("continues a typed list on Enter and ends it on an empty item", async () => {
  const ui = await mount(h(CaptureBar));
  await act(() => field("Take a note").click());
  await fill("Note text", "- milk");
  const text = () => field<HTMLTextAreaElement>("Note text");
  text().setSelectionRange(6, 6);
  await press(text(), "Enter");
  expect(text().value).toBe("- milk\n- ");
  text().setSelectionRange(9, 9);
  await press(text(), "Enter");
  expect(text().value).toBe("- milk\n");
  expect((await press(text(), "Enter")).defaultPrevented).toBe(false);
  await click(button("Close"));
  expect(create()).toHaveBeenCalledWith(
    { title: "", body: "<ul><li><p>milk</p></li></ul>", labels: [] },
    false,
    "default",
    [],
    expect.any(String),
    "first",
  );
  await ui.unmount();
});

it("turns text into a checklist and back", async () => {
  await mount(h(CaptureBar));
  await act(() => field("Take a note").click());
  await fill("Note text", "Milk\n[x] Bread");
  await click(button("Checklist"));
  expect(items()).toEqual(["Milk", "Bread"]);
  expect(field<HTMLInputElement>("Complete item 2").checked).toBe(true);
  expect(button("Checklist").getAttribute("aria-pressed")).toBe("true");
  await click(button("Checklist"));
  expect(field<HTMLTextAreaElement>("Note text").value).toBe("Milk\n[x] Bread");
});

it("gets back the same list, and the same text, after switching and switching back", async () => {
  await openList("Clothes", "Socks");
  await press(field("List item 2"), "]", { ctrlKey: true });
  await click(button("Checklist"));
  expect(field<HTMLTextAreaElement>("Note text").value).toBe("Clothes\n  Socks");
  await click(button("Checklist"));
  expect(items()).toEqual(["Clothes", "-Socks"]);
  await click(button("Checklist"));
  await fill("Note text", "1. Jaws\n2. Alien\n2001. A Space Odyssey");
  await click(button("Checklist"));
  expect(items()).toEqual(["Jaws", "Alien", "2001. A Space Odyssey"]);
  await click(button("Checklist"));
  expect(field<HTMLTextAreaElement>("Note text").value).toBe(
    "1. Jaws\n2. Alien\n2001. A Space Odyssey",
  );
});

it("splits, nests, moves and removes items from the keyboard, and saves the nesting", async () => {
  await openList("Clothes", "Socks", "Food");
  await press(field("List item 2"), "]", { ctrlKey: true });
  expect(items()).toEqual(["Clothes", "-Socks", "Food"]);
  await press(field("List item 3"), "ArrowUp", { altKey: true, shiftKey: true });
  expect(items()).toEqual(["Food", "Clothes", "-Socks"]);
  expect(document.activeElement).toBe(field("List item 1"));
  expect(document.querySelector('.notes-capture [aria-live="polite"]')?.textContent).toBe(
    "Food, 1 of 3",
  );
  await press(field("List item 3"), "[", { ctrlKey: true });
  await press(field("List item 3"), "]", { metaKey: true });
  expect(items()).toEqual(["Food", "Clothes", "-Socks"]);
  // Enter in the middle of an item splits it at the same level.
  field<HTMLInputElement>("List item 3").setSelectionRange(3, 3);
  await press(field("List item 3"), "Enter");
  expect(items()).toEqual(["Food", "Clothes", "-Soc", "-ks"]);
  expect(document.activeElement).toBe(field("List item 4"));
  // Backspace at the start leaves the level first, then removes the empty item.
  await fill("List item 4", "");
  await press(field("List item 4"), "Backspace");
  expect(items()).toEqual(["Food", "Clothes", "-Soc", ""]);
  await press(field("List item 4"), "Backspace");
  expect(items()).toEqual(["Food", "Clothes", "-Soc"]);
  expect(document.activeElement).toBe(field("List item 3"));
  await press(field("List item 3"), "ArrowUp");
  expect(document.activeElement).toBe(field("List item 2"));
  await press(field("List item 2"), "ArrowDown");
  expect(document.activeElement).toBe(field("List item 3"));
  await click(field("Remove item 1"));
  await click(button("Close"));
  expect(create()).toHaveBeenCalledWith(
    {
      title: "",
      body: taskListHtml([
        { text: "Clothes", checked: false },
        { text: "Soc", checked: false, indent: 1 },
      ]),
      labels: [],
    },
    false,
    "default",
    [],
    expect.any(String),
    "first",
  );
});

it("leaves the level on Enter in an empty nested item, and keeps other keys alone", async () => {
  await openList("A", "B");
  await press(field("List item 2"), "]", { ctrlKey: true });
  await press(field("List item 2"), "Enter");
  expect(items()).toEqual(["A", "-B", "-"]);
  await press(field("List item 3"), "Enter");
  expect(items()).toEqual(["A", "-B", ""]);
  await press(field("List item 3"), "Enter");
  expect(items()).toEqual(["A", "-B", ""]);
  field<HTMLInputElement>("List item 1").setSelectionRange(1, 1);
  expect((await press(field("List item 1"), "Backspace")).defaultPrevented).toBe(false);
  expect((await press(field("List item 1"), "x")).defaultPrevented).toBe(false);
  await press(field("List item 1"), "ArrowUp", { altKey: true, shiftKey: true });
  expect(items()).toEqual(["A", "-B", ""]);
});

it("pastes several lines as several items", async () => {
  await openList("Buy ");
  const input = field<HTMLInputElement>("List item 1");
  input.setSelectionRange(4, 4);
  await act(() => input.dispatchEvent(transfer("paste", [], "milk\n- bread\n[x] eggs")));
  expect(items()).toEqual(["Buy milk", "bread", "eggs"]);
  expect(field<HTMLInputElement>("Complete item 3").checked).toBe(true);
  const single = transfer("paste", [], "one line");
  await act(() => field("List item 1").dispatchEvent(single));
  expect(single.defaultPrevented).toBe(false);
  await click(button("Add item"));
  await frame();
  expect(document.activeElement).toBe(field("List item 4"));
});

it("drags an item by its handle to another place and level", async () => {
  await openList("A", "B", "C");
  const rows = [...document.querySelectorAll<HTMLElement>(".notes-capture-row")];
  rows.forEach((row, index) => {
    row.getBoundingClientRect = () => new DOMRect(0, index * 40, 300, 40);
  });
  const handle = rows[0]?.querySelector(".notes-task-handle") as Element;
  const send = (target: EventTarget, type: string, clientX: number, clientY: number) =>
    act(() =>
      target.dispatchEvent(
        new MouseEvent(type, { bubbles: true, cancelable: true, clientX, clientY }),
      ),
    );
  await send(handle, "pointerdown", 0, 20);
  await send(window, "pointermove", 30, 70);
  expect(document.querySelector(".notes-task-drop")).toBeTruthy();
  await send(window, "pointerup", 30, 70);
  expect(document.querySelector(".notes-task-drop")).toBeNull();
  expect(items()).toEqual(["B", "-A", "C"]);
  await send(document.querySelector(".notes-task-handle") as Element, "pointerdown", 0, 20);
  await send(window, "pointercancel", 0, 100);
  expect(items()).toEqual(["B", "-A", "C"]);
});

it("adds images by paste, drop and button, with a description, and saves them", async () => {
  const ui = await mount(h(CaptureBar));
  const root = document.querySelector(".notes-capture") as HTMLElement;
  await act(() => root.dispatchEvent(transfer("dragover", [png()])));
  expect(root.dataset.drop).toBe("true");
  await act(() => root.dispatchEvent(transfer("drop", [png("a.png")])));
  expect(root.dataset.drop).toBeUndefined();
  await act(() => root.dispatchEvent(transfer("paste", [png("b.png")])));
  await fill("Description of image 2", "A bird");
  expect(document.querySelectorAll(".notes-capture-images img")).toHaveLength(2);
  const notice = button("Remove image 1").getAttribute("aria-describedby");
  expect(notice && document.getElementById(notice)?.textContent).toContain("can't be undone");
  await click(button("Remove image 1"));
  // Copied text that carries a picture of itself is text.
  const both = transfer("paste", [png()], "text");
  await act(() => root.dispatchEvent(both));
  expect(both.defaultPrevented).toBe(false);
  await click(button("Close"));
  expect(create()).toHaveBeenCalledWith(
    {
      title: "",
      body: '<img src="https://pod.example/media/b.png" alt="A bird">',
      labels: [],
    },
    false,
    "default",
    [],
    expect.any(String),
    "first",
  );
  await ui.unmount();
});

it("says why an image can't be added", async () => {
  await mount(h(CaptureBar));
  const root = document.querySelector(".notes-capture") as HTMLElement;
  const drop = (file: File) => act(() => root.dispatchEvent(transfer("drop", [file])));
  await drop(new File(["x"], "a.txt", { type: "text/plain" }));
  expect(mocks.toast.error).toHaveBeenLastCalledWith("Only images can be added to a note.");
  await drop(new File(["x"], "a.tiff", { type: "image/tiff" }));
  expect(mocks.toast.error).toHaveBeenCalledTimes(2);
  (mocks.context.store as { uploadImage: ReturnType<typeof vi.fn> }).uploadImage = vi.fn(
    async () => {
      throw new Error("full");
    },
  );
  await drop(png());
  expect(mocks.toast.error).toHaveBeenLastCalledWith("Couldn't add this image. Try again.");
  mocks.online = false;
  // Without a connection it is kept on the device, unless that refuses too.
  mocks.context.pictures = {
    keep: vi.fn(async () => {
      throw new Error("no room");
    }),
  };
  await fill("Note text", "Offline now");
  await drop(png());
  expect(mocks.toast.error).toHaveBeenLastCalledWith(
    "This device can't keep the image. Add it when you're back online.",
  );
  expect(document.querySelector(".notes-capture-images")).toBeNull();
});

it("waits for an image on its way, and keeps the typed text if the page goes first", async () => {
  const sent = deferred<string>();
  (mocks.context.store as { uploadImage: unknown }).uploadImage = vi.fn(() => sent.promise);
  const ui = await mount(h(CaptureBar));
  await act(() => field("Take a note").click());
  await fill("Note text", "With a picture");
  await act(() =>
    document.querySelector(".notes-capture")?.dispatchEvent(transfer("paste", [png()])),
  );
  expect(document.querySelector(".notes-capture-images")?.textContent).toBe("Adding image…");
  await click(button("Close"));
  expect(create()).not.toHaveBeenCalled();
  expect(localStorage.getItem([...Object.keys(localStorage)][0] as string)).toContain(
    "With a picture",
  );
  await ui.unmount();
  await act(() => sent.resolve("https://pod.example/media/late.png"));
  await frame();
  expect(create()).toHaveBeenCalledExactlyOnceWith(
    {
      title: "With a picture",
      body: '<img src="https://pod.example/media/late.png" alt="">',
      labels: [],
    },
    false,
    "default",
    [],
    expect.any(String),
    "first",
  );
});

// The next box used to stay disabled, and a reload warned about a note that never was.
it("frees the next box when the only image of an empty note fails after leaving", async () => {
  const sent = deferred<string>();
  (mocks.context.store as { uploadImage: unknown }).uploadImage = vi.fn(() => sent.promise);
  const left = await mount(h(CaptureBar));
  await act(() =>
    document.querySelector(".notes-capture")?.dispatchEvent(transfer("paste", [png()])),
  );
  await left.unmount();
  await mount(h(CaptureBar, { label: "Trip" }));
  expect(field<HTMLInputElement>("Take a note").disabled).toBe(true);
  await act(() => sent.reject(new Error("full")));
  await frame();
  expect(field<HTMLInputElement>("Take a note").disabled).toBe(false);
  expect(create()).not.toHaveBeenCalled();
  expect(Object.keys(localStorage).filter((key) => key.startsWith("notes-capture"))).toEqual([]);
});

it("forgets text that was cleared just before closing", async () => {
  const ui = await mount(h(CaptureBar));
  await act(() => field("Take a note").click());
  await fill("Note text", "Never mind");
  await act(() => window.dispatchEvent(new Event("pagehide")));
  const kept = () => Object.keys(localStorage).filter((key) => key.startsWith("notes-capture"));
  expect(kept()).toHaveLength(1);
  await fill("Note text", "");
  await click(button("Close"));
  expect(kept()).toEqual([]);
  await ui.unmount();
  await mount(h(CaptureBar));
  expect(document.querySelector('[aria-label="Note text"]')).toBeNull();
});

it("brings back a checklist's levels and images after a failed save", async () => {
  mocks.context.create = vi.fn().mockRejectedValue(new Error("Offline"));
  const ui = await openList("Clothes", "Socks");
  await press(field("List item 2"), "]", { ctrlKey: true });
  await act(() =>
    document.querySelector(".notes-capture")?.dispatchEvent(transfer("paste", [png()])),
  );
  await ui.unmount();
  await frame();
  mocks.context.create = vi.fn(async () => ({}));
  await mount(h(CaptureBar));
  expect(items()).toEqual(["Clothes", "-Socks"]);
  expect(document.querySelector(".notes-capture-images img")?.getAttribute("src")).toBe(
    "https://pod.example/media/bird.png",
  );
  await click(button("Close"));
  expect(create()).toHaveBeenCalledWith(
    expect.objectContaining({ body: expect.stringContaining("bird.png") }),
    false,
    "default",
    [],
    expect.any(String),
  );
});

it("keeps an image on this device without a connection, and gives it to the note", async () => {
  mocks.online = false;
  const pictures = {
    keep: vi.fn(async () => "kept-1"),
    read: vi.fn(async () => png()),
    tidy: vi.fn(async () => {}),
  };
  mocks.context.pictures = pictures;
  const ui = await mount(h(CaptureBar));
  const camera = field<HTMLInputElement>("Photo from the camera");
  // The phone's own camera, opened by the person: nothing asks for the camera on opening Notes.
  expect(camera.getAttribute("capture")).toBe("environment");
  const take = async (file: File) => {
    Object.defineProperty(camera, "files", { configurable: true, value: [file] });
    await act(async () => camera.dispatchEvent(new Event("change", { bubbles: true })));
    await frame();
  };
  await take(png());
  await fill("Description of image 1", "Receipt");
  await click(button("Close"));
  expect(create()).toHaveBeenCalledWith(
    { title: "", body: "", labels: [] },
    false,
    "default",
    [{ id: "kept-1", alt: "Receipt" }],
    expect.any(String),
    "first",
  );
  expect((mocks.context.store as { uploadImage: unknown }).uploadImage).not.toHaveBeenCalled();
  await take(png());
  await click(button("Remove image 1"));
  expect(pictures.tidy).toHaveBeenCalledWith(["kept-1"]);
  // The browser says it is online, but the pod gives no answer.
  mocks.online = true;
  (mocks.context.store as { uploadImage: unknown }).uploadImage = vi.fn(async () => {
    throw new PodUnreachableError(new TypeError("Failed to fetch"));
  });
  await ui.unmount();
  await mount(h(CaptureBar));
  const again = field<HTMLInputElement>("Photo from the camera");
  Object.defineProperty(again, "files", { configurable: true, value: [png()] });
  await act(async () => again.dispatchEvent(new Event("change", { bubbles: true })));
  await frame();
  expect(pictures.keep).toHaveBeenCalledTimes(3);
  const upload = (mocks.context.store as { uploadImage: ReturnType<typeof vi.fn> }).uploadImage;
  expect(upload.mock.calls[0]?.[1]).toEqual(expect.any(String));
  expect(pictures.keep).toHaveBeenLastCalledWith(expect.any(File), upload.mock.calls[0]?.[1]);
  expect(document.querySelectorAll(".notes-capture-images img")).toHaveLength(1);
});

it("offers items from the person's earlier lists, for the finger and the eye only", async () => {
  mocks.context.notes = [
    {
      location: "active",
      body: taskListHtml(["Oat milk", "Olives", "Oats"].map((text) => ({ text, checked: true }))),
    },
  ];
  await openList("Bread", "oa");
  await act(() => field("List item 2").focus());
  await act(() => new Promise((resolve) => setTimeout(resolve, 250)));
  const offered = () =>
    [...document.querySelectorAll(".notes-suggestions button")].map((item) => item.textContent);
  expect(offered()).toEqual(["Oat milk", "Oats", "Hide"]);
  const box = document.querySelector(".notes-suggestions") as HTMLElement;
  expect(box.getAttribute("aria-hidden")).toBe("true");
  expect([...box.querySelectorAll("button")].every((item) => item.tabIndex === -1)).toBe(true);
  await click(button("Oat milk"));
  // It fills the item and goes on to the next one.
  expect(items()).toEqual(["Bread", "Oat milk", ""]);
  expect(document.activeElement).toBe(field("List item 3"));
  await fill("List item 3", "ol");
  expect(offered()).toEqual(["Olives", "Hide"]);
  // Escape closes the suggestions first, and the box only after that.
  expect((await press(field("List item 3"), "Escape")).defaultPrevented).toBe(true);
  expect(offered()).toEqual([]);
  expect(items()).toHaveLength(3);
  await fill("List item 3", "oli");
  expect(offered()).toEqual([]);
});

it("sets text for another storage aside, and asks about text of no known storage", async () => {
  const { getPendingDrafts } = await import("../src/apps/notes/state/draft-registry");
  const webId = "https://pod.example/#me";
  (mocks.context.session as Record<string, unknown>).storageUrl = "https://pod.example/";
  const { tabId } = getPendingDrafts(webId);
  const key = `notes-capture-draft:${tabId}`;
  const draft = { webId, title: "", labels: [], pinned: false, colour: "default", tabId };
  localStorage.setItem(
    key,
    JSON.stringify({ ...draft, body: "For the other", podRoot: "https://other.example/" }),
  );
  const first = await mount(h(CaptureBar));
  // It neither fills this box nor is saved when the box goes; its own storage gets it.
  expect(document.querySelector("textarea")).toBeNull();
  await first.unmount();
  expect(create()).not.toHaveBeenCalled();
  expect(localStorage.getItem(key)).toBeNull();
  const kept = Object.values({ ...localStorage }).filter((text) => text.includes("For the other"));
  expect(kept).toHaveLength(1);
  localStorage.setItem(key, JSON.stringify({ ...draft, body: "From an older release" }));
  const second = await mount(h(CaptureBar));
  expect(field<HTMLTextAreaElement>("Note text").value).toBe("From an older release");
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("without the storage");
  await click(button("Close"));
  expect(create()).not.toHaveBeenCalled();
  await click(button("Save anyway"));
  expect(create()).toHaveBeenCalledOnce();
  await second.unmount();
});

it("keeps the note and closes when Back is pressed", async () => {
  const { BackLayerProvider } = await import("@jeswr/suite-ui");
  let back: (() => void) | undefined;
  const open = (close: () => void) => {
    back = close;
    return () => {
      back = undefined;
    };
  };
  const ui = await mount(h(BackLayerProvider, { value: open }, h(CaptureBar)));
  expect(back).toBeUndefined();
  await click(button("New list"));
  await fill("List item 1", "Milk");
  await act(() => back?.());
  await frame();
  expect(create()).toHaveBeenCalledOnce();
  expect(document.querySelector(".notes-capture-collapsed")).not.toBeNull();
  expect(back).toBeUndefined();
  await ui.unmount();
});

it("opens the phone's photo picker in one tap, keeps Drive available and preserves a cancelled draft", async () => {
  const before = globalThis.matchMedia;
  vi.stubGlobal("matchMedia", (query: string) => ({
    ...window.matchMedia(query),
    matches: query.includes("pointer: coarse"),
  }));
  const host = vi.fn();
  const release = setPickerHost(host);
  try {
    const ui = await mount(h(CaptureBar));
    const input = field<HTMLInputElement>("Choose images");
    const open = vi.spyOn(input, "click");
    expect(input.getAttribute("capture")).toBeNull();
    expect(input.accept).toBe("image/*");
    expect(input.multiple).toBe(true);
    await click(button("Add image"));
    expect(open).toHaveBeenCalledOnce();
    expect(host).not.toHaveBeenCalled();
    await act(() => field("Take a note").click());
    await fill("Note text", "First words");
    await click(button("Add image"));
    expect(open).toHaveBeenCalledTimes(2);
    await act(() => input.dispatchEvent(new Event("cancel")));
    expect(create()).not.toHaveBeenCalled();
    expect(field<HTMLTextAreaElement>("Note text").value).toBe("First words");
    expect(button("Close").closest("[data-form-actions]")).not.toBeNull();
    await click(button("Photos or Drive"));
    expect(host).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ give: "files", multiple: true }),
    );
    await ui.unmount();
  } finally {
    release();
    vi.stubGlobal("matchMedia", before);
  }
});
