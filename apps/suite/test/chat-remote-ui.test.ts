// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ChatClient, type Room } from "../src/apps/chat/lib/client";
import type { ChatSession } from "../src/apps/chat/state/chat-context";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { encodeRef } from "../src/lib/refs";
import { act, click, h, mount } from "./drive-ui-dom";

const routing = vi.hoisted(() => ({
  pathname: "/chat",
  params: new URLSearchParams(),
  replace: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: routing.replace }),
  usePathname: () => routing.pathname,
  useSearchParams: () => routing.params,
  useParams: () => ({}),
  notFound: () => {
    throw new Error("Not found");
  },
}));
const { ChatProvider, LIST_POLL_MS, ROOM_POLL_MS, useChat } = await import(
  "../src/apps/chat/state/chat-context"
);
const { QUICK_LOOK_MS } = await import("../src/apps/chat/state/live");
const { RemoteRooms, REMOTE_REFRESH_MS, roomGrantsFor } = await import(
  "../src/apps/chat/state/remote-rooms"
);
const { ChatLocalState } = await import("../src/apps/chat/state/local-state");
const { ConversationsNav } = await import("../src/apps/chat/components/conversation-list");
const { RoomRoute } = await import("../src/apps/chat/components/room");
const { toast } = await import("@jeswr/suite-ui");

const ALICE = "https://alice.example/";
const BOB = "https://bob.example/";
const ALICE_ID = `${ALICE}profile/card#me`;
const BOB_ID = `${BOB}profile/card#me`;

let hosts: Record<string, typeof globalThis.fetch>;
let log: string[];
let alice: ChatClient;
let room: Room;
let revoke: ReturnType<typeof vi.fn<() => void>>;
let grantResource: ReturnType<typeof vi.fn<(url: string) => Promise<{ revoke(): void }>>>;
let account = 0;
const fetch: typeof globalThis.fetch = async (input, init) => {
  const url = String(input instanceof Request ? input.url : input);
  log.push(url);
  const host = hosts[new URL(url).origin];
  if (!host) throw new TypeError("Failed to fetch");
  return host(input, init);
};
/** Bob, signed in on a server; each test is a sign-in of its own, so no consent carries over. */
const session = (over: Partial<ChatSession> = {}): ChatSession =>
  ({
    mode: "solid",
    accountId: `bob-${account}`,
    webId: BOB_ID,
    storageUrl: BOB,
    displayName: "Bob",
    fetch,
    publicFetch: fetch,
    grantResource,
    subscribe: () => () => {},
    ...over,
  }) as ChatSession;
const asked = () => log.filter((url) => url.startsWith(ALICE));
const button = (host: ParentNode, name: string) => {
  const found = [...host.querySelectorAll("button")].find(
    (node) => (node.getAttribute("aria-label") ?? node.textContent)?.trim() === name,
  );
  if (!found) throw new Error(`No button "${name}" in ${host.textContent}`);
  return found;
};
const view = (over: Partial<ChatSession> = {}, url = room.url, ...more: unknown[]) =>
  mount(
    h(ChatProvider, {
      session: session(over),
      children: h(
        "div",
        null,
        h("main", { id: "main-content", tabIndex: -1 }),
        h(ConversationsNav),
        h("section", null, h(RoomRoute, { reference: encodeRef(url) })),
        ...(more as []),
      ),
    }),
  );
afterEach(() => void Reflect.deleteProperty(document, "visibilityState"));
beforeEach(async () => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  localStorage.clear();
  account++;
  log = [];
  routing.replace.mockReset();
  revoke = vi.fn();
  grantResource = vi.fn(async () => ({ revoke }));
  hosts = {
    "https://alice.example": createDemoPod({ root: ALICE }).fetch,
    "https://bob.example": createDemoPod({ root: BOB }).fetch,
  };
  alice = new ChatClient(fetch, ALICE, ALICE_ID, fetch, "Alice", false);
  room = await alice.createRoom({ name: "Allotment", members: [BOB_ID] });
  await alice.send(room.url, "The key is under the pot");
  log.length = 0;
});

