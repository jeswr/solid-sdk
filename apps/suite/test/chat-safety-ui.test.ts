// AUTHORED-BY Claude Opus 5.6
import { Store } from "n3";
import { beforeEach, expect, it, vi } from "vitest";
import { ChatClient, type Message, type Room } from "../src/apps/chat/lib/client";
import type { ChatSession } from "../src/apps/chat/state/chat-context";
import { ChatLocalState } from "../src/apps/chat/state/local-state";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { encodeRef } from "../src/lib/refs";
import { act, click, h, key, mount } from "./drive-ui-dom";

const mocks = vi.hoisted(() => ({
  session: undefined as unknown,
  replace: vi.fn(),
  push: vi.fn(),
  params: new URLSearchParams(),
}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/chat",
  useRouter: () => mocks,
  useSearchParams: () => mocks.params,
  useParams: () => ({}),
}));
vi.mock("@/lib/session/pod-session", () => ({
  PodSessionProvider: ({ children }: { children: React.ReactNode }) => children,
  usePodSessionState: () => ({ status: "ready", session: mocks.session }),
}));
const { ChatApp } = await import("../src/apps/chat/components/chat-app");
const { RoomRoute } = await import("../src/apps/chat/components/room");
const { reportRecipient } = await import("../src/apps/chat/components/safety");
const { useBlockedPeople } = await import("../src/apps/chat/state/blocked");
const { loadBlockedWebIds } = await import("../src/apps/chat/state/blocked-list");
const { addBlock, formerBlockedUrl, PrivateContainerError, saveChat } = {
  ...(await import("../src/apps/chat/lib/model")),
  ...(await import("../src/apps/chat/lib/model/io")),
  ...(await import("../src/lib/private-container")),
};
const { toast } = await import("@jeswr/suite-ui");

const ROOT = "https://alice.example/";
const ME = `${ROOT}profile#me`;
const BOB = `${ROOT}people/bob#me`;
const CAROL = `${ROOT}people/carol#me`;
let pod: ReturnType<typeof createDemoPod>;
let me: ChatClient;
let bob: ChatClient;
beforeEach(async () => {
  vi.restoreAllMocks();
  vi.stubGlobal("HTMLFormElement", window.HTMLFormElement);
  localStorage.clear();
  pod = createDemoPod({ root: ROOT });
  me = new ChatClient(pod.fetch, ROOT, ME, pod.fetch, "Alice", false, undefined, "demo");
  bob = new ChatClient(pod.fetch, ROOT, BOB, pod.fetch, "Bob", false);
  mocks.session = {
    mode: "demo",
    fetch: pod.fetch,
    publicFetch: pod.fetch,
    storageUrl: ROOT,
    webId: ME,
    displayName: "Alice",
    subscribe: pod.subscribe,
  } as unknown as ChatSession;
  await pod.fetch(`${ROOT}people/bob`, {
    method: "PUT",
    headers: { "content-type": "text/turtle" },
    body: `<${BOB}> <http://xmlns.com/foaf/0.1/name> "Bob Fennick".`,
  });
});
const open = (url: string) =>
  mount(h(ChatApp, { children: h(RoomRoute, { reference: encodeRef(url) }) }));
const button = (host: ParentNode, name: string | RegExp) => {
  const found = [...host.querySelectorAll<HTMLElement>("button, [role=menuitem]")].find((node) => {
    const text = (node.getAttribute("aria-label") ?? node.textContent ?? "").trim();
    return typeof name === "string" ? text === name : name.test(text);
  });
  if (!found) throw new Error(`No button ${name} in ${host.textContent}`);
  return found;
};
const article = (host: ParentNode, id: string) =>
  [...host.querySelectorAll<HTMLElement>("article")].find(
    (node) => node.dataset.messageId === id,
  ) as HTMLElement;
async function menu(host: ParentNode, id: string, item: string | RegExp) {
  await key(button(article(host, id), "Message actions"), "Enter");
  const chosen = await vi.waitFor(() =>
    button(document.querySelector('[role="menu"]') as Element, item),
  );
  await key(chosen, "Enter");
}
/** What the last notice said: its title and anything under it. */
const notice = () => {
  const { title, description, action } = toast.getHistory().at(-1) as unknown as {
    title: { props: { children: string } };
    description?: string;
    action?: { onClick(event: Event): void };
  };
  return { title: title.props.children, description, action };
};
/** The dialog in front: the list of blocked people opens over Chat's settings. */
const dialog = () =>
  ([...document.querySelectorAll<HTMLElement>('[role="dialog"], [role="alertdialog"]')].at(-1) ??
    null) as HTMLElement;
