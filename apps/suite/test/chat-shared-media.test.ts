// AUTHORED-BY Claude Opus 5.6
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ChatClient, type Message, type Room } from "../src/apps/chat/lib/client";
import { ChatProvider, type ChatSession, useMessages } from "../src/apps/chat/state/chat-context";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { act, click, h, key, mount } from "./drive-ui-dom";

vi.mock("@/lib/refs", async () => import("../src/lib/refs"));
vi.mock("next/navigation", () => ({
  usePathname: () => "/chat",
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

import { SharedMedia } from "../src/apps/chat/components/shared-media";
import { AddressSet } from "../src/lib/chat-blocked";

const blocked = vi.hoisted(() => ({ people: [] as string[] }));
vi.mock("../src/apps/chat/state/blocked", async (original) => {
  const real = await original<typeof import("../src/apps/chat/state/blocked")>();
  const { useMemo } = await import("react");
  return {
    ...real,
    useBlockedPeople: (...args: Parameters<typeof real.useBlockedPeople>) => {
      const found = real.useBlockedPeople(...args);
      const ids = useMemo(() => new AddressSet(blocked.people), []);
      return { ...found, ids };
    },
  };
});

const ROOT = "https://alice.example/";
const ME = `${ROOT}profile#me`;
const BOB = `${ROOT}people/bob#me`;
let pod: ReturnType<typeof createDemoPod>;
let session: ChatSession;
let me: ChatClient;
let bob: ChatClient;
beforeEach(() => {
  blocked.people = [];
  localStorage.clear();
  pod = createDemoPod({ root: ROOT });
  session = {
    mode: "demo",
    webId: ME,
    storageUrl: ROOT,
    displayName: "Alice",
    fetch: pod.fetch,
    subscribe: pod.subscribe,
    reset: async () => {},
  };
  me = new ChatClient(pod.fetch, ROOT, ME);
  bob = new ChatClient(pod.fetch, ROOT, BOB);
  let count = 0;
  vi.spyOn(URL, "createObjectURL").mockImplementation(() => `blob:shared-${++count}`);
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());
const made = (name: string, type = "image/png") => new File(["x"], name, { type });
/** The conversation beside the panel. */
function Conversation({ url }: { url: string }) {
  useMessages(url);
  return null;
}
function Panel({ room, read = true }: { room: Room; read?: boolean }) {
  const failure = () => h("p", null, "Not available");
  return [
    read && h(Conversation, { key: "read", url: room.url }),
    h(SharedMedia, { key: "shared", url: room.url, room, failure }),
  ];
}
const show = (room: Room, props: object = {}) =>
  mount(h(ChatProvider, { session, children: h(Panel, { room, ...props }) }));
const headings = (host: Element) =>
  [...host.querySelectorAll("h3")].map((node) => node.textContent);
const button = (label: string) =>
  [...document.querySelectorAll("button")].find(
    (node) => node.getAttribute("aria-label") === label,
  ) as HTMLButtonElement;

it("sorts what was shared into pictures, files and links, newest first, with who and when", async () => {
  const room = await me.createRoom({ name: "Garden", members: [BOB] });
  await bob.send(room.url, `Old one\n${await bob.attach(room.url, made("old.png"))}`);
  await new Promise((done) => setTimeout(done, 5));
  await me.send(
    room.url,
    `See https://example.org/seeds\n${await me.attach(room.url, made("new.png"))}\n${await me.attach(room.url, made("plan.pdf", "application/pdf"))}\n${await me.attach(room.url, made("clip.mp4", "video/mp4"))}`,
  );
  const view = await show(await me.room(room.url));
  await vi.waitFor(() =>
    expect(headings(view.host)).toEqual(["Photos and videos", "Files", "Links"]),
  );
  await vi.waitFor(() => expect(button("Open image old.png")).toBeDefined());
  const tiles = [...view.host.querySelectorAll(".chat-shared-pictures button")].map((node) =>
    node.getAttribute("aria-label"),
  );
  expect(tiles).toHaveLength(3);
  expect(tiles.at(-1)).toBe("Open image old.png");
  expect(tiles).toContain("Play video clip.mp4");
  const files = view.host.querySelectorAll(".chat-shared-item");
  expect(files[0]?.textContent).toMatch(/^plan\.pdfYou · /);
  expect(files[1]?.textContent).toMatch(/^example\.org\/seedsYou · /);
  expect(files[1]?.querySelector("a")?.getAttribute("rel")).toContain("noopener");
  await click(button("Open image old.png"));
  const dialog = () => document.querySelector('[role="dialog"]') as HTMLElement;
  expect(dialog().querySelector("h2")?.textContent).toBe("old.png");
  expect(dialog().querySelector(".chat-shared-by time")).not.toBeNull();
  // Bob's own picture is his to delete.
  expect(button("Delete old.png")).toBeUndefined();
  await key(dialog(), "Home");
  await key(dialog(), "End");
  expect(dialog().querySelector("h2")?.textContent).toBe("old.png");
});

it("deletes one's own picture from the viewer and goes on to the next", async () => {
  const room = await me.createRoom({ name: "Garden", members: [BOB] });
  const mine = await me.attach(room.url, made("mine.png"));
  await me.send(room.url, mine);
  await new Promise((done) => setTimeout(done, 5));
  await me.send(room.url, await me.attach(room.url, made("also.png")));
  const view = await show(await me.room(room.url));
  await vi.waitFor(() => expect(button("Open image mine.png")).toBeDefined());
  await click(button("Open image mine.png"));
  await click(button("Delete mine.png"));
  const question = document.querySelector('[role="alertdialog"]') as HTMLElement;
  // The question's own keys do not move the picture behind it.
  await key(question, "ArrowLeft");
  expect(document.querySelector(".chat-viewer h2")?.textContent).toBe("mine.png");
  await click(
    [...question.querySelectorAll("button")].find(
      (node) => node.textContent === "Delete",
    ) as Element,
  );
  await vi.waitFor(() =>
    expect(document.querySelector(".chat-viewer h2")?.textContent).toBe("also.png"),
  );
  expect(await me.files(room.url)).not.toContain(mine);
  await view.unmount();
});

// Pictures are listed newest first, so one that arrives moves the others along. The viewer went by
// position: the one on screen changed, and Delete took a picture the reader had not chosen.
it("stays with the picture on screen, and deletes that one, when another arrives", async () => {
  const room = await me.createRoom({ name: "Garden", members: [BOB] });
  const chosen = await me.attach(room.url, made("chosen.png"));
  await me.send(room.url, chosen);
  const view = await show(await me.room(room.url));
  await vi.waitFor(() => expect(button("Open image chosen.png")).toBeDefined());
  await click(button("Open image chosen.png"));
  await click(button("Delete chosen.png"));
  await new Promise((done) => setTimeout(done, 5));
  const later = await me.attach(room.url, made("later.png"));
  await act(() => me.send(room.url, later));
  await vi.waitFor(() =>
    expect(document.querySelector(".chat-viewer-place")?.textContent).toBe("2 / 2"),
  );
  expect(document.querySelector(".chat-viewer h2")?.textContent).toBe("chosen.png");
  const question = document.querySelector('[role="alertdialog"]') as HTMLElement;
  expect(question.querySelector("h2")?.textContent).toBe("Delete chosen.png?");
  await click(
    [...question.querySelectorAll("button")].find(
      (node) => node.textContent === "Delete",
    ) as Element,
  );
  await vi.waitFor(async () => expect(await me.files(room.url)).toEqual([later]));
  await vi.waitFor(() =>
    expect(document.querySelector(".chat-viewer h2")?.textContent).toBe("later.png"),
  );
  await view.unmount();
});

// Both have the message's time once it is read. They changed places then, under the finger.
it("keeps the pictures of one message in their places once the message is read", async () => {
  const room = await me.createRoom({ name: "Garden", members: [BOB] });
  // The addresses have a random part: the later upload is the one that sorts second.
  const [beds, shed] = [
    await me.attach(room.url, made("one.png")),
    await me.attach(room.url, made("two.png")),
  ].sort() as [string, string];
  vi.spyOn(ChatClient.prototype, "roomFiles").mockResolvedValue([
    { url: beds, modified: "2026-12-01T10:00:00.000Z" },
    { url: shed, modified: "2026-12-01T10:00:01.000Z" },
  ]);
  const order = async (messages: Message[]) => {
    const failure = () => null;
    const view = await mount(
      h(ChatProvider, {
        session,
        children: h(SharedMedia, { url: room.url, room, failure, messages }),
      }),
    );
    await vi.waitFor(() => expect(button("Open image one.png")).toBeDefined());
    const names = [...view.host.querySelectorAll(".chat-shared-pictures button")].map((node) =>
      node.getAttribute("aria-label"),
    );
    await view.unmount();
    return names;
  };
  const before = await order([]);
  expect(before).toHaveLength(2);
  const sent = await me.send(room.url, `${beds}\n${shed}`);
  expect(await order([sent])).toEqual(before);
});

it("shows more on request, and says so when nothing was shared", async () => {
  const room = await me.createRoom({ name: "Garden", members: [BOB] });
  const empty = await show(await me.room(room.url), { read: false });
  await vi.waitFor(() => expect(empty.host.textContent).toBe("FilesNo files in this room."));
  await empty.unmount();
  for (let index = 0; index < 7; index++)
    await me.attach(room.url, made(`${index}.txt`, "text/plain"));
  const view = await show(await me.room(room.url), { read: false });
  await vi.waitFor(() => expect(view.host.querySelectorAll("li")).toHaveLength(5));
  // With no message that names them, the pod's own date and the folder's owner stand in.
  expect(view.host.querySelector(".chat-shared-item")?.textContent).toMatch(/You · /);
  await click(button("Show more files"));
  expect(view.host.querySelectorAll("li")).toHaveLength(7);
  expect(button("Show more files")).toBeUndefined();
  expect(document.activeElement?.className).toBe("chat-shared-list");
});

it("leaves out what a blocked person shared, and what may be theirs", async () => {
  const room = await me.createRoom({ name: "Garden", members: [BOB] });
  await bob.send(
    room.url,
    `https://example.org/bobs\n${await bob.attach(room.url, made("bobs.png"))}`,
  );
  await me.send(
    room.url,
    `https://example.org/mine\n${await me.attach(room.url, made("mine.txt", "text/plain"))}`,
  );
  const known = await me.room(room.url);
  blocked.people = [BOB];
  const view = await show(known);
  await vi.waitFor(() => expect(view.host.textContent).toContain("example.org/mine"));
  expect(view.host.textContent).toContain("mine.txt");
  expect(view.host.innerHTML).not.toContain("bobs");
  await view.unmount();
  // An older room keeps every file in one folder: nothing there says whose one is.
  const { memberContainers: _, ...older } = known;
  await me.attach(room.url, made("loose.txt", "text/plain"));
  const old = await show(older);
  await vi.waitFor(() => expect(old.host.textContent).toContain("example.org/mine"));
  expect(old.host.textContent).toContain("mine.txt");
  expect(old.host.textContent).not.toContain("loose.txt");
  expect(old.host.textContent).toContain("left out: you blocked someone here");
});

it("says so when the pod does not give the list", async () => {
  const room = await me.createRoom({ name: "Garden", members: [BOB] });
  vi.spyOn(ChatClient.prototype, "roomFiles").mockRejectedValue(new Error("no"));
  const view = await show(room, { read: false });
  await vi.waitFor(() => expect(view.host.textContent).toBe("FilesNot available"));
});