it("asks for one exact room, then opens, joins and writes in it, and leaves it alone afterwards", async () => {
  const { host } = await view();
  await vi.waitFor(() => expect(host.textContent).toContain("Open a conversation in another pod?"));
  const consent = host.querySelector("section section, .chat-consent") as HTMLElement;
  expect(consent.textContent).toContain("alice.example");
  expect(host.textContent).toContain("Only open it if you trust the person who sent you this link");
  expect(host.querySelector(".open-with-account li")?.textContent).toBe(
    "alice.example/chat/rooms/allotment/",
  );
  expect(asked()).toEqual([]);
  await click(button(host, "Open with your account"));
  expect(grantResource.mock.calls).toEqual([[room.url]]);
  await vi.waitFor(() => expect(host.textContent).toContain("The key is under the pot"));
  expect(document.activeElement?.id).toBe("main-content");
  expect(host.querySelector(".chat-room-header")?.textContent).toContain("Kept at alice.example");
  // Not the reader's to run, though the pod it is in could say so.
  expect(host.querySelector('[aria-label="Add people"]')).toBeNull();
  await click(button(host, "Join room"));
  await vi.waitFor(() => expect(host.querySelector("textarea")).not.toBeNull());
  await vi.waitFor(() =>
    expect(host.querySelector("nav .chat-room-link")?.textContent).toContain("Allotment"),
  );
  await vi.waitFor(() =>
    expect(host.querySelector("nav .chat-room-preview")?.textContent).toContain("under the pot"),
  );
  expect(new ChatLocalState(BOB_ID).knownRoom(room.url)).toEqual({ name: "Allotment" });
  expect(asked().every((url) => url.startsWith(room.url) || url.includes("/profile/"))).toBe(true);
});

it("saves a file from another pod under the room's permission, and never opens it", async () => {
  const file = await alice.attach(
    room.url,
    Object.assign(new Blob(["<script>"], { type: "text/html" }), { name: "page.html" }),
  );
  await alice.send(room.url, file);
  const { host } = await view();
  await vi.waitFor(() => button(host, "Open with your account"));
  await click(button(host, "Open with your account"));
  await vi.waitFor(() => button(host, "Download page.html"));
  expect(host.querySelector('a[href^="/drive/"]')).toBeNull();
  let saved: Blob | undefined;
  vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => {
    saved = blob as Blob;
    return "blob:saved";
  });
  const clicked = vi
    .spyOn(window.HTMLAnchorElement.prototype, "click")
    .mockImplementation(() => undefined);
  await click(button(host, "Download page.html"));
  await vi.waitFor(() => expect(clicked).toHaveBeenCalledOnce());
  expect((clicked.mock.instances[0] as unknown as HTMLAnchorElement).download).toBe("page.html");
  expect(saved?.type).toBe("application/octet-stream");
  expect(await saved?.text()).toBe("<script>");
  await alice.deleteAttachment(room.url, file);
  await click(button(host, "Download page.html"));
  await vi.waitFor(() => expect(host.textContent).toContain("No longer available"));
});

it("names a joined room that is closed without asking its pod, and opens it from the list", async () => {
  const bob = new ChatClient(fetch, BOB, BOB_ID, fetch, "Bob", false);
  await bob.join(room.url);
  new ChatLocalState(BOB_ID).setKnownRoom(room.url, { name: "Allotment" });
  log.length = 0;
  const { host } = await view();
  await vi.waitFor(() =>
    expect(host.querySelector(".chat-closed-rooms")?.textContent).toContain(
      "AllotmentKept at alice.example",
    ),
  );
  expect(host.textContent).toContain("You joined this conversation.");
  expect(host.querySelector("h1, .chat-consent h2")?.textContent).toBe("Allotment");
  expect(asked()).toEqual([]);
  // Refused: the reason shows, nothing opens.
  grantResource.mockRejectedValueOnce(new Error("no"));
  await click(button(host, "Open with your account"));
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("Couldn't open this");
  expect(asked()).toEqual([]);
  await click(button(host, "Remove from my list"));
  await vi.waitFor(() => expect(host.querySelector(".chat-closed-rooms")).toBeNull());
  expect(new ChatLocalState(BOB_ID).knownRoom(room.url)).toBeUndefined();
  expect(asked()).toEqual([]);
});