/** Opens Chat's settings, and from there the people who are blocked once they are known. */
const openBlocked = async (host: ParentNode, count = 1) => {
  await click(button(host, "Chat settings"));
  await click(await vi.waitFor(() => button(dialog(), `Blocked people (${count})`)));
};

it("hides a blocked person's messages, shows one on request, and unblocks from the list", async () => {
  const room = await me.createRoom({ name: "Club", members: [BOB] });
  await me.send(room.url, "Welcome");
  const rude = await bob.send(room.url, "Something rude");
  const { host } = await open(room.url);
  await vi.waitFor(() => expect(article(host, rude.id)?.textContent).toContain("Bob Fennick"));
  await vi.waitFor(() =>
    expect(host.querySelector(".chat-sidebar")?.textContent).toContain("rude"),
  );
  await menu(host, rude.id, "Block Bob Fennick");
  await vi.waitFor(() => expect(dialog().textContent).toContain("Block Bob Fennick?"));
  // What it does, and what it does not.
  expect(dialog().textContent).toContain("They aren't told");
  expect(dialog().textContent).toContain("can still read what you write");
  await click(button(dialog(), "Block"));
  await vi.waitFor(() =>
    expect(article(host, rude.id).textContent).toBe("Message from someone you blockedShow"),
  );
  expect(article(host, rude.id).getAttribute("aria-label")).toContain("someone you blocked");
  await vi.waitFor(() =>
    expect(host.querySelector(".chat-sidebar")?.textContent).not.toContain("rude"),
  );
  // Kept in the pod, so another device has it too.
  await vi.waitFor(async () =>
    expect((await me.blockedPeople()).people.map(({ webId }) => webId)).toEqual([BOB]),
  );
  await click(button(article(host, rude.id), "Show"));
  expect(article(host, rude.id).textContent).toContain("Something rude");
  expect(document.activeElement).toBe(article(host, rude.id));
  await click(button(article(host, rude.id), "Hide"));
  expect(article(host, rude.id).textContent).not.toContain("rude");
  expect(document.activeElement).toBe(article(host, rude.id));

  await openBlocked(host);
  expect(dialog().textContent).toContain("Bob Fennick");
  await click(button(dialog(), "Unblock Bob Fennick"));
  await vi.waitFor(() => expect(dialog().textContent).toContain("You haven't blocked anyone"));
  expect((await me.blockedPeople()).people).toEqual([]);
  await vi.waitFor(() => expect(host.textContent).toContain("Something rude"));
  // The button that opened the list went with the last person in it: focus stays in the settings.
  await click(button(dialog(), "Close"));
  await vi.waitFor(() => expect(dialog().contains(document.activeElement)).toBe(true));
  expect(document.activeElement?.textContent).toContain("You haven't blocked anyone");
});

it("still knows by name whom you blocked, without asking them, until you unblock them", async () => {
  const local = new ChatLocalState(ME);
  await me.saveBlocked(BOB, true);
  local.setBlockedName(BOB, "Bob Fennick");
  const asked = vi.spyOn(ChatClient.prototype, "profile");
  const { host } = await mount(h(ChatApp, { children: null }));
  await openBlocked(host);
  await click(button(dialog(), "Unblock Bob Fennick"));
  expect(asked).not.toHaveBeenCalledWith(BOB);
  await vi.waitFor(() => expect(local.blockedName(BOB)).toBeUndefined());
});

it("leaves a direct conversation with a blocked person out of the list, and says so inside it", async () => {
  const direct = await me.createDirect(BOB);
  await bob.send(direct.url, "Answer me");
  await me.saveBlocked(BOB, true);
  const { host } = await open(direct.url);
  await vi.waitFor(() => expect(host.textContent).toContain("Unblock them to write here"));
  expect(host.querySelector("nav .chat-room-link")).toBeNull();
  expect(host.querySelector("textarea")).toBeNull();
  await click(button(host.querySelector(".chat-join") as Element, /^Unblock/));
  await vi.waitFor(() => expect(host.querySelector("textarea")).not.toBeNull());
  await vi.waitFor(() => expect(host.querySelector("nav .chat-room-link")).not.toBeNull());
});

