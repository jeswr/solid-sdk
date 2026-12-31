// AUTHORED-BY Claude Opus 5.6
import { DataFactory, Store } from "n3";
import { beforeEach, expect, it, vi } from "vitest";
import { ChatClient, type Room, RoomGrants } from "../src/apps/chat/lib/client";
import {
  ChatModelError,
  describeRoom,
  MAX_ROOM_DESCRIPTION,
  MAX_ROOM_NAME,
} from "../src/apps/chat/lib/model";
import type { ChatSession } from "../src/apps/chat/state/chat-context";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { act, click, h, key, mount } from "./drive-ui-dom";

const mocks = vi.hoisted(() => ({ session: undefined as unknown, replace: vi.fn() }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/chat",
  useRouter: () => mocks,
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({}),
}));
const { canDescribeRoom, RoomAbout } = await import("../src/apps/chat/components/room-about");
const { ChatProvider } = await import("../src/apps/chat/state/chat-context");

const ROOT = "https://alice.example/";
const ME = `${ROOT}profile#me`;
const BOB = `${ROOT}people/bob#me`;
const CAROL = `${ROOT}people/carol#me`;
const NOTE = "https://vocabulary.example/note";
let pod: ReturnType<typeof createDemoPod>;
let mine: ChatClient;
beforeEach(() => {
  vi.restoreAllMocks();
  vi.stubGlobal("HTMLFormElement", window.HTMLFormElement);
  localStorage.clear();
  pod = createDemoPod({ root: ROOT });
  mine = new ChatClient(pod.fetch, ROOT, ME);
});
const club = () => mine.createRoom({ name: "Club", members: [BOB, CAROL] });
const index = (room: Room) => `${room.url}index.ttl`;
const turtle = async (room: Room) => (await pod.fetch(index(room))).text();
/** Something another app wrote into the room's document. */
async function annotate(room: Room, text: string) {
  const body = `${await turtle(room)}\n<${index(room)}#it> <${NOTE}> "${text}".`;
  const saved = await pod.fetch(index(room), {
    method: "PUT",
    headers: { "content-type": "text/turtle" },
    body,
  });
  expect(saved.ok).toBe(true);
}

it("renames and describes a room for everyone, and keeps what other apps wrote in it", async () => {
  const room = await club();
  await annotate(room, "kept");
  const saved = await mine.describeRoom(room.url, {
    name: "Book club",
    description: "First Tuesdays\nBring cake",
  });
  expect(saved).toMatchObject({ name: "Book club", description: "First Tuesdays\nBring cake" });
  expect(saved.members).toEqual(room.members);
  expect(await turtle(room)).toContain("kept");
  // Another member reads the new name, and may not change it.
  const bob = new ChatClient(pod.fetch, ROOT, BOB);
  expect(await bob.room(room.url)).toMatchObject({
    name: "Book club",
    description: "First Tuesdays\nBring cake",
  });
  await expect(bob.describeRoom(room.url, { name: "Bob's" })).rejects.toMatchObject({
    code: "not-author",
  });
  // An empty description takes it away, and the name stays.
  const bare = await mine.describeRoom(room.url, { description: "  " });
  expect(bare.name).toBe("Book club");
  expect(bare.description).toBeUndefined();
});

it("keeps a change made elsewhere at the same moment, and gives up when that goes on", async () => {
  const room = await club();
  let races = 1;
  const racing = new ChatClient(
    async (input, init) => {
      if (init?.method === "PUT" && String(input) === index(room) && races-- > 0)
        await annotate(room, `race ${races}`);
      return pod.fetch(input, init);
    },
    ROOT,
    ME,
  );
  await racing.describeRoom(room.url, { name: "Chess club" });
  expect(await turtle(room)).toContain("race 0");
  expect((await mine.room(room.url)).name).toBe("Chess club");
  races = 2;
  await expect(racing.describeRoom(room.url, { name: "Never" })).rejects.toMatchObject({
    status: 412,
  });
  expect((await mine.room(room.url)).name).toBe("Chess club");
});