it("opens several rooms with one answer that lists every address, all or none", async () => {
  const other = await alice.createRoom({ name: "Rota", members: [BOB_ID] });
  const bob = new ChatClient(fetch, BOB, BOB_ID, fetch, "Bob", false);
  await bob.join(room.url);
  await bob.join(other.url);
  log.length = 0;
  const { host } = await view();
  await vi.waitFor(() => expect(() => button(host, "Open all 2")).not.toThrow());
  grantResource.mockResolvedValueOnce({ revoke }).mockRejectedValueOnce(new Error("no"));
  await click(button(host, "Open all 2"));
  const dialog = () => document.querySelector('[role="dialog"]') as HTMLElement;
  expect([...dialog().querySelectorAll("li")].map((row) => row.textContent)).toEqual([
    "alice.example/chat/rooms/allotment/",
    "alice.example/chat/rooms/rota/",
  ]);
  await click(button(dialog(), "Open with your account"));
  await vi.waitFor(() => expect(dialog().textContent).toContain("Couldn't open"));
  expect(revoke).toHaveBeenCalledOnce();
  expect(asked()).toEqual([]);
  await click(button(dialog(), "Open with your account"));
  await vi.waitFor(() =>
    expect([...host.querySelectorAll("nav .chat-room-label")].map((n) => n.textContent)).toEqual(
      expect.arrayContaining(["Allotment", "Rota"]),
    ),
  );
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(host.querySelector(".chat-closed-rooms")).toBeNull();
});

it("says what is wrong in the room and the list when its pod refuses or does not answer", async () => {
  const bob = new ChatClient(fetch, BOB, BOB_ID, fetch, "Bob", false);
  await bob.join(room.url);
  const real = hosts["https://alice.example"] as typeof globalThis.fetch;
  hosts["https://alice.example"] = async () => new Response(null, { status: 403 });
  const { host } = await view();
  await vi.waitFor(() => button(host, "Open with your account"));
  await click(button(host, "Open with your account"));
  await vi.waitFor(() =>
    expect(host.textContent).toContain("alice.example didn't let your account in"),
  );
  expect(host.querySelector(".chat-remote-failure")?.textContent).toContain(
    "You don't have access",
  );
  expect(host.textContent).not.toContain("The key is under the pot");
  expect(host.querySelector("nav")?.textContent).toContain("alice.example didn't let you in");
  hosts["https://alice.example"] = async () => {
    throw new TypeError("Failed to fetch");
  };
  await click(button(host, "Try again"));
  await vi.waitFor(() => expect(host.textContent).toContain("alice.example isn't answering"));
  hosts["https://alice.example"] = real;
  await click(button(host, "Try again"));
  await vi.waitFor(() => expect(host.textContent).toContain("The key is under the pot"));
});

it("shows a stranger no room contents or people even when the remote pod returns its index", async () => {
  const privateRoom = await alice.createRoom({ name: "Private space", members: [] });
  await alice.send(privateRoom.url, "Secret directions");
  log.length = 0;
  const { host } = await view({}, privateRoom.url);
  await vi.waitFor(() => button(host, "Open with your account"));
  await click(button(host, "Open with your account"));
  await vi.waitFor(() => expect(host.textContent).toContain("You don't have access"));
  expect(host.textContent).not.toContain("Private space");
  expect(host.textContent).not.toContain("Secret directions");
  expect(host.querySelectorAll(".chat-member, article, .chat-composer")).toHaveLength(0);
  expect(button(host, "Join room").disabled).toBe(true);
  expect(asked()).toContain(`${privateRoom.url}index.ttl`);
  expect(asked().some((url) => url.includes("/members/"))).toBe(false);
});

it("explains itself where another pod can't be opened at all", async () => {
  const demo = await view({ mode: "demo", grantResource: undefined } as never);
  await vi.waitFor(() => expect(demo.host.textContent).toContain("A demo pod can't open"));
  await demo.unmount();
  account++;
  const extension = await view({ mode: "extension", grantResource: undefined } as never);
  await vi.waitFor(() => expect(extension.host.textContent).toContain("with this sign-in"));
  await extension.unmount();
  const odd = await view({}, `${ALICE}documents/`);
  expect(odd.host.textContent).toContain("Chat can't open this address");
  expect(asked()).toEqual([]);
});

