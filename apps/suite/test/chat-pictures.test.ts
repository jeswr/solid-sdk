// AUTHORED-BY Claude Opus 5.6
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ChatProvider, type ChatSession } from "../src/apps/chat/state/chat-context";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { act, click, h, key, mount } from "./drive-ui-dom";

vi.mock("@/lib/refs", async () => import("../src/lib/refs"));

import { MessageFiles } from "../src/apps/chat/components/attachments";
import { DraftFile } from "../src/apps/chat/components/draft-file";
import { useKeepUploaded } from "../src/apps/chat/state/media";

const ROOT = "https://alice.example/";
const ROOM = `${ROOT}chat/rooms/garden/`;
const file = (name: string) => `${ROOM}members/abc/0a1b2c3d-${name}`;
let pod: ReturnType<typeof createDemoPod>;
let session: ChatSession;
const revoked: string[] = [];
beforeEach(() => {
  pod = createDemoPod({ root: ROOT });
  session = {
    mode: "demo",
    webId: `${ROOT}profile#me`,
    storageUrl: ROOT,
    displayName: "Alice",
    fetch: vi.fn(pod.fetch),
    subscribe: pod.subscribe,
    reset: async () => {},
  };
  let count = 0;
  revoked.length = 0;
  vi.spyOn(URL, "createObjectURL").mockImplementation(() => `blob:picture-${++count}`);
  vi.spyOn(URL, "revokeObjectURL").mockImplementation((url) => void revoked.push(url));
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});
const put = (name: string, type = "image/png") =>
  pod.fetch(file(name), { method: "PUT", headers: { "content-type": type }, body: "x" });
const reads = () =>
  vi
    .mocked(session.fetch)
    .mock.calls.map(([url]) => String(url))
    .filter((url) => url.includes("0a1b2c3d"));
const conversation = (...messages: string[][]) =>
  h(ChatProvider, {
    session,
    children: h(
      "div",
      { role: "log" },
      messages.map((files, index) =>
        h(MessageFiles, { key: index, files, about: `Message ${index}` }),
      ),
    ),
  });
const button = (label: string) =>
  [...document.querySelectorAll("button")].find(
    (node) => node.getAttribute("aria-label") === label,
  ) as HTMLButtonElement;
const ready = (label: string) => vi.waitFor(() => expect(button(label)).toBeDefined());
const dialog = () => document.querySelector('[role="dialog"]') as HTMLElement;
const title = () => dialog().querySelector("h2")?.textContent;

it("lays several pictures out as one grid, the last standing for the ones left out", async () => {
  const names = ["a.png", "b.png", "c.png", "d.png", "e.png", "f.png"];
  for (const name of names) await put(name);
  const view = await mount(conversation(names.map(file)));
  const grid = view.host.querySelector(".chat-pictures") as HTMLElement;
  expect(grid.dataset.count).toBe("4");
  await ready("Open image d.png, and 2 more");
  expect(grid.querySelectorAll("button")).toHaveLength(4);
  expect(grid.textContent).toBe("+2");
  // The two left out are read only once the viewer comes near them.
  expect(reads()).toHaveLength(4);
  await click(button("Open image d.png, and 2 more"));
  expect(title()).toBe("d.png");
  await key(dialog(), "ArrowRight");
  expect(title()).toBe("e.png");
  await vi.waitFor(() => expect(dialog().querySelector("img")?.alt).toBe("e.png"));
});

it("goes through every picture of the conversation by key and button, and back to where it began", async () => {
  await put("a.png");
  await put("b.png");
  await put("c.png");
  await mount(conversation([file("a.png")], [file("plan.pdf")], [file("b.png"), file("c.png")]));
  await ready("Open image b.png");
  const outside = vi.fn();
  document.body.addEventListener("keydown", outside);
  await click(button("Open image b.png"));
  expect(title()).toBe("b.png");
  expect(dialog().textContent).toContain("Message 2");
  expect(dialog().querySelector('[role="status"]')?.textContent).toBe("b.png, 2 of 3");
  await key(dialog(), "ArrowLeft");
  expect(title()).toBe("a.png");
  expect(dialog().textContent).toContain("Message 0");
  expect(button("Previous").getAttribute("aria-disabled")).toBe("true");
  await key(dialog(), "ArrowLeft");
  expect(title()).toBe("a.png");
  await key(dialog(), "End");
  expect(title()).toBe("c.png");
  expect(button("Next").getAttribute("aria-disabled")).toBe("true");
  await click(button("Previous"));
  expect(title()).toBe("b.png");
  await vi.waitFor(() =>
    expect(dialog().querySelector("a[download]")?.getAttribute("download")).toBe("b.png"),
  );
  expect(dialog().querySelector('a[href^="/drive/p/"]')?.textContent).toBe("Open in Drive");
  // Each was read once, though it shows both in the message and full screen.
  expect(new Set(reads()).size).toBe(reads().length);
  await key(dialog(), "Escape");
  await vi.waitFor(() => expect(document.activeElement).toBe(button("Open image b.png")));
});