it("refuses names that are no names, direct conversations and other kinds of chat", async () => {
  const room = await club();
  const direct = await mine.createDirect(BOB);
  for (const about of [
    { name: " " },
    { name: "dm:abc" },
    { name: "x".repeat(MAX_ROOM_NAME + 1) },
    { description: "x".repeat(MAX_ROOM_DESCRIPTION + 1) },
  ])
    await expect(mine.describeRoom(room.url, about)).rejects.toMatchObject({
      code: "invalid-input",
    });
  await expect(mine.describeRoom(direct.url, { name: "Us" })).rejects.toMatchObject({
    code: "invalid-input",
  });
  // A room that only two people are left in is still a room.
  const pair = await mine.createRoom({ name: "Pair", members: [BOB] });
  expect((await mine.describeRoom(pair.url, { name: "Two of us" })).name).toBe("Two of us");
  expect(() => describeRoom(new Store(), room.url, ME, { name: "x" })).toThrow(ChatModelError);
  const { namedNode, literal, quad } = DataFactory;
  const chat = namedNode(`${ROOT}public/chat/index.ttl#this`);
  const solidOs = new Store([
    quad(
      chat,
      namedNode("http://www.w3.org/1999/02/22-rdf-syntax-ns#type"),
      namedNode("http://www.w3.org/ns/pim/meeting#LongChat"),
    ),
    quad(chat, namedNode("http://purl.org/dc/elements/1.1/title"), literal("Old")),
    quad(chat, namedNode("http://purl.org/dc/elements/1.1/author"), namedNode(ME)),
  ]);
  expect(() => describeRoom(solidOs, `${ROOT}public/chat/`, ME, { name: "x" })).toThrow(
    expect.objectContaining({ code: "read-only" }),
  );
});

it("reads what a room in another pod says of itself as plain words, and never changes it", async () => {
  const room = await club();
  const bobPod = "https://bob.example/";
  await mine.describeRoom(room.url, { description: "Bring\n\u202ecake" });
  const grants = new RoomGrants();
  const theirs = new ChatClient(pod.fetch, bobPod, BOB, pod.fetch, "Bob", false, grants);
  grants.open(room.url, { revoke: () => {} });
  const seen = await theirs.room(room.url);
  expect(seen.remote).toBe(true);
  expect(seen.description).toBe("Bring cake");
  expect(canDescribeRoom({ ...seen, creator: BOB }, BOB)).toBe(false);
  await expect(theirs.describeRoom(room.url, { name: "Bob's" })).rejects.toBeInstanceOf(Error);
  expect((await mine.room(room.url)).name).toBe("Club");
});

const session = (webId = ME) =>
  ({
    mode: "demo",
    fetch: pod.fetch,
    publicFetch: pod.fetch,
    storageUrl: ROOT,
    webId,
    displayName: "Alice",
    subscribe: pod.subscribe,
  }) as unknown as ChatSession;
const show = (room: Room, webId = ME) =>
  mount(h(ChatProvider, { session: session(webId), children: h(RoomAbout, { room }) } as never));
const named = (host: ParentNode, name: string) =>
  [...host.querySelectorAll<HTMLButtonElement>("button")].find(
    (node) => (node.getAttribute("aria-label") ?? node.textContent) === name,
  );