it("names who an invitation says it is from without asking them, and marks one that was blocked", async () => {
  const scan = vi.spyOn(ChatClient.prototype, "invitations");
  const invitation = { room: room.url, actor: ALICE_ID, verified: false };
  scan.mockResolvedValue({ invitations: [invitation], truncated: false } as never);
  const one = await view();
  await vi.waitFor(() =>
    expect(one.host.textContent).toContain("An invitation says it is from alice.example"),
  );
  await one.unmount();
  scan.mockResolvedValue({
    invitations: [{ room: room.url, senders: 3, verified: false }],
    truncated: false,
  } as never);
  const several = await view();
  await vi.waitFor(() =>
    expect(several.host.textContent).toContain("3 different people are named as inviting you"),
  );
  await several.unmount();
  scan.mockResolvedValue({
    invitations: [{ room: room.url, verified: false }],
    truncated: false,
  } as never);
  const nobody = await view();
  await vi.waitFor(() => expect(nobody.host.textContent).toContain("doesn't say who sent it"));
  expect(asked()).toEqual([]);
});

it("finds what others write while the room is on screen, on a server that does not say", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
  /** Let time pass, then everything it started finish: hashing is no timer. */
  const pass = (ms: number) =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
      for (let turn = 0; turn < 60; turn++) await new Promise((resolve) => setImmediate(resolve));
    });
  let visibility = "visible";
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    get: () => visibility,
  });
  const { host } = await view({ webId: ALICE_ID, storageUrl: ALICE });
  await pass(ROOM_POLL_MS);
  expect(host.textContent).toContain("The key is under the pot");
  await new ChatClient(fetch, ALICE, BOB_ID, fetch, "Bob", false).send(room.url, "Found it");
  // Within one quick look, not the ten seconds everyone in it is looked at.
  await pass(QUICK_LOOK_MS);
  await pass(100);
  expect(host.textContent).toContain("Found it");
  // Once the rest of Chat has caught up, nothing new means only the light look.
  await pass(ROOM_POLL_MS);
  log.length = 0;
  await pass(ROOM_POLL_MS);
  expect(log.length).toBeGreaterThan(0);
  expect(log.filter((url) => url.endsWith("rooms.ttl"))).toEqual([]);
  // A pod that fails is asked less often; a hidden page asks nothing.
  const looks = vi
    .spyOn(ChatClient.prototype, "news")
    .mockRejectedValue(new TypeError("Failed to fetch"));
  await pass(ROOM_POLL_MS * 3);
  expect(looks).toHaveBeenCalledTimes(2);
  visibility = "hidden";
  looks.mockClear();
  const messages = vi.spyOn(ChatClient.prototype, "messages");
  await pass(LIST_POLL_MS * 3);
  expect(looks).not.toHaveBeenCalled();
  expect(messages).not.toHaveBeenCalled();
});

it("reads each room in another pod on its own, less and less often while it fails", async () => {
  let now = 1_000_000;
  const client = new ChatClient(fetch, BOB, BOB_ID, fetch, "Bob", false);
  const local = new ChatLocalState(BOB_ID);
  const store = new RemoteRooms(client, local, () => now);
  const down = "https://down.example/chat/rooms/a/";
  client.grants.open(room.url, { revoke });
  client.grants.open(down, { revoke });
  const urls = [down, room.url, "https://closed.example/chat/rooms/b/"];
  const read = vi.spyOn(client, "room");
  store.refresh(urls);
  await vi.waitFor(() => expect(Object.keys(store.summaries())).toEqual([room.url]));
  const joined = urls.map((url) => ({ url, error: undefined }));
  expect(store.overlay(joined)).toMatchObject([
    { url: down, error: expect.anything() },
    { url: room.url, name: "Allotment" },
    { url: urls[2], error: { code: "closed" } },
  ]);
  const calls = (url: string) => read.mock.calls.filter(([at]) => at === url).length;
  store.refresh(urls);
  expect([calls(down), calls(room.url), calls(urls[2] as string)]).toEqual([1, 1, 0]);
  now += REMOTE_REFRESH_MS;
  store.refresh(urls);
  expect([calls(down), calls(room.url)]).toEqual([1, 2]);
  now += 30_000;
  store.refresh(urls);
  await vi.waitFor(() => expect(calls(down)).toBe(2));
  await vi.waitFor(() => {
    store.refresh([], false);
    expect(store.overlay(joined)[0]).toMatchObject({ error: undefined });
  });
  // A room no longer open is forgotten at once.
  client.grants.close(room.url);
  store.refresh(urls);
  expect(store.summaries()).toEqual({});
  expect(store.overlay(joined)[1]).toMatchObject({
    error: { code: "closed" },
    known: { name: "Allotment" },
  });
});