async function pointer(target: Element, name: string, x: number, y: number, type = "touch") {
  const event = new Event(name, { bubbles: true, cancelable: true });
  const data = { clientX: x, clientY: y, pointerType: type, isPrimary: true, pointerId: 1 };
  for (const [property, value] of Object.entries(data))
    Object.defineProperty(event, property, { value });
  await act(() => void target.dispatchEvent(event));
}
it("moves on a swipe, closes on a swipe down, and leaves the message below alone", async () => {
  await put("a.png");
  await put("b.png");
  const below = vi.fn();
  await mount(
    h(
      "div",
      { onPointerDown: below, onClick: below },
      conversation([file("a.png"), file("b.png")]),
    ),
  );
  await ready("Open image a.png");
  await click(button("Open image a.png"));
  below.mockClear();
  const stage = () => dialog().querySelector(".chat-viewer-stage") as Element;
  await pointer(stage(), "pointerdown", 200, 100, "mouse");
  await pointer(stage(), "pointerup", 50, 100, "mouse");
  expect(title()).toBe("a.png");
  await pointer(stage(), "pointerdown", 200, 100);
  await pointer(stage(), "pointerup", 50, 110);
  expect(title()).toBe("b.png");
  await pointer(stage(), "pointerdown", 50, 100);
  await pointer(stage(), "pointerup", 200, 110);
  expect(title()).toBe("a.png");
  await pointer(stage(), "pointerdown", 100, 100);
  await pointer(stage(), "pointerup", 110, 300);
  expect(dialog()).toBeNull();
  expect(below).not.toHaveBeenCalled();
});

it("keeps its place in the grid for a picture that can't be shown, and offers it as a file", async () => {
  await put("a.png");
  await put("page.png", "text/html");
  const view = await mount(conversation([file("a.png"), file("page.png"), file("gone.png")]));
  await vi.waitFor(() => expect(view.host.textContent).toContain("No longer available"));
  expect(view.host.querySelectorAll(".chat-pictures > button")).toHaveLength(3);
  expect(view.host.querySelectorAll("img")).toHaveLength(1);
  await click(button("Open image page.png"));
  await vi.waitFor(() =>
    expect(dialog().textContent).toContain("This picture can't be shown here"),
  );
  expect(dialog().querySelector("img")).toBeNull();
  await key(dialog(), "ArrowRight");
  await vi.waitFor(() =>
    expect(dialog().textContent).toContain("This picture is no longer available."),
  );
});

it("shows a chosen picture in the draft without downloading it again, then lets go", async () => {
  await put("a.png");
  let keep: ReturnType<typeof useKeepUploaded> = () => {};
  const Uses = () => {
    keep = useKeepUploaded();
    return null;
  };
  const draft = (...names: string[]) =>
    h(
      ChatProvider,
      { session, children: null } as never,
      h(Uses),
      ...names.map((name) =>
        h("li", { key: name }, h(DraftFile, { url: file(name), onRemove: removed })),
      ),
    );
  const removed = vi.fn();
  const view = await mount(draft());
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  keep(file("a.png"), new Blob(["x"], { type: "image/png" }));
  // A page named like a picture is no more shown to its sender than to anyone else.
  keep(file("b.png"), new Blob(["x"], { type: "text/html" }));
  await view.render(draft("a.png", "plan.pdf"));
  expect(view.host.querySelector("img")?.getAttribute("src")).toBe("blob:picture-1");
  expect(view.host.querySelectorAll("li")[1]?.querySelector("img")).toBeNull();
  expect(reads()).toEqual([]);
  await click(button("Remove a.png"));
  expect(removed).toHaveBeenCalledOnce();
  await act(() => void vi.runAllTimers());
  expect(revoked).toEqual([]);
  await view.render(draft());
  expect(revoked).toEqual(["blob:picture-1"]);
});