it("hides a blocked person's invitations, offers to block from one, and says the name is unproven", async () => {
  const room = "https://bob.example/chat/rooms/club/";
  const actor = "https://bob.example/profile/card#me";
  vi.spyOn(ChatClient.prototype, "invitations").mockResolvedValue({
    invitations: [{ room, actor, verified: false }],
    truncated: false,
  } as never);
  const own = await me.createRoom({ name: "Mine", members: [] });
  const { host } = await open(own.url);
  await vi.waitFor(() => expect(host.textContent).toContain("Room invitation"));
  await click(button(host, "Block bob.example"));
  expect(dialog().textContent).toContain("can't check who sent an invitation");
  await click(button(dialog(), "Block"));
  await vi.waitFor(() => expect(host.textContent).not.toContain("Room invitation"));
});

it("knows a blocked person however an invitation or a message spells their address", async () => {
  const person = "https://bob.example/%7Ebob/card#me";
  const room = "https://bob.example/chat/rooms/club/";
  const list = vi.spyOn(ChatClient.prototype, "invitations");
  const own = await me.createRoom({ name: "Mine", members: [] });
  await me.saveBlocked(person, true);
  for (const actor of [
    "https://BOB.example/%7Ebob/card#me",
    "https://bob.example:443/%7Ebob/card#me",
    "https://bob.example/~bob/card#me",
  ]) {
    list.mockResolvedValue({
      invitations: [{ room, actor, verified: false }],
      truncated: false,
    } as never);
    const { host, unmount } = await open(own.url);
    await click(button(host, "Chat settings"));
    await vi.waitFor(() => button(dialog(), "Blocked people (1)"));
    expect(host.textContent).not.toContain("Room invitation");
    await unmount();
  }
});

it("puts the list back when a block could not be saved", async () => {
  const room = await me.createRoom({ name: "Club", members: [BOB] });
  const sent = await bob.send(room.url, "Hello there");
  const { host } = await open(room.url);
  await vi.waitFor(() => expect(article(host, sent.id)?.textContent).toContain("Bob Fennick"));
  vi.spyOn(ChatClient.prototype, "saveBlocked").mockRejectedValue(new TypeError("offline"));
  await key(button(article(host, sent.id), "Bob Fennick"), "Enter");
  await key(
    await vi.waitFor(() => button(document.querySelector('[role="menu"]') as Element, "Block")),
    "Enter",
  );
  await vi.waitFor(() => button(dialog(), "Block"));
  await click(button(dialog(), "Block"));
  await vi.waitFor(() => expect(article(host, sent.id).textContent).toContain("Hello there"));
  await click(button(host, "Chat settings"));
  expect(dialog().textContent).toContain("You haven't blocked anyone");
});

it("offers, in your own room, to remove the person, block them and copy the report", async () => {
  const room = await me.createRoom({ name: "Club", members: [BOB] });
  const rude = await bob.send(room.url, "Something rude");
  const send = vi.spyOn(ChatClient.prototype, "report");
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  vi.stubGlobal("location", new URL("https://suite.example/"));
  const { host } = await open(room.url);
  await vi.waitFor(() => expect(article(host, rude.id)?.textContent).toContain("Bob Fennick"));
  await menu(host, rude.id, "Report message");
  await vi.waitFor(() =>
    expect(dialog().textContent).toContain("You run this conversation, so there is nobody else"),
  );
  expect(dialog().textContent).toContain("Something rude");
  await click(button(dialog(), "Copy report"));
  const copied = writeText.mock.calls[0]?.[0] as string;
  for (const words of ["Something rude", rude.id, "https://suite.example/chat/r/", "?message="])
    expect(copied).toContain(words);
  await click(button(dialog(), "Remove from room"));
  // Asked first, as the members list does.
  const confirm = () => document.querySelector<HTMLElement>('[role="alertdialog"]') as HTMLElement;
  expect(confirm().textContent).toContain("Bob Fennick");
  expect((await me.room(room.url)).members).toContain(BOB);
  await click(button(confirm(), "Remove from room"));
  await vi.waitFor(() =>
    expect(dialog().textContent).toContain("Bob Fennick can no longer read or write here"),
  );
  expect((await me.room(room.url)).members).toEqual([ME]);
  await click(dialog().querySelector('input[type="checkbox"]') as HTMLElement);
  await click(button(dialog(), "Block and close"));
  await vi.waitFor(() => expect(dialog()).toBeNull());
  await vi.waitFor(() => expect(host.textContent).toContain("Message from someone you blocked"));
  expect(send).not.toHaveBeenCalled();
});