it("ends every permission when the account or its session changes", async () => {
  const first = roomGrantsFor("one");
  first.open(room.url, { revoke });
  expect(roomGrantsFor("one")).toBe(first);
  const second = roomGrantsFor("two");
  expect(second.isOpen(room.url)).toBe(false);
  await Promise.resolve();
  expect(revoke).toHaveBeenCalledOnce();
  expect(first.isOpen(room.url)).toBe(false);
});

it("never sends a waiting message to a room whose permission was taken back", async () => {
  let chat: ReturnType<typeof useChat> | undefined;
  const Probe = () => {
    chat = useChat();
    return null;
  };
  await new ChatClient(fetch, BOB, BOB_ID, fetch, "Bob", false).join(room.url);
  const { host } = await view({}, room.url, h(Probe, { key: "probe" }));
  await vi.waitFor(() => button(host, "Open with your account"));
  await click(button(host, "Open with your account"));
  await vi.waitFor(() => expect(host.querySelector("textarea")).not.toBeNull());
  // Down when it is written: it will be tried again by itself.
  const real = hosts["https://alice.example"] as typeof globalThis.fetch;
  hosts["https://alice.example"] = async () => new Response(null, { status: 503 });
  await act(async () => {
    chat?.send(room.url, "Later");
  });
  await vi.waitFor(() => expect(chat?.outbox[0]?.status).toBe("failed"));
  hosts["https://alice.example"] = real;
  await act(() => chat?.client.grants.close(room.url));
  log.length = 0;
  await act(async () => {
    window.dispatchEvent(new Event("online"));
    chat?.retrySend(chat.outbox[0]?.id as string);
  });
  await vi.waitFor(() => expect(chat?.outbox[0]?.status).toBe("failed"));
  expect(asked()).toEqual([]);
  expect(host.textContent).toContain("Open with your account");
  toast.dismiss();
});

/** Give Alice a profile that says where her storage is, as a pod does. */
async function declareStorage() {
  // Profiles are read without the account.
  vi.spyOn(globalThis, "fetch").mockImplementation(fetch);
  await (hosts["https://alice.example"] as typeof globalThis.fetch)(`${ALICE}profile/card`, {
    method: "PUT",
    headers: { "content-type": "text/turtle" },
    body: `<${ALICE_ID}> <http://xmlns.com/foaf/0.1/name> "Alice Wren"; <http://www.w3.org/ns/pim/space#storage> <${ALICE}>.`,
  });
}
const openRoom = async (host: ParentNode) => {
  await vi.waitFor(() => button(host, "Open with your account"));
  await click(button(host, "Open with your account"));
};
const row = (host: ParentNode) => host.querySelector("nav .chat-room-link")?.textContent;

it("shows a room that claims to be Alice's as an ordinary one, by where it is kept", async () => {
  await declareStorage();
  const mallory = "https://mallory.example/";
  const pod = createDemoPod({ root: mallory });
  hosts["https://mallory.example"] = pod.fetch;
  const made = await new ChatClient(
    fetch,
    mallory,
    `${mallory}card#me`,
    fetch,
    "Mallory",
    false,
  ).createRoom({ name: "tmp", members: [BOB_ID] });
  // Her server, so the member list and the name are hers to write.
  hosts["https://mallory.example"] = async (input, init) => {
    const response = await pod.fetch(input, init);
    if ((init?.method ?? "GET") !== "GET" || !response.ok) return response;
    const text = (await response.text())
      .replaceAll(`${mallory}card#me`, ALICE_ID)
      .replaceAll('"tmp"', '""');
    const headers = new Headers(response.headers);
    headers.delete("content-length");
    return new Response(text, { status: response.status, headers });
  };
  await new ChatClient(fetch, BOB, BOB_ID, fetch, "Bob", false).join(made.url);
  // What an earlier version kept on this device, on the room's word alone.
  const local = new ChatLocalState(BOB_ID);
  local.write("room", made.url, { name: "Alice Wren", partner: ALICE_ID });
  expect(local.knownRoom(made.url)).toBeUndefined();
  log.length = 0;
  const { host } = await view({}, made.url);
  await openRoom(host);
  await vi.waitFor(() =>
    expect(row(host)).toContain("Conversation at mallory.exampleKept at mallory.example"),
  );
  await vi.waitFor(() =>
    expect(host.querySelector(".chat-room-header")?.textContent).toContain(
      "Conversation at mallory.example",
    ),
  );
  expect(asked()).toEqual([]);
  expect(local.knownRoom(made.url)?.partner).toBeUndefined();
});

