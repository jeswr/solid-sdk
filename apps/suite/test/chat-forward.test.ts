// AUTHORED-BY Claude Opus 5.6
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, click, h, key, mount } from "./drive-ui-dom";

vi.mock("@/lib/refs", async () => import("../src/lib/refs"));
vi.mock("next/navigation", () => ({
  usePathname: () => "/chat",
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

import { toast } from "@jeswr/suite-ui";
import {
  canForward,
  ForwardDialog,
  ForwardedMark,
  MAX_FORWARD_TARGETS,
} from "../src/apps/chat/components/forward";
import { ChatClient, type Message, type Room } from "../src/apps/chat/lib/client";
import { filesToCopy, withCopies } from "../src/apps/chat/lib/text";
import { ChatProvider, type ChatSession } from "../src/apps/chat/state/chat-context";
import { createDemoPod } from "../src/lib/demo-pod/pod";

const ROOT = "https://alice.example/";
const ME = `${ROOT}profile#me`;
const BOB = "https://bob.example/#me";
let pod: ReturnType<typeof createDemoPod>;
let session: ChatSession;
let client: ChatClient;
let garden: string;
let kitchen: string;
beforeEach(async () => {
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
  localStorage.clear();
  client = new ChatClient(pod.fetch, ROOT, ME);
  garden = (await client.createRoom({ name: "Garden", members: [BOB] })).url;
  kitchen = (await client.createRoom({ name: "Kitchen", members: [] })).url;
});
afterEach(() => vi.restoreAllMocks());

const message = (content: string): Message => ({
  id: `${garden}2026/11/01.ttl#a`,
  content,
  author: BOB,
  published: "2026-11-01T10:00:00.000Z",
  mediaType: "text/plain",
  updated: undefined,
  tombstone: false,
  deleted: false,
  edited: false,
  reactions: [],
});
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]') as HTMLElement;
const button = (name: string | RegExp) =>
  [...dialog().querySelectorAll<HTMLButtonElement>("button")].find((node) =>
    typeof name === "string" ? node.textContent === name : name.test(node.textContent ?? ""),
  ) as HTMLButtonElement;
const row = (name: string) =>
  [...dialog().querySelectorAll<HTMLElement>(".chat-forward-list label")].find((node) =>
    node.textContent?.endsWith(name),
  ) as HTMLElement;
const rows = () =>
  [...dialog().querySelectorAll(".chat-forward-list label > span:last-child")].map(
    (node) => node.textContent,
  );
const choose = async (name: string) => click(row(name).querySelector("button") as Element);
async function type(field: Element, value: string) {
  await act(() => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set?.call(
      field,
      value,
    );
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const submit = () =>
  act(() => {
    dialog()
      .querySelector("form")
      ?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
async function open(content: string, onClose = vi.fn()) {
  const view = await mount(
    h(ChatProvider, {
      session,
      children: h(ForwardDialog, {
        message: message(content),
        room: garden,
        back: () => undefined,
        onClose,
      }),
    }),
  );
  await vi.waitFor(() => expect(rows()).toHaveLength(2));
  return { ...view, onClose };
}
const said = async (room: string) =>
  (await client.messages(room)).messages.map(({ content, author, forwarded }) => ({
    content,
    author,
    forwarded,
  }));
const upload = (name: string, body = "bytes", type = "application/pdf") =>
  client.attach(garden, new File([body], name, { type }));

it("finds and replaces every file of the room, and leaves other addresses alone", () => {
  const room = "https://alice.example/chat/rooms/garden/";
  const file = `${room}members/abc/0a1b2c3d-Plan.pdf`;
  const text = `See ${file}, and (${file}).\n\`${file}\`\nhttps://example.org/a.pdf ${room}index.ttl`;
  expect(filesToCopy(text, room)).toEqual([file]);
  expect(withCopies(text, room, new Map([[file, "https://x.example/copy.pdf"]]))).toBe(
    `See https://x.example/copy.pdf, and (https://x.example/copy.pdf).\n\`https://x.example/copy.pdf\`\nhttps://example.org/a.pdf ${room}index.ttl`,
  );
  // The marks of bold text and italics are not part of the address.
  expect(filesToCopy(`**${file}** and _${file}_`, room)).toEqual([file]);
  expect(withCopies(`**${file}**`, room, new Map([[file, "https://x.example/c"]]))).toBe(
    "**https://x.example/c**",
  );
  expect(() => withCopies(text, room, new Map())).toThrow("has not been copied");
  expect(filesToCopy("https://user:pass@alice.example/ no files", room)).toEqual([]);
});

it("sends the message on as one's own, marked, with a comment before it", async () => {
  const success = vi.spyOn(toast, "success");
  const { onClose } = await open("The *seeds* are in");
  expect(dialog().querySelector(".chat-forward-preview")?.textContent).toBe("The seeds are in");
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Search conversations");
  expect(button("Forward").disabled).toBe(true);
  await submit();
  await choose("Kitchen");
  await type(dialog().querySelector('input[id$="-comment"]') as Element, " For you ");
  await submit();
  await vi.waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  await vi.waitFor(async () =>
    expect(await said(kitchen)).toEqual([
      { content: "For you", author: ME, forwarded: undefined },
      { content: "The *seeds* are in", author: ME, forwarded: true },
    ]),
  );
  expect(await said(garden)).toEqual([]);
  expect(success).toHaveBeenCalledWith("Forwarded to Kitchen", expect.anything());
  const options = success.mock.calls[0]?.[1] as unknown as { action: { onClick: () => void } };
  options.action.onClick();
  expect(window.location.pathname).toMatch(/^\/chat\/r\//);
  // Nothing on the pod says who wrote it, or in which conversation.
  const folder = await client.messages(kitchen);
  const day = folder.messages[0]?.id.split("#")[0] as string;
  const stored = await (await pod.fetch(day)).text();
  expect(stored).not.toContain("bob.example");
  expect(stored).not.toContain(garden);
});

it("gives each conversation its own copy of the files", async () => {
  const file = await upload("Plan of beds.pdf");
  const { onClose } = await open(`Look\n${file}`);
  await choose("Kitchen");
  await choose("Garden");
  await click(button("Cancel"));
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(button("Forward to 2")).toBeDefined();
  await submit();
  await vi.waitFor(() => expect(onClose).toHaveBeenCalledTimes(2));
  // The copies go through the queue one after another, which takes a busy machine over a second.
  const copies = await vi.waitFor(async () => {
    const found = [...(await said(kitchen)), ...(await said(garden))];
    expect(found).toHaveLength(2);
    return found.map(({ content }) => content.split("\n")[1] as string);
  }, 10_000);
  expect(copies[0]?.startsWith(kitchen)).toBe(true);
  expect(copies[1]?.startsWith(garden)).toBe(true);
  expect(new Set([file, ...copies]).size).toBe(3);
  for (const copy of copies) {
    const response = await pod.fetch(copy);
    expect(response.headers.get("content-type")).toContain("application/pdf");
    expect(await response.text()).toBe("bytes");
    expect(decodeURIComponent(copy)).toMatch(/-Plan of beds\.pdf$/);
  }
});

it("keeps what it could not forward chosen, and leaves no stray copies behind", async () => {
  const one = await upload("a.pdf");
  const two = await upload("b.pdf");
  const { onClose } = await open(`${one}\n${two}`);
  await choose("Garden");
  await choose("Kitchen");
  const attach = vi.spyOn(ChatClient.prototype, "attach");
  const remove = vi.spyOn(ChatClient.prototype, "deleteAttachment");
  let kitchenFiles = 0;
  attach.mockImplementation(async (room, file) => {
    if (room === kitchen && ++kitchenFiles === 2) throw new Error("full");
    return `${room}members/abc/0a1b2c3d-${file.name}`;
  });
  await submit();
  await vi.waitFor(() =>
    expect(dialog().querySelector('[role="alert"]')?.textContent).toBe(
      "Couldn't forward to Kitchen. Try again.",
    ),
  );
  expect(onClose).not.toHaveBeenCalled();
  expect(remove).toHaveBeenCalledExactlyOnceWith(kitchen, expect.stringContaining("a.pdf"));
  expect(row("Kitchen").querySelector("button")?.getAttribute("aria-checked")).toBe("true");
  expect(row("Garden").querySelector("button")?.getAttribute("aria-checked")).toBe("false");
  await vi.waitFor(async () => expect(await said(garden)).toHaveLength(1));
  expect(await said(kitchen)).toEqual([]);
});

it.each([
  ["gone", 404, "a.pdf is no longer available, so this message can't be forwarded."],
  ["unreadable", 500, "Couldn't read a.pdf. Try again."],
  ["too large", 200, "a.pdf is too large to forward."],
  ["out of reach", 0, "Couldn't read the files. Try again."],
])("sends nothing when a file is %s, and says so", async (_, status, problem) => {
  const file = await upload("a.pdf");
  const reach = session.fetch;
  vi.spyOn(session, "fetch").mockImplementation(async (input, init) => {
    if (String(input) !== file) return reach(input, init);
    if (!status) throw new TypeError("Failed to fetch");
    const headers = { "content-length": String(26 * 1024 * 1024) };
    return new Response("x", { status, ...(status === 200 ? { headers } : {}) });
  });
  const { onClose } = await open(`Look ${file}`);
  await choose("Kitchen");
  await submit();
  await vi.waitFor(() =>
    expect(dialog().querySelector('[role="alert"]')?.textContent).toBe(problem),
  );
  expect(onClose).not.toHaveBeenCalled();
  expect(await said(kitchen)).toEqual([]);
});

it("searches conversations, keeps those chosen in sight, and Enter there sends nothing", async () => {
  const { onClose } = await open("Hello");
  const search = dialog().querySelector('input[type="search"]') as HTMLInputElement;
  await type(search, "kit");
  expect(rows()).toEqual(["Kitchen"]);
  await choose("Kitchen");
  await type(search, "gard");
  expect(rows().sort()).toEqual(["Garden", "Kitchen"]);
  const enter = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
  search.dispatchEvent(enter);
  expect(enter.defaultPrevented).toBe(true);
  await choose("Kitchen");
  await type(search, "nothing like it");
  expect(dialog().querySelector('.chat-hint[role="status"]')?.textContent).toBe(
    "No conversations found.",
  );
  await key(dialog(), "Escape");
  expect(onClose).toHaveBeenCalledTimes(1);
});

it("needs a connection only for files", async () => {
  const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  const file = await upload("a.pdf");
  const { unmount } = await open(`Look ${file}`);
  await choose("Kitchen");
  online.mockReturnValue(false);
  await act(() => window.dispatchEvent(new Event("offline")));
  expect(dialog().textContent).toContain("You're offline. Forwarding files needs a connection.");
  expect(button("Forward").disabled).toBe(true);
  await unmount();
  online.mockReturnValue(true);
  await open("Only words");
  online.mockReturnValue(false);
  await act(() => window.dispatchEvent(new Event("offline")));
  await choose("Kitchen");
  expect(button("Forward").disabled).toBe(false);
});

it("leaves out conversations nobody can write in, and with people one has blocked", async () => {
  const rooms = await client.joinedRooms();
  const base = rooms.find(({ url }) => url === kitchen) as Room;
  const direct = (webId: string) => ({ isDirect: true, members: [ME, webId] });
  await client.saveBlocked("https://eve.example/#me", true);
  vi.spyOn(ChatClient.prototype, "joinedRooms").mockResolvedValue([
    base,
    { ...base, url: `${ROOT}chat/rooms/bob/`, ...direct(BOB) },
    { ...base, url: `${ROOT}chat/rooms/eve/`, ...direct("https://eve.example/#me") },
    { ...base, url: `${ROOT}chat/rooms/old/`, name: "SolidOS", solidOs: true },
    { ...base, url: `${ROOT}chat/rooms/left/`, name: "Not in it", members: [BOB] },
    { url: "https://far.example/chat/rooms/x/", error: new Error("closed") },
  ] as never);
  await mount(
    h(ChatProvider, {
      session,
      children: h(ForwardDialog, {
        message: message("Hi"),
        room: garden,
        back: () => undefined,
        onClose: vi.fn(),
      }),
    }),
  );
  await vi.waitFor(() => expect(rows().sort()).toEqual(["Kitchen", "bob.example"]));
});

it("goes to so many conversations at once and no more", async () => {
  const [base] = (await client.joinedRooms()) as unknown as Record<string, unknown>[];
  vi.spyOn(ChatClient.prototype, "joinedRooms").mockResolvedValue(
    Array.from({ length: MAX_FORWARD_TARGETS + 1 }, (_, index) => ({
      ...base,
      url: `${ROOT}chat/rooms/r${index}/`,
      name: `Room ${index}.`,
    })) as never,
  );
  await mount(
    h(ChatProvider, {
      session,
      children: h(ForwardDialog, {
        message: message("Hi"),
        room: garden,
        back: () => undefined,
        onClose: vi.fn(),
      }),
    }),
  );
  await vi.waitFor(() => expect(rows()).toHaveLength(MAX_FORWARD_TARGETS + 1));
  for (let index = 0; index < MAX_FORWARD_TARGETS; index++) await choose(`Room ${index}.`);
  expect(row(`Room ${MAX_FORWARD_TARGETS}.`).querySelector("button")?.disabled).toBe(true);
  expect(dialog().textContent).toContain("You can forward to 20 conversations at a time.");
});

it("says when the conversations could not be loaded", async () => {
  const load = vi.spyOn(ChatClient.prototype, "joinedRooms").mockRejectedValue(new Error("no"));
  await mount(
    h(ChatProvider, {
      session,
      children: h(ForwardDialog, {
        message: message("Hi"),
        room: garden,
        back: () => undefined,
        onClose: vi.fn(),
      }),
    }),
  );
  await vi.waitFor(() => expect(dialog().textContent).toContain("Couldn't load"));
  load.mockRestore();
  await click(button("Try again"));
  await vi.waitFor(() => expect(rows()).toHaveLength(2));
});

it("marks a forwarded message, and offers forwarding only for one that arrived", async () => {
  const { host } = await mount(h(ForwardedMark));
  expect(host.textContent).toBe("Forwarded");
  expect(canForward({ deleted: false })).toBe(true);
  expect(canForward({ deleted: true })).toBe(false);
  expect(canForward({ deleted: false, status: "sending" })).toBe(false);
});