it("sends a report to whoever runs the conversation, with a reason, and says if it failed", async () => {
  // Carol runs the room and Bob wrote the message; Alice reads it.
  const carol = new ChatClient(pod.fetch, ROOT, CAROL, pod.fetch, "Carol", false);
  const room = await carol.createRoom({ name: "Rota", members: [BOB, ME] });
  const rude = await bob.send(room.url, "Something rude");
  const send = vi.spyOn(ChatClient.prototype, "report").mockResolvedValueOnce(false);
  // Nothing leaves a demo pod.
  (mocks.session as { mode: string }).mode = "solid";
  const { host } = await open(room.url);
  await vi.waitFor(() => expect(article(host, rude.id)?.textContent).toContain("Bob Fennick"));
  await menu(host, rude.id, "Report message");
  await vi.waitFor(() => expect(dialog().textContent).toContain("who runs this conversation"));
  expect(dialog().textContent).toContain("The makers of this app don't see it");
  const submit = () => click(button(dialog(), "Send report"));
  await submit();
  expect(dialog().querySelector('[role="alert"]')?.textContent).toBe("Choose a reason.");
  expect(send).not.toHaveBeenCalled();
  await click(dialog().querySelectorAll('input[type="radio"]')[0] as HTMLElement);
  await submit();
  await vi.waitFor(() =>
    expect(dialog().querySelector('[role="alert"]')?.textContent).toContain("Couldn't deliver"),
  );
  send.mockResolvedValueOnce(true);
  await submit();
  await vi.waitFor(() => expect(dialog().textContent).toContain("Report sent"));
  expect(send.mock.calls[1]).toMatchObject([
    CAROL,
    {
      roomName: "Rota",
      reason: "abuse",
      note: "",
      message: { id: rude.id, author: BOB, content: "Something rude" },
    },
  ]);
  await act(async () => button(dialog(), "Done").click());
  await vi.waitFor(() => expect(dialog()).toBeNull());
});

it("knows whom a report can go to", () => {
  const room = { url: `${ROOT}chat/rooms/a/`, creator: CAROL } as Room;
  const message = { id: "x", author: BOB } as Message;
  expect(reportRecipient(room, message, ME, true)).toEqual({ to: CAROL });
  expect(reportRecipient(room, message, ME, false)).toEqual({ why: "demo" });
  expect(reportRecipient(room, { ...message, author: CAROL }, ME, true)).toEqual({
    why: "creator",
  });
  expect(reportRecipient(room, message, CAROL, true)).toEqual({ why: "own" });
  // A room elsewhere that names the reader as its creator is not theirs to run.
  expect(reportRecipient({ ...room, remote: true }, message, CAROL, true)).toEqual({
    why: "unknown",
  });
  expect(reportRecipient({ ...room, creator: undefined }, message, ME, true)).toEqual({
    why: "unknown",
  });
  // It says who that is, and so chooses who would be sent the report: only its own keeper counts.
  const elsewhere: Room = { ...room, remote: true };
  expect(reportRecipient(elsewhere, message, ME, true)).toEqual({ why: "checking" });
  expect(reportRecipient(elsewhere, message, ME, true, false)).toEqual({ why: "unproven" });
  expect(reportRecipient(elsewhere, message, ME, true, true)).toEqual({ to: CAROL });
});