it("names Alice's own direct conversation after her, and says where it is kept", async () => {
  await declareStorage();
  const direct = await alice.createDirect(BOB_ID);
  await new ChatClient(fetch, BOB, BOB_ID, fetch, "Bob", false).join(direct.url);
  const { host } = await view({}, direct.url);
  await openRoom(host);
  await vi.waitFor(() => expect(row(host)).toContain("Alice Wren"));
  expect(row(host)).toContain("Kept at alice.example");
  await vi.waitFor(() =>
    expect(new ChatLocalState(BOB_ID).knownRoom(direct.url)).toEqual({
      name: "Alice Wren",
      partner: ALICE_ID,
    }),
  );
});

it("puts a closed conversation back, under its name, when its removal is undone", async () => {
  await new ChatClient(fetch, BOB, BOB_ID, fetch, "Bob", false).join(room.url);
  new ChatLocalState(BOB_ID).setKnownRoom(room.url, { name: "Allotment" });
  log.length = 0;
  const { host } = await view();
  await vi.waitFor(() => button(host, "Remove from my list"));
  await click(button(host, "Remove from my list"));
  await vi.waitFor(() => expect(host.querySelector(".chat-closed-rooms")).toBeNull());
  const notice = await vi.waitFor(() => {
    const last = toast.getHistory().at(-1) as unknown as {
      title: { props: { children: string } };
      action: { label: string; onClick(event: Event): void };
    };
    expect(last.title.props.children).toBe("Removed from your list");
    return last;
  });
  expect(notice.action.label).toBe("Undo");
  await act(async () => notice.action.onClick(new Event("click")));
  await vi.waitFor(() =>
    expect(host.querySelector(".chat-closed-rooms")?.textContent).toContain(
      "AllotmentKept at alice.example",
    ),
  );
  expect(asked()).toEqual([]);
  toast.dismiss();
});

it("keeps a message that never arrived over a reload, and sends it only when asked", async () => {
  let chat: ReturnType<typeof useChat> | undefined;
  const Probe = () => {
    chat = useChat();
    return null;
  };
  await new ChatClient(fetch, BOB, BOB_ID, fetch, "Bob", false).join(room.url);
  const first = await view({}, room.url, h(Probe, { key: "probe" }));
  await openRoom(first.host);
  await vi.waitFor(() => expect(first.host.querySelector("textarea")).not.toBeNull());
  // Still on its way when the tab goes.
  const real = hosts["https://alice.example"] as typeof globalThis.fetch;
  hosts["https://alice.example"] = () => new Promise(() => {});
  await act(async () => {
    chat?.send(room.url, "Words worth keeping");
  });
  expect(chat?.outbox[0]?.status).toBe("sending");
  await first.unmount();
  hosts["https://alice.example"] = real;
  // Consent ends with the page.
  account++;
  log.length = 0;
  const { host } = await view({}, room.url, h(Probe, { key: "probe" }));
  await vi.waitFor(() => expect(host.textContent).toContain("You wrote something here"));
  expect(host.querySelector(".chat-closed-rooms")?.textContent).toContain("Message not sent");
  await act(async () => {
    window.dispatchEvent(new Event("online"));
    chat?.retrySend(chat.outbox[0]?.id as string);
  });
  await vi.waitFor(() => expect(chat?.outbox[0]?.status).toBe("failed"));
  expect(asked()).toEqual([]);
  await openRoom(host);
  await vi.waitFor(() => expect(host.textContent).toContain("Not sent. It's kept on this device"));
  const texts = async () => (await alice.messages(room.url)).messages.map(({ content }) => content);
  expect(await texts()).not.toContain("Words worth keeping");
  await click(button(host, "Retry"));
  await vi.waitFor(async () => expect(await texts()).toContain("Words worth keeping"));
  await vi.waitFor(() =>
    expect(new ChatLocalState(BOB_ID).read("outbox", room.url)).toBeUndefined(),
  );
});