const type = (field: HTMLInputElement | HTMLTextAreaElement, value: string) =>
  act(() => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")?.set?.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });

it("lets the room's creator change its name and description in place", async () => {
  const room = await club();
  const { host } = await show(room);
  expect(host.textContent).toContain("Club");
  expect(host.textContent).toContain("Made by you on ");
  expect(host.textContent).toContain("3 members");
  await click(named(host, "Edit name and description") as Element);
  const [name, about] = host.querySelectorAll("input, textarea") as unknown as [
    HTMLInputElement,
    HTMLTextAreaElement,
  ];
  // Escape leaves the form, and focus goes back to what opened it.
  await key(name, "Escape");
  expect(host.querySelector("form")).toBeNull();
  expect(document.activeElement).toBe(named(host, "Edit name and description"));
  expect(name.isConnected || about.isConnected).toBe(false);

  await click(named(host, "Add a description") as Element);
  await type(host.querySelector("input") as HTMLInputElement, "Book club");
  await type(host.querySelector("textarea") as HTMLTextAreaElement, "First Tuesdays");
  const failing = vi
    .spyOn(ChatClient.prototype, "describeRoom")
    .mockRejectedValueOnce(new TypeError("Failed to fetch"));
  await click(named(host, "Save") as Element);
  await vi.waitFor(() =>
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("Couldn't reach"),
  );
  // What was typed is still there to send again.
  expect((host.querySelector("input") as HTMLInputElement).value).toBe("Book club");
  await click(named(host, "Save") as Element);
  await vi.waitFor(() => expect(host.querySelector("form")).toBeNull());
  expect(failing).toHaveBeenLastCalledWith(room.url, {
    name: "Book club",
    description: "First Tuesdays",
  });
  // Shown at once, before the room has been read again.
  expect(host.textContent).toContain("Book club");
  expect(host.textContent).toContain("First Tuesdays");
  expect((await mine.room(room.url)).description).toBe("First Tuesdays");
});

it("shows it to everyone else without a way to change it", async () => {
  const room = await club();
  await mine.describeRoom(room.url, { description: "First Tuesdays" });
  const { host } = await show(await mine.room(room.url), BOB);
  expect(host.textContent).toContain("First Tuesdays");
  expect(host.querySelector("button")).toBeNull();
  const own = { url: room.url, creator: ME, isDirect: false } as Room;
  expect(canDescribeRoom(own, ME)).toBe(true);
  expect(canDescribeRoom({ ...own, remote: true }, ME)).toBe(false);
  expect(canDescribeRoom({ ...own, solidOs: true }, ME)).toBe(false);
  expect(canDescribeRoom({ ...own, isDirect: true }, ME)).toBe(false);
});

// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
it("lets the creator save a SolidOS title and shared settings from details", async () => {
  const room = await mine.createRoom({ name: "Plum trees", members: [], solidOs: true });
  const { host } = await show(room);
  const details = host.querySelector("details") as HTMLDetailsElement;
  expect(details?.querySelector("summary")?.textContent).toBe("SolidOS settings");
  await click(details.querySelector("summary") as Element);
  const save = () => named(host, "Save shared settings") as HTMLButtonElement;
  await vi.waitFor(() => expect(save()).toBeDefined());
  expect(save().disabled).toBe(true);
  const title = host.querySelector<HTMLInputElement>('input[name="title"]') as HTMLInputElement;
  expect(title.value).toBe("Plum trees");
  await type(title, "Plum blossom");
  await type(host.querySelector('input[type="number"]') as HTMLInputElement, "8");
  const options = host.querySelectorAll('[role="combobox"]');
  expect(options).toHaveLength(6);
  await key(options[0] as HTMLElement, "ArrowDown");
  const yes = [...document.querySelectorAll('[role="option"]')].find(
    (item) => item.textContent === "On",
  );
  await key(yes as HTMLElement, "Enter");
  expect(options[0]?.textContent).toContain("On");
  await click(save());
  await vi.waitFor(async () =>
    expect(await mine.room(room.url)).toMatchObject({
      name: "Plum blossom",
      sharedSettings: { colorizeByAuthor: true, inlineImageHeightEms: 8 },
    }),
  );
  expect(host.querySelector('[role="alert"]')).toBeNull();
  await type(title, "Unsaved change");
  await click(named(host, "Cancel") as Element);
  expect(save().disabled).toBe(true);
});

it("shows shared SolidOS settings to visitors without offering to change them", async () => {
  const room = await mine.createRoom({ name: "Shared", members: [BOB], solidOs: true });
  await mine.setSolidOsDetails(room.url, { colorizeByAuthor: true, newestFirst: false });
  const current = await mine.room(room.url);
  for (const [shown, actor] of [
    [current, BOB],
    [{ ...current, remote: true }, ME],
  ] as const) {
    const { host, unmount } = await show(shown, actor);
    expect(host.textContent).toContain("Colours by author");
    expect(host.textContent).toContain("Newest first");
    expect(host.textContent).toContain("On");
    expect(host.textContent).toContain("Off");
    expect(host.querySelector("form")).toBeNull();
    await unmount();
  }
});

it("keeps the SolidOS options open on a failed save", async () => {
  const room = await mine.createRoom({ name: "Plum trees", members: [], solidOs: true });
  const { host } = await show(room);
  vi.spyOn(ChatClient.prototype, "setSolidOsDetails").mockRejectedValue(new Error("conflict"));
  await vi.waitFor(() => expect(named(host, "Save shared settings")).toBeDefined());
  const field = host.querySelector('input[type="number"]') as HTMLInputElement;
  await type(field, "3");
  await click(named(host, "Save shared settings") as Element);
  await vi.waitFor(() =>
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("save"),
  );
  expect(field.value).toBe("3");
});