it("keeps a block on this device, and says so, when the pod can't keep the list private", async () => {
  // A server that gives no way to check who can open a folder.
  const unprovable: typeof globalThis.fetch = async (input, init) => {
    const response = await pod.fetch(input, init);
    const headers = new Headers(response.headers);
    headers.delete("x-solid-demo-access-control");
    const bare = response.status === 204 || response.status === 304;
    return new Response(bare ? null : response.body, { status: response.status, headers });
  };
  mocks.session = { ...(mocks.session as ChatSession), fetch: unprovable };
  const room = await me.createRoom({ name: "Club", members: [BOB] });
  const rude = await bob.send(room.url, "Something rude");
  const { host, unmount } = await open(room.url);
  await vi.waitFor(() => expect(article(host, rude.id)?.textContent).toContain("Bob Fennick"));
  await menu(host, rude.id, "Block Bob Fennick");
  await vi.waitFor(() => button(dialog(), "Block"));
  await click(button(dialog(), "Block"));
  await vi.waitFor(() => expect(host.textContent).toContain("Message from someone you blocked"));
  await vi.waitFor(() => expect(notice().title).toBe("Bob Fennick is blocked on this device"));
  expect(notice().description).toContain("couldn't confirm a private place for the list");
  expect((await me.blockedPeople()).people).toEqual([]);
  await openBlocked(host);
  expect(dialog().textContent).toContain("kept on this device only");
  expect(dialog().textContent).toContain("On this device only");
  expect(dialog().textContent).not.toContain("only you can open");
  await unmount();
  // After a reload it still holds, though the pod's list does not have it.
  const again = await open(room.url);
  await vi.waitFor(() =>
    expect(again.host.textContent).toContain("Message from someone you blocked"),
  );
  await openBlocked(again.host);
  await click(button(dialog(), "Unblock Bob Fennick"));
  await vi.waitFor(() => expect(dialog().textContent).toContain("You haven't blocked anyone"));
  expect(new ChatLocalState(ME).blockedHere(ROOT)).toEqual([]);
});

it("says where the list is until it has moved out of the settings folder", async () => {
  const former = formerBlockedUrl(ROOT);
  await saveChat(pod.fetch, ROOT, former, addBlock(former, new Store(), ME, BOB, new Date()), {
    ifNoneMatch: "*",
  });
  const { host } = await mount(h(ChatApp, { children: null }));
  await openBlocked(host);
  await vi.waitFor(() => expect(dialog().textContent).toContain("in your pod's settings folder"));
});

it("says when it can't tell whom you've blocked, and looks again when asked", async () => {
  await me.saveBlocked(BOB, true);
  const failing = vi
    .spyOn(ChatClient.prototype, "blockedPeople")
    .mockRejectedValue(new TypeError("Failed to fetch"));
  const { host } = await mount(h(ChatApp, { children: null }));
  await vi.waitFor(() => expect(host.textContent).toContain("Couldn't check whom you've blocked"));
  failing.mockRestore();
  await click(button(host, "Try again"));
  await click(button(host, "Chat settings"));
  await vi.waitFor(() => button(dialog(), "Blocked people (1)"));
  expect(host.textContent).not.toContain("Couldn't check");
});

it("takes back each of two quick blocks that both fail", async () => {
  let blocked: ReturnType<typeof useBlockedPeople> | undefined;
  const local = new ChatLocalState(ME);
  const Probe = () => {
    blocked = useBlockedPeople(me, local);
    return null;
  };
  const save = vi.spyOn(me, "saveBlocked").mockRejectedValue(new TypeError("Failed to fetch"));
  await mount(h(Probe));
  const ids = () => [...(blocked?.ids ?? [])];
  let both: Promise<PromiseSettledResult<unknown>[]> | undefined;
  await act(async () => {
    both = Promise.allSettled([blocked?.set(BOB, true), blocked?.set(CAROL, true)]);
  });
  await act(async () => {
    expect((await both)?.map(({ status }) => status)).toEqual(["rejected", "rejected"]);
  });
  expect(ids()).toEqual([]);
  expect(local.blocked(ROOT)).toEqual([]);
  // One of them failing leaves the other as it was.
  save.mockRestore();
  vi.spyOn(me, "saveBlocked").mockRejectedValueOnce(new TypeError("Failed to fetch"));
  await act(async () => {
    await Promise.allSettled([blocked?.set(BOB, true), blocked?.set(CAROL, true)]);
  });
  expect(ids()).toEqual([CAROL]);
});