it("reads a room again once it may, when something changed too soon after the last read", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  const client = new ChatClient(fetch, BOB, BOB_ID, fetch, "Bob", false);
  const store = new RemoteRooms(client, new ChatLocalState(BOB_ID));
  client.grants.open(room.url, { revoke });
  const read = vi.spyOn(client, "room");
  const settle = async () => {
    for (let turn = 0; turn < 40; turn++) await new Promise((resolve) => setImmediate(resolve));
  };
  const stop = store.subscribe(() => {});
  store.refresh([room.url]);
  await settle();
  store.refresh([room.url]);
  store.refresh([room.url]);
  expect(read).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(REMOTE_REFRESH_MS + 20);
  await settle();
  expect(read).toHaveBeenCalledTimes(2);
  // Once, and never for a list nobody is looking at or a room that was closed.
  await vi.advanceTimersByTimeAsync(REMOTE_REFRESH_MS * 3);
  expect(read).toHaveBeenCalledTimes(2);
  store.refresh([room.url], true);
  store.refresh([room.url]);
  await settle();
  client.grants.close(room.url);
  await vi.advanceTimersByTimeAsync(REMOTE_REFRESH_MS * 3);
  expect(read).toHaveBeenCalledTimes(3);
  stop();
});

it("leaves an address Chat can't open out of Open all, so it can't fail the rest", async () => {
  const other = await alice.createRoom({ name: "Rota", members: [BOB_ID] });
  const bob = new ChatClient(fetch, BOB, BOB_ID, fetch, "Bob", false);
  for (const url of [room.url, other.url, `${ALICE}documents/`]) await bob.join(url);
  const { host } = await view();
  await vi.waitFor(() => button(host, "Open all 2"));
});

it("still shows what is new elsewhere when one's own rooms can't be summed up", async () => {
  const real = ChatClient.prototype.roomSummaries;
  vi.spyOn(ChatClient.prototype, "roomSummaries").mockImplementation(function (
    this: ChatClient,
    rooms,
    ...rest
  ) {
    return rooms.some(({ url }) => url === room.url)
      ? real.call(this, rooms, ...rest)
      : Promise.reject(new TypeError("Failed to fetch"));
  });
  const bob = new ChatClient(fetch, BOB, BOB_ID, fetch, "Bob", false);
  await bob.createRoom({ name: "Mine", members: [] });
  await bob.join(room.url);
  const { host } = await view();
  await openRoom(host);
  await vi.waitFor(() =>
    expect(host.querySelector("nav .chat-room-preview")?.textContent).toContain("under the pot"),
  );
});

// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
it("asks before opening a registered SolidOS folder outside the usual chat path", async () => {
  const orchard = `${ALICE}Orchard/`;
  const put = (url: string, body: string) =>
    fetch(url, { method: "PUT", headers: { "content-type": "text/turtle" }, body });
  await put(
    `${orchard}index.ttl`,
    '<#this> a <http://www.w3.org/ns/pim/meeting#LongChat>; <http://purl.org/dc/elements/1.1/title> "Pears".',
  );
  await alice.join(orchard);
  await alice.send(orchard, "A pear tree");
  await put(
    `${BOB}profile/card`,
    "<#me> <http://www.w3.org/ns/solid/terms#privateTypeIndex> <../settings/privateTypeIndex.ttl>.",
  );
  await put(
    `${BOB}settings/privateTypeIndex.ttl`,
    `@prefix solid: <http://www.w3.org/ns/solid/terms#>.
     <#reg> solid:instance <${orchard}index.ttl#this>; solid:forClass <http://www.w3.org/ns/pim/meeting#LongChat>.`,
  );
  log.length = 0;
  const { host } = await view({}, orchard);
  await vi.waitFor(() => expect(host.querySelector("nav")?.textContent).toContain("Orchard"));
  expect(host.textContent).not.toContain("A pear tree");
  expect(asked()).toEqual([]);
  await click(button(host, "Open with your account"));
  expect(grantResource.mock.calls).toEqual([[orchard]]);
  await vi.waitFor(() => expect(host.textContent).toContain("A pear tree"));
  await click(button(host, "Add to my chats"));
  await vi.waitFor(() => expect(host.querySelector("textarea")).not.toBeNull());
  expect(asked().every((url) => url.startsWith(orchard) || url.includes("/profile/"))).toBe(true);
});