it("keeps a block whose page closes before the pod has it", async () => {
  // The pod's list, read again on the next visit, used to undo it without a word.
  let blocked: ReturnType<typeof useBlockedPeople> | undefined;
  const Probe = ({ local }: { local: ChatLocalState }) => {
    blocked = useBlockedPeople(me, local);
    return null;
  };
  vi.spyOn(me, "saveBlocked").mockReturnValueOnce(new Promise(() => {}));
  const first = await mount(h(Probe, { local: new ChatLocalState(ME) }));
  await act(async () => void blocked?.set(BOB, true));
  // On its way, so not described as kept on this device only.
  expect([...(blocked?.ids ?? [])]).toEqual([BOB]);
  expect(blocked?.here.size).toBe(0);
  await first.unmount();
  const read = vi.spyOn(me, "blockedPeople");
  await mount(h(Probe, { local: new ChatLocalState(ME) }));
  await act(async () => void (await read.mock.results[0]?.value));
  expect([...(blocked?.ids ?? [])]).toEqual([BOB]);
  expect([...(blocked?.here ?? [])]).toEqual([BOB]);
});

it("adds to what another tab keeps on this device, and drops what the pod has after all", async () => {
  let blocked: ReturnType<typeof useBlockedPeople> | undefined;
  const local = new ChatLocalState(ME);
  const Probe = () => {
    blocked = useBlockedPeople(me, local);
    return null;
  };
  await mount(h(Probe));
  await act(async () => {});
  // Another tab blocked Bob, on this device only.
  new ChatLocalState(ME).setBlockedHere(ROOT, [BOB]);
  const save = vi
    .spyOn(me, "saveBlocked")
    .mockRejectedValueOnce(new PrivateContainerError("blocked people"));
  await act(async () => void (await blocked?.set(CAROL, true)));
  expect(local.blockedHere(ROOT)).toEqual([BOB, CAROL]);
  save.mockRestore();
  // The page closed before the pod's answer to Bob's block came.
  await me.saveBlocked(BOB, true);
  const read = vi.spyOn(me, "blockedPeople");
  await act(async () => {
    blocked?.reread.current();
    await read.mock.results[0]?.value;
  });
  expect(local.blockedHere(ROOT)).toEqual([CAROL]);
  expect([...(blocked?.ids ?? [])].sort()).toEqual([BOB, CAROL].sort());
});

it("keeps a block for this visit when neither the pod nor the browser can store it", async () => {
  // Reading the list again used to forget it, though Chat had said the person was blocked.
  let blocked: ReturnType<typeof useBlockedPeople> | undefined;
  const local = new ChatLocalState(ME);
  const Probe = () => {
    blocked = useBlockedPeople(me, local);
    return null;
  };
  await mount(h(Probe));
  await act(async () => {});
  const full = vi.spyOn(Object.getPrototypeOf(localStorage), "setItem").mockImplementation(() => {
    throw new DOMException("full", "QuotaExceededError");
  });
  vi.spyOn(me, "saveBlocked").mockRejectedValueOnce(new PrivateContainerError("blocked people"));
  await act(async () => void (await blocked?.set(BOB, true)));
  const read = vi.spyOn(me, "blockedPeople");
  await act(async () => {
    blocked?.reread.current();
    await read.mock.results[0]?.value;
  });
  expect([...(blocked?.ids ?? [])]).toEqual([BOB]);
  expect([...(blocked?.here ?? [])]).toEqual([BOB]);
  // Once there is room, the browser keeps it.
  full.mockRestore();
  local.setBlockedHere(ROOT, local.blockedHere(ROOT));
  expect(new ChatLocalState(ME).blockedHere(ROOT)).toEqual([BOB]);
});

it("keeps somebody blocked who is unblocked and blocked again at once", async () => {
  let blocked: ReturnType<typeof useBlockedPeople> | undefined;
  const local = new ChatLocalState(ME);
  const Probe = () => {
    blocked = useBlockedPeople(me, local);
    return null;
  };
  await me.saveBlocked(BOB, true);
  await mount(h(Probe));
  const empty = { people: [], former: false };
  vi.spyOn(me, "saveBlocked")
    .mockResolvedValueOnce(empty as unknown as Awaited<ReturnType<ChatClient["saveBlocked"]>>)
    .mockReturnValueOnce(new Promise(() => {}));
  await act(async () => {
    const first = blocked?.set(BOB, false);
    void blocked?.set(BOB, true);
    await first;
  });
  // The page may close here, with the second change still on its way.
  expect(local.blockedHere(ROOT)).toEqual([BOB]);
});

it("moves people blocked on this device to the pod with the next block it can keep", async () => {
  let blocked: ReturnType<typeof useBlockedPeople> | undefined;
  const local = new ChatLocalState(ME);
  const Probe = () => {
    blocked = useBlockedPeople(me, local);
    return null;
  };
  await mount(h(Probe));
  vi.spyOn(me, "saveBlocked").mockRejectedValueOnce(new PrivateContainerError("blocked people"));
  await act(async () => expect(await blocked?.set(BOB, true)).toBe("device"));
  expect([...(blocked?.here ?? [])]).toEqual([BOB]);
  await act(async () => expect(await blocked?.set(CAROL, true)).toBe("pod"));
  expect(blocked?.here.size).toBe(0);
  expect((await me.blockedPeople()).people.map(({ webId }) => webId)).toEqual([BOB, CAROL]);
});

it("gives other apps the blocked list, from the pod and this device, and never fails", async () => {
  const session = { fetch: pod.fetch, storageUrl: ROOT, webId: ME };
  const ids = async (from: typeof session) => new Set([...(await loadBlockedWebIds(from))]);
  expect(await ids(session)).toEqual(new Set());
  await me.saveBlocked(BOB, true);
  new ChatLocalState(ME).setBlockedHere(ROOT, [CAROL]);
  expect(await ids(session)).toEqual(new Set([BOB, CAROL]));
  // Nothing readable: what this device last knew.
  const down = { ...session, fetch: async () => new Response(null, { status: 503 }) };
  expect(await ids(down)).toEqual(new Set([CAROL]));
  new ChatLocalState(ME).setBlocked(ROOT, [BOB]);
  expect(await ids(down)).toEqual(new Set([BOB, CAROL]));
  // Another account's list is its own.
  expect(await ids({ ...session, webId: CAROL })).toEqual(new Set());
});

it("forgets the kept name when someone is unblocked from beside a message", async () => {
  const room = await me.createRoom({ name: "Club", members: [BOB] });
  const sent = await bob.send(room.url, "Hello there");
  await me.saveBlocked(BOB, true);
  const local = new ChatLocalState(ME);
  local.setBlockedName(BOB, "Bob Fennick");
  const { host } = await open(room.url);
  await vi.waitFor(() => button(article(host, sent.id), "Show"));
  await click(button(article(host, sent.id), "Show"));
  await key(button(article(host, sent.id), "Bob Fennick"), "Enter");
  await key(
    await vi.waitFor(() => button(document.querySelector('[role="menu"]') as Element, "Unblock")),
    "Enter",
  );
  await vi.waitFor(() => expect(local.blockedName(BOB)).toBeUndefined());
});

it("opens a quiet room at its last conversation, though someone blocked spoke last", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: Date.now() - 30 * 86_400_000 });
  const room = await me.createRoom({ name: "Club", members: [BOB] });
  const rude = await bob.send(room.url, "Something rude");
  vi.useRealTimers();
  await me.saveBlocked(BOB, true);
  const { host } = await open(room.url);
  await vi.waitFor(() =>
    expect(article(host, rude.id)?.textContent).toContain("Message from someone you blocked"),
  );
});

it("unblocks somebody from beside their message, however the list spells their address", async () => {
  const room = await me.createRoom({ name: "Club", members: [BOB] });
  const sent = await bob.send(room.url, "Hello there");
  await me.saveBlocked("https://alice.example:443/people/bob#me", true);
  const { host } = await open(room.url);
  await vi.waitFor(() => button(article(host, sent.id), "Show"));
  await click(button(article(host, sent.id), "Show"));
  await key(button(article(host, sent.id), "Bob Fennick"), "Enter");
  await key(
    await vi.waitFor(() => button(document.querySelector('[role="menu"]') as Element, "Unblock")),
    "Enter",
  );
  await vi.waitFor(async () => expect((await me.blockedPeople()).people).toEqual([]));
});
