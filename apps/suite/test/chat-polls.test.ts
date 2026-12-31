// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import { LongChatMessageDoc } from "@jeswr/solid-chat-interop";
import { DataFactory } from "n3";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ChatClient, type Room } from "../src/apps/chat/lib/client";
import {
  castVote,
  closeOwnPoll,
  dayUrl,
  loadChat,
  memberContainer,
  type PollInput,
  pollText,
  saveChat,
  sendMessage,
} from "../src/apps/chat/lib/model";
import type { ChatSession } from "../src/apps/chat/state/chat-context";
import { countLocalUnsentChat, discardUnsentChat } from "../src/apps/chat/state/discard-unsent";
import { ChatLocalState, pollDraftKey } from "../src/apps/chat/state/local-state";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { act, click, deferred, h, key, mount } from "./drive-ui-dom";

const mocks = vi.hoisted(() => ({
  session: undefined as ChatSession | undefined,
  replace: vi.fn(),
  push: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/chat",
  useRouter: () => mocks,
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock(
  "@/components/interim-shell/suite-frame",
  async () => import("../src/components/interim-shell/suite-frame"),
);
vi.mock("@/lib/refs", async () => import("../src/lib/refs"));
vi.mock("@/lib/session/pod-session", () => ({
  PodSessionProvider: ({ children }: { children: React.ReactNode }) => children,
  usePodSessionState: () => ({ status: "ready", session: mocks.session }),
}));

import { ChatApp } from "../src/apps/chat/components/chat-app";
import { PollCard } from "../src/apps/chat/components/poll";
import { RoomView } from "../src/apps/chat/components/room";

const ROOT = "https://alice.example/";
const ME = `${ROOT}profile#me`;
const BOB = `${ROOT}people/bob#me`;
const lunch: PollInput = { question: "Lunch?", answers: ["Pizza", "Soup"], multiple: false };
let pod: ReturnType<typeof createDemoPod>;
let me: ChatClient;
let bob: ChatClient;
let room: Room;
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date().setUTCHours(12, 0, 0, 0) });
  vi.stubGlobal("HTMLFormElement", window.HTMLFormElement);
  localStorage.clear();
  pod = createDemoPod({ root: ROOT });
  me = new ChatClient(pod.fetch, ROOT, ME);
  bob = new ChatClient(pod.fetch, ROOT, BOB);
  room = await me.createRoom({ name: "Garden", members: [BOB] });
  await me.room(room.url);
  await bob.room(room.url);
  mocks.session = {
    mode: "demo",
    fetch: pod.fetch,
    storageUrl: ROOT,
    webId: ME,
    displayName: "Alice",
    reset: async () => {},
    subscribe: pod.subscribe,
  };
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});
const ask = async (poll = lunch, by = me) => {
  await by.send(room.url, pollText(poll), { poll, at: new Date(Date.now() - 60_000) });
  return read(me);
};
const read = async (client: ChatClient) => {
  const [message] = (await client.messages(room.url)).messages;
  if (!message?.poll) throw new Error("No poll");
  return { ...message, poll: message.poll };
};

it("shares votes between members, each kept in the voter's own folder", async () => {
  const { id, poll } = await ask();
  const [pizza, soup] = poll.answers.map((each) => each.id) as [string, string];
  await bob.messages(room.url);
  await bob.vote(room.url, id, [pizza]);
  await me.vote(room.url, id, [soup]);
  expect((await read(me)).votes).toHaveLength(2);
  await bob.vote(room.url, id, [soup]);
  expect((await read(me)).votes).toContainEqual({ voter: BOB, answers: [soup] });
  await bob.vote(room.url, id, []);
  expect((await read(me)).votes).toEqual([{ voter: ME, answers: [soup] }]);
  await bob.vote(room.url, id, [pizza]);
  me.setBlocked(new Set([BOB]));
  expect((await read(me)).votes).toEqual([{ voter: ME, answers: [soup] }]);
  await expect(bob.closePoll(room.url, id)).rejects.toThrow();
  await me.closePoll(room.url, id);
  expect((await read(bob)).poll.closed).toBeDefined();
  await expect(bob.vote(room.url, id, [soup])).rejects.toMatchObject({ code: "closed" });
  await me.remove(room.url, id);
  const [gone] = (await bob.messages(room.url)).messages;
  expect(gone).toMatchObject({ deleted: true });
  expect(gone).not.toHaveProperty("poll");
});

const app = () => h(ChatApp, null, h(RoomView, { key: room.url, url: room.url }));
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 60)));
const refresh = async () => {
  await act(() => pod.fetch(`${ROOT}chat/poke.txt`, { method: "PUT", body: "x" }));
  await settle();
};
const button = (name: string | RegExp, host: ParentNode = document) =>
  [...host.querySelectorAll<HTMLButtonElement>("button,[role=menuitem]")].find((node) => {
    const said = node.getAttribute("aria-label") ?? node.textContent ?? "";
    return typeof name === "string" ? said === name : name.test(said);
  }) as HTMLButtonElement;
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]') as HTMLElement;
const input = (name: string) =>
  [...dialog().querySelectorAll("input")].find(
    (node) => (node.getAttribute("aria-label") ?? node.labels?.[0]?.textContent) === name,
  ) as HTMLInputElement;
const type = (name: string, value: string) =>
  act(() => {
    const node = input(name);
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set?.call(
      node,
      value,
    );
    node.dispatchEvent(new Event("input", { bubbles: true }));
  });
const submit = async () => {
  await act(() => {
    dialog()
      .querySelector("form")
      ?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  await settle();
};
const alert = () => dialog().querySelector('[role="alert"]')?.textContent;

async function writePoll() {
  await click(button("Create poll"));
  await type("Question", "Lunch?");
  await type("Answer 1", "Pizza");
  await type("Answer 2", "Soup");
}

const account = { webId: ME, storageUrl: ROOT };
const pollKey = () => pollDraftKey(room.url);
const draftLock = () => `solid-suite:chat:v1:draft:${JSON.stringify([ME, pollKey()])}`;
const storedPoll = () => new ChatLocalState(ME).draft(pollKey());

it("never posts a poll discarded in another tab while Create waits for the draft", async () => {
  await mount(app());
  await settle();
  await writePoll();
  const gate = deferred<void>();
  const held = navigator.locks.request(draftLock(), () => gate.promise);
  const send = vi.spyOn(ChatClient.prototype, "send");
  try {
    await submit();
    expect(button("Creating…", dialog())).toBeDefined();
    expect(send).not.toHaveBeenCalled();
    // The editor missed the sign-out and the same account is active again on return.
    await act(() => discardUnsentChat(account));
    expect(storedPoll()).toBe("");
  } finally {
    await act(async () => {
      gate.resolve();
      await held;
      await navigator.locks.request(draftLock(), () => {});
    });
  }
  await settle();
  expect(send).not.toHaveBeenCalled();
  expect((await me.messages(room.url)).messages).toEqual([]);
  expect(storedPoll()).toBe("");
  expect(button("Create", dialog()).disabled).toBe(false);
  expect(input("Question").value).toBe("");
});

it.each([
  "pageshow",
  "pageshow after the storage event",
  "storage",
  "edit",
  "submit",
])("replaces a cached poll discarded while the tab was away before %s", async (event) => {
  await mount(app());
  await settle();
  await writePoll();
  const send = vi.spyOn(ChatClient.prototype, "send");
  const replacement = JSON.stringify({
    question: "Dinner?",
    rows: [
      { key: 0, text: "Pasta" },
      { key: 1, text: "Rice" },
    ],
    multiple: true,
  });
  // The document can miss all storage events, or just the new draft itself.
  await act(() =>
    window.dispatchEvent(new window.PageTransitionEvent("pagehide", { persisted: true })),
  );
  await discardUnsentChat(account);
  const announceDiscard = async () => {
    const key = Object.keys(localStorage).find((name) =>
      name.startsWith("solid-suite:chat:v1:discard:"),
    );
    if (!key) throw new Error("Missing discard version");
    expect(key).not.toContain(ME);
    await act(() => window.dispatchEvent(new window.StorageEvent("storage", { key })));
  };
  if (event === "pageshow after the storage event") {
    await announceDiscard();
    expect(input("Question").value).toBe("");
  }
  await new ChatLocalState(ME).savePollDraft(pollKey(), replacement);
  if (event === "storage") await announceDiscard();
  if (event.startsWith("pageshow"))
    await act(() =>
      window.dispatchEvent(new window.PageTransitionEvent("pageshow", { persisted: true })),
    );
  if (event === "edit") await type("Answer 2", "Soup!");
  if (event === "submit") await submit();
  expect(send).not.toHaveBeenCalled();
  expect(input("Question").value).toBe("Dinner?");
  expect(input("Answer 1").value).toBe("Pasta");
  expect(input("Answer 2").value).toBe("Rice");
  expect(storedPoll()).toBe(replacement);
  await type("Answer 2", "Bread");
  expect(JSON.parse(storedPoll())).toMatchObject({
    question: "Dinner?",
    rows: [{ text: "Pasta" }, { text: "Bread" }],
  });
});

it("cancels a waiting edit even if this tab cannot replace an earlier discard version", async () => {
  await discardUnsentChat(account);
  const editor = new ChatLocalState(ME);
  const previous = editor.draftEntry(pollKey()).version;
  expect(previous).toBeTruthy();
  const gate = deferred<void>();
  const held = navigator.locks.request(draftLock(), () => gate.promise);
  const save = editor.savePollDraft(pollKey(), "Private changes");
  const blocked = vi.spyOn(window.Storage.prototype, "setItem").mockImplementation(() => {
    throw new DOMException("Writes disabled", "SecurityError");
  });
  try {
    await discardUnsentChat(account);
  } finally {
    blocked.mockRestore();
    gate.resolve();
    await held;
  }
  expect(await save).toBeFalsy();
  expect(storedPoll()).toBe("");
  expect(Object.values(localStorage).join("")).not.toContain("Private changes");
  const next = new ChatLocalState(ME);
  const version = next.draftEntry(pollKey()).version;
  expect(version).not.toBe(previous);
  await next.savePollDraft(pollKey(), "New draft");
  expect(Object.values(localStorage)).toContain(version);
  expect(storedPoll()).toBe("New draft");
});

it("can still discard a private poll when there is no room left for a discard version", async () => {
  const editor = new ChatLocalState(ME);
  await editor.savePollDraft(pollKey(), "Private poll");
  const gate = deferred<void>();
  const held = navigator.locks.request(draftLock(), () => gate.promise);
  const save = editor.savePollDraft(pollKey(), "Private changes");
  const used = Object.keys(localStorage).reduce(
    (sum, key) => sum + key.length + (localStorage.getItem(key)?.length ?? 0),
    0,
  );
  const filler = "other-app";
  localStorage.setItem(filler, "a".repeat(5_000_000 - used - filler.length));
  try {
    await discardUnsentChat(account);
    expect(localStorage.getItem(draftLock())).toBeNull();
    expect(localStorage.getItem(filler)?.length).toBe(5_000_000 - used - filler.length);
  } finally {
    gate.resolve();
    await held;
    localStorage.removeItem(filler);
  }
  expect(await save).toBeFalsy();
  expect(storedPoll()).toBe("");
  expect(editor.draft(pollKey())).toBe("");
  expect(Object.values(localStorage).join("")).not.toContain("Private");
});

it("saves the retry ID when only the poll fits, then reuses it after a lost reply and reload", async () => {
  const view = await mount(app());
  await settle();
  await writePoll();
  const used = Object.keys(localStorage).reduce(
    (sum, key) => sum + key.length + (localStorage.getItem(key)?.length ?? 0),
    0,
  );
  // JSDOM's 5 million character limit leaves space for either the retry details or a
  // pending marker, but not both. The already saved draft must remain until replaced.
  const filler = "other-app";
  const available = draftLock().length + 48;
  localStorage.setItem(filler, "x".repeat(5_000_000 - used - filler.length - available));
  const send = ChatClient.prototype.send;
  const attempts = vi
    .spyOn(ChatClient.prototype, "send")
    .mockImplementationOnce(async (...args) => {
      await send.apply(me, args);
      throw new TypeError("Failed to fetch");
    });
  await submit();
  expect(alert()).toContain("Couldn't create the poll");
  const first = attempts.mock.calls[0]?.[2];
  expect(first?.id).toBeTruthy();
  expect(JSON.parse(storedPoll()).attempt).toEqual({ id: first?.id, at: first?.at?.toISOString() });
  localStorage.removeItem(filler);
  await view.unmount();
  await mount(app());
  await settle();
  await click(button("Create poll"));
  await submit();
  expect(dialog()).toBeNull();
  expect(attempts.mock.calls[1]?.[2]).toEqual(first);
  expect((await me.messages(room.url)).messages).toHaveLength(1);
});

it.each([
  "first save",
  "later edit",
])("keeps the words and warns if a poll will not fit, sending only after it can save (%s)", async (when) => {
  await mount(app());
  await settle();
  if (when === "later edit") {
    await writePoll();
    await type("Answer 2", "Rice");
  }
  const write = window.Storage.prototype.setItem;
  const denied = vi.spyOn(window.Storage.prototype, "setItem").mockImplementation(function (
    this: Storage,
    key,
    value,
  ) {
    if (key.startsWith("solid-suite:chat:v1:draft:"))
      throw new DOMException("Full", "QuotaExceededError");
    write.call(this, key, value);
  });
  const send = vi.spyOn(ChatClient.prototype, "send");
  if (when === "first save") await writePoll();
  else {
    await type("Answer 2", "Soup");
    expect(storedPoll()).toContain("Rice");
  }
  expect(alert()).toContain("Couldn't save");
  await submit();
  expect(send).not.toHaveBeenCalled();
  expect(alert()).toContain("Couldn't save");
  expect(input("Question").value).toBe("Lunch?");
  expect(input("Answer 2").value).toBe("Soup");
  expect(button("Create", dialog()).disabled).toBe(false);
  denied.mockRestore();
  await submit();
  expect(dialog()).toBeNull();
  expect(send).toHaveBeenCalledOnce();
  expect((await read(me)).poll.question).toBe("Lunch?");
  expect(storedPoll()).toBe("");
  expect(countLocalUnsentChat(ME)).toBe(0);
});

it("brings each whole answer into view when focus moves inside a shortened phone dialog", async () => {
  await mount(app());
  await settle();
  await click(button("Create poll"));
  const answer = input("Answer 2");
  answer.scrollIntoView = vi.fn();
  document.documentElement.setAttribute("data-phone-keyboard", "");
  try {
    await act(() => answer.focus());
    expect(answer.scrollIntoView).toHaveBeenCalledWith({ block: "nearest", inline: "nearest" });
    await type("Answer 2", "Table 2");
    const press = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    button(/Add answer$/).dispatchEvent(press);
    expect(press.defaultPrevented).toBe(true);
    const scroll = vi.fn();
    const inputs = window.HTMLInputElement.prototype;
    const before = Object.getOwnPropertyDescriptor(inputs, "scrollIntoView");
    Object.defineProperty(inputs, "scrollIntoView", { configurable: true, value: scroll });
    try {
      await click(button(/Add answer$/));
      await settle();
      expect(document.activeElement).toBe(input("Answer 3"));
      expect(scroll).toHaveBeenCalledWith({ block: "nearest", inline: "nearest" });
      expect(input("Answer 2").value).toBe("Table 2");
    } finally {
      if (before) Object.defineProperty(inputs, "scrollIntoView", before);
      else Reflect.deleteProperty(inputs, "scrollIntoView");
    }
  } finally {
    document.documentElement.removeAttribute("data-phone-keyboard");
  }
});

it("does not start a poll send after signing out while the draft is waiting", async () => {
  let active = true;
  mocks.session = { ...(mocks.session as ChatSession), active: () => active };
  await mount(app());
  await settle();
  await writePoll();
  const save = deferred<string>();
  vi.spyOn(ChatLocalState.prototype, "savePollDraft").mockReturnValueOnce(save.promise);
  const send = vi.spyOn(ChatClient.prototype, "send");
  await submit();
  active = false;
  await act(() => save.resolve("earlier"));
  await settle();
  expect(send).not.toHaveBeenCalled();
});

it.each([
  "vote",
  "close",
])("does not show a late poll %s error to another account", async (action) => {
  const { toast } = await import("@jeswr/suite-ui");
  const alerts = vi.spyOn(toast, "error");
  let active = true;
  mocks.session = { ...(mocks.session as ChatSession), active: () => active };
  const message = await ask();
  const refreshThread = vi.fn();
  const pending = deferred<void>();
  const request = vi
    .spyOn(ChatClient.prototype, action === "vote" ? "vote" : "closePoll")
    .mockReturnValueOnce(pending.promise);
  await mount(
    h(
      ChatApp,
      null,
      h(PollCard, {
        url: room.url,
        message,
        poll: message.poll,
        own: true,
        refreshThread,
      }),
    ),
  );
  await click(button(action === "vote" ? /^Pizza/ : "Close poll"));
  expect(request).toHaveBeenCalledOnce();
  active = false;
  await act(() => pending.reject({ status: 403 }));
  expect(alerts).not.toHaveBeenCalled();
  expect(refreshThread).not.toHaveBeenCalled();
});

it("stops a queued change of vote when the account switches", async () => {
  let active = true;
  mocks.session = { ...(mocks.session as ChatSession), active: () => active };
  await ask();
  await mount(app());
  await settle();
  const save = deferred<void>();
  const vote = vi.spyOn(ChatClient.prototype, "vote").mockReturnValueOnce(save.promise);
  await click(button(/^Pizza/));
  await click(button(/^Soup/));
  active = false;
  await act(() => save.resolve());
  expect(vote).toHaveBeenCalledOnce();
});

it("keeps a second tab's newer question when the first tab finishes sending", async () => {
  await mount(app());
  await settle();
  await writePoll();
  const sent = deferred<Awaited<ReturnType<ChatClient["send"]>>>();
  const send = vi.spyOn(ChatClient.prototype, "send").mockReturnValueOnce(sent.promise);
  await submit();
  expect(send).toHaveBeenCalledOnce();
  const key = `${room.url}#poll`;
  const other = new ChatLocalState(ME);
  const draft = JSON.parse(other.draft(key));
  expect(draft.attempt.id).toBe(send.mock.calls[0]?.[2]?.id);
  const newer = JSON.stringify({ ...draft, question: "Dinner?", attempt: undefined });
  other.setDraft(key, newer);
  await vi.waitFor(() => expect(new ChatLocalState(ME).draft(key)).toBe(newer));
  await act(async () => sent.resolve(await me.send(room.url, pollText(lunch), { poll: lunch })));
  await settle();
  expect(dialog()).toBeNull();
  expect(new ChatLocalState(ME).draft(key)).toBe(newer);
  await click(button("Create poll"));
  expect(input("Question").value).toBe("Dinner?");
});

it.each([
  "Create poll",
  "View votes",
])("returns focus to %s when its dialog closes", async (name) => {
  const { id, poll } = await ask();
  await me.vote(room.url, id, [poll.answers[0]?.id as string]);
  await mount(app());
  await settle();
  const opener = button(name);
  await act(() => opener.focus());
  expect(document.activeElement).toBe(opener);
  await click(opener);
  await settle();
  expect(dialog()).not.toBeNull();
  if (name === "Create poll") {
    const cancel = button("Cancel", dialog());
    await act(() => cancel.focus());
    await click(cancel);
  } else await key(dialog(), "Escape");
  await settle();
  expect(dialog()).toBeNull();
  expect(document.activeElement === opener).toBe(true);
});

it("only counts poll drafts with words when signing out, even with extra rows and several answers enabled", async () => {
  await mount(app());
  await settle();
  await click(button("Create poll"));
  await click(button(/Add answer$/));
  await click(dialog().querySelector('[role="switch"]') as Element);
  await type("Question", "Dinner?");
  await settle();
  expect(countLocalUnsentChat(ME)).toBe(1);
  await type("Question", "");
  await type("Answer 3", "Pizza");
  await settle();
  expect(countLocalUnsentChat(ME)).toBe(1);
  await type("Answer 3", "   ");
  await click(button("Cancel", dialog()));
  await settle();
  expect(countLocalUnsentChat(ME)).toBe(0);
  await click(button("Create poll"));
  expect(input("Answer 3").value).toBe("   ");
  expect(dialog().querySelector('[role="switch"]')?.getAttribute("aria-checked")).toBe("true");
  await type("Answer 3", "");
  await settle();
  expect(countLocalUnsentChat(ME)).toBe(0);
});

it("asks a question from the message field, and says what is missing first", async () => {
  await mount(app());
  await settle();
  await click(button("Create poll"));
  await submit();
  expect(alert()).toBe("Write a question.");
  expect(document.activeElement).toBe(input("Question"));
  expect(input("Question").getAttribute("aria-invalid")).toBe("true");
  await type("Question", "Lunch?");
  await type("Answer 1", "Pizza");
  await submit();
  expect(alert()).toBe("Give at least two answers.");
  expect(document.activeElement).toBe(input("Answer 2"));
  expect(input("Answer 2").getAttribute("aria-describedby")).toBe(
    dialog().querySelector('[role="alert"]')?.id,
  );
  await type("Answer 2", " Pizza ");
  await submit();
  expect(alert()).toContain("Two answers are the same");
  expect(document.activeElement).toBe(input("Answer 2"));
  await type("Answer 2", "Soup");
  expect(input("Answer 2").hasAttribute("aria-invalid")).toBe(false);
  await click(button(/Add answer$/));
  await settle();
  expect(document.activeElement).toBe(input("Answer 3"));
  await click(button("Remove answer 3"));
  expect(button("Remove answer 1")).toBeUndefined();
  for (let count = 2; count < 10; count++) await click(button(/Add answer$/));
  expect(button(/Add answer$/)).toBeUndefined();
  await click(dialog().querySelector('[role="switch"]') as Element);
  // The first attempt arrives but its answer is lost: trying again does not ask twice.
  const other = new ChatClient(pod.fetch, ROOT, ME);
  const really = other.send;
  vi.spyOn(ChatClient.prototype, "send").mockImplementationOnce(async (...args) => {
    await really.apply(other, args);
    throw new TypeError("Failed to fetch");
  });
  await submit();
  expect(alert()).toContain("Couldn't create the poll");
  await submit();
  expect(dialog()).toBeNull();
  const { messages } = await me.messages(room.url);
  expect(messages.map(({ content }) => content)).toEqual(["📊 Lunch?\n- Pizza\n- Soup"]);
  expect(messages[0]?.poll?.multiple).toBe(true);
  await vi.waitFor(async () => {
    await settle();
    expect(document.querySelector(".chat-poll")?.textContent).toContain("Choose one or more");
  });
  // Pressing ArrowUp edits the last message, which a poll is not.
  await key(document.querySelector("textarea") as Element, "ArrowUp");
  expect(document.querySelector(".chat-editing")).toBeNull();
  await click(button("Create poll"));
  expect(input("Question").value).toBe("");
  await click(button("Cancel"));
  expect(dialog()).toBeNull();
});

it("votes at once, changes and takes back a vote, and shows who voted", async () => {
  const { id, poll } = await ask();
  await bob.messages(room.url);
  await bob.vote(room.url, id, [poll.answers[0]?.id as string]);
  await mount(app());
  await settle();
  expect(button(/^Pizza/).getAttribute("aria-label")).toBe("Pizza, 1 vote");
  await click(button(/^Pizza/));
  expect(button(/^Pizza/).getAttribute("aria-label")).toBe("Pizza, 2 votes, including yours");
  expect(button(/^Pizza/).getAttribute("aria-pressed")).toBe("true");
  await settle();
  await click(button(/^Soup/));
  await settle();
  expect(button(/^Pizza/).getAttribute("aria-label")).toBe("Pizza, 1 vote");
  await click(button("View votes"));
  await settle();
  expect([...dialog().querySelectorAll("section")].map((node) => node.textContent)).toEqual([
    expect.stringContaining("Pizza 1 vote"),
    expect.stringMatching(/Soup 1 vote.*You/),
  ]);
  await key(dialog(), "Escape");
  await click(button(/^Soup/));
  await settle();
  expect((await read(me)).votes).toHaveLength(1);
  // A later change made on another device shows here as well.
  vi.setSystemTime(Date.now() + 10_000);
  await me.vote(room.url, id, [poll.answers[1]?.id as string]);
  await refresh();
  expect(button(/^Soup/).getAttribute("aria-pressed")).toBe("true");
});

it("sends only the last of several quick changes, and gives a failed one back", async () => {
  await ask({ ...lunch, multiple: true });
  await mount(app());
  await settle();
  const first = deferred<void>();
  const vote = vi.spyOn(ChatClient.prototype, "vote").mockReturnValueOnce(first.promise);
  await click(button(/^Pizza/));
  await click(button(/^Soup/));
  await click(button(/^Pizza/));
  expect(vote).toHaveBeenCalledTimes(1);
  await act(() => first.resolve());
  await settle();
  expect(vote).toHaveBeenCalledTimes(2);
  expect((await read(me)).votes?.[0]?.answers).toEqual([expect.stringMatching(/-answer-2$/)]);
  vote.mockRejectedValueOnce(new Error("no"));
  await click(button(/^Soup/));
  await settle();
  expect(button(/^Soup/).getAttribute("aria-pressed")).toBe("true");
});

it("lets only the one who asked close it, and offers no edit", async () => {
  await ask();
  await mount(app());
  await settle();
  await key(button("Message actions"), "Enter");
  expect(button("Delete")).toBeDefined();
  expect(button("Edit")).toBeUndefined();
  await key(document.activeElement as Element, "Escape");
  vi.spyOn(ChatClient.prototype, "closePoll").mockRejectedValueOnce(new Error("no"));
  await click(button("Close poll"));
  expect(button("Close poll").disabled).toBe(false);
  await click(button("Close poll"));
  await settle();
  expect(document.querySelector(".chat-poll")?.textContent).toContain("Poll closed");
  expect(button(/^Pizza/).disabled).toBe(true);
  expect(button("Close poll")).toBeUndefined();
});

it("offers no closing of another person's poll", async () => {
  await ask(lunch, bob);
  await mount(app());
  await settle();
  expect(button(/^Pizza/).disabled).toBe(false);
  expect(button("Close poll")).toBeUndefined();
});

it("shows the same words Copy text uses after another app edits the poll message", async () => {
  const { id } = await ask();
  const day = id.split("#")[0] as string;
  const { dataset, etag } = await loadChat(pod.fetch, room.url, day);
  const update = "The kitchen is closed today.";
  new LongChatMessageDoc(id, dataset, DataFactory).content = update;
  await saveChat(pod.fetch, room.url, day, dataset, { ifMatch: etag as string });
  const writeText = vi.fn().mockResolvedValue(undefined);
  const clipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  try {
    const { host } = await mount(app());
    await settle();
    const article = host.querySelector("article") as HTMLElement;
    expect(article.textContent).toContain(update);
    expect(article.querySelector(".chat-poll")).toBeNull();
    await key(button("Message actions", article), "Enter");
    await click(button("Copy text"));
    expect(writeText).toHaveBeenCalledWith(update);
    expect((await me.messages(room.url)).messages[0]).not.toHaveProperty("poll");
  } finally {
    if (clipboard) Object.defineProperty(navigator, "clipboard", clipboard);
    else Reflect.deleteProperty(navigator, "clipboard");
  }
});

it("reads the question again after a conflicting vote, and refuses the retry once it is closed", async () => {
  const { id, poll } = await ask();
  const [first, second] = poll.answers.map(({ id }) => id) as [string, string];
  await bob.vote(room.url, id, [first]);
  let attempts = 0;
  const compete: typeof fetch = async (target, init) => {
    if (init?.method === "PATCH") {
      attempts++;
      await me.closePoll(room.url, id);
      return new Response(null, { status: 412 });
    }
    return pod.fetch(target, init);
  };
  await expect(
    castVote(compete, room.url, {
      id: "change",
      actor: BOB,
      at: new Date(),
      message: id,
      answers: [second],
    }),
  ).rejects.toThrow("closed");
  expect(attempts).toBe(1);
  expect((await read(me)).votes).toEqual([{ voter: BOB, answers: [first] }]);
});

it("does not withdraw a different device's newer vote on a 412", async () => {
  const { id, poll } = await ask();
  const [first, second] = poll.answers.map(({ id }) => id) as [string, string];
  await bob.vote(room.url, id, [first]);
  const statuses: number[] = [];
  const competing: typeof fetch = async (target, init) => {
    if (init?.method !== "PATCH") return pod.fetch(target, init);
    if (!statuses.length) await bob.vote(room.url, id, [second]);
    const result = await pod.fetch(target, init);
    statuses.push(result.status);
    return result;
  };
  await castVote(competing, room.url, {
    id: "withdraw",
    actor: BOB,
    at: new Date(),
    message: id,
    answers: [],
  });
  expect(statuses).toEqual([412]);
  expect((await read(me)).votes).toEqual([{ voter: BOB, answers: [second] }]);
});

it("leaves a replacement vote alone even if the same answer was chosen again", async () => {
  const { id, poll } = await ask();
  const choice = [poll.answers[0]?.id as string];
  await bob.vote(room.url, id, choice);
  const statuses: number[] = [];
  const competing: typeof fetch = async (target, init) => {
    if (init?.method !== "PATCH") return pod.fetch(target, init);
    if (!statuses.length) {
      await bob.vote(room.url, id, []);
      await bob.vote(room.url, id, choice);
    }
    const result = await pod.fetch(target, init);
    statuses.push(result.status);
    return result;
  };
  await castVote(competing, room.url, {
    id: "undo-original",
    actor: BOB,
    at: new Date(),
    message: id,
    answers: [],
  });
  expect(statuses).toEqual([412]);
  expect((await read(me)).votes).toEqual([{ voter: BOB, answers: choice }]);
  // A repeated choice has nothing to append either.
  await castVote(competing, room.url, {
    id: "same",
    actor: BOB,
    at: new Date(),
    message: id,
    answers: choice,
  });
  expect(statuses).toEqual([412]);
});

it.each([
  "change",
  "withdrawal",
])("warns when a successful %s is absent from the result because the poll closed", async (kind) => {
  const { toast } = await import("@jeswr/suite-ui");
  const alerts = vi.spyOn(toast, "error");
  const { id, poll } = await ask(lunch, bob);
  const original = poll.answers[0]?.id as string;
  await me.vote(room.url, id, [original]);
  const writes: number[] = [];
  const race: typeof fetch = async (target, init) => {
    if (init?.method !== "PATCH") return pod.fetch(target, init);
    // The author reads and closes before my separate day accepts the change.
    await bob.closePoll(room.url, id);
    const response = await pod.fetch(target, init);
    writes.push(response.status);
    return response;
  };
  mocks.session = { ...(mocks.session as ChatSession), fetch: race };
  await mount(app());
  await settle();
  expect(button(/^Pizza/).getAttribute("aria-pressed")).toBe("true");
  await click(button(kind === "change" ? /^Soup/ : /^Pizza/));
  await settle();
  expect(writes).toHaveLength(1);
  expect(writes[0]).toBeLessThan(300);
  expect(document.querySelector(".chat-poll-hint")?.textContent).toBe("Poll closed");
  expect(button(/^Pizza/).getAttribute("aria-pressed")).toBe("true");
  expect(button(/^Soup/).getAttribute("aria-pressed")).toBe("false");
  expect(alerts).toHaveBeenCalledExactlyOnceWith(
    "This poll was closed. Your last change wasn't counted.",
  );
  await refresh();
  expect(alerts).toHaveBeenCalledOnce();
});

it("warns if the closed result arrives after the temporary tick has expired", async () => {
  const { toast } = await import("@jeswr/suite-ui");
  const alerts = vi.spyOn(toast, "error");
  const open = await ask(lunch, bob);
  const show = (message: typeof open) =>
    h(ChatApp, null, h(PollCard, { url: room.url, message, poll: message.poll, own: false }));
  const view = await mount(show(open));
  // The author's day closes before our write completes. The refresh is slow.
  await bob.closePoll(room.url, open.id);
  const closed = await read(me);
  const vote = vi.spyOn(ChatClient.prototype, "vote").mockResolvedValueOnce(undefined);
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  await click(button(/^Pizza/));
  expect(vote).toHaveBeenCalledOnce();
  expect(button(/^Pizza/).getAttribute("aria-pressed")).toBe("true");
  await act(() => vi.advanceTimersByTimeAsync(5_100));
  expect(button(/^Pizza/).getAttribute("aria-pressed")).toBe("false");
  expect(alerts).not.toHaveBeenCalled();
  await view.render(show(closed));
  expect(button(/^Pizza/).getAttribute("aria-pressed")).toBe("false");
  expect(alerts).toHaveBeenCalledExactlyOnceWith(
    "This poll was closed. Your last change wasn't counted.",
  );
});

it("warns if a change was visible before the author published an older count", async () => {
  const { toast } = await import("@jeswr/suite-ui");
  const alerts = vi.spyOn(toast, "error");
  const { id, poll } = await ask(lunch, bob);
  await me.vote(room.url, id, [poll.answers[0]?.id as string]);
  await mount(app());
  await settle();
  const counted = deferred<void>();
  const publish = deferred<void>();
  const closing = closeOwnPoll(
    async (target, init) => {
      if (init?.method === "PUT") {
        counted.resolve();
        await publish.promise;
      }
      return pod.fetch(target, init);
    },
    room.url,
    id,
    BOB,
    new Date(),
  );
  await counted.promise;
  await click(button(/^Soup/));
  await settle();
  expect((await read(me)).votes).toEqual([{ voter: ME, answers: [poll.answers[1]?.id] }]);
  expect(button(/^Soup/).getAttribute("aria-pressed")).toBe("true");
  expect(alerts).not.toHaveBeenCalled();
  await act(async () => {
    publish.resolve();
    await closing;
  });
  await refresh();
  expect(button(/^Pizza/).getAttribute("aria-pressed")).toBe("true");
  expect(alerts).toHaveBeenCalledExactlyOnceWith(
    "This poll was closed. Your last change wasn't counted.",
  );
});

it("forgets the local choice when another device changes it before closing", async () => {
  const { toast } = await import("@jeswr/suite-ui");
  const alerts = vi.spyOn(toast, "error");
  const { id, poll } = await ask(lunch, bob);
  await mount(app());
  await settle();
  await click(button(/^Pizza/));
  await settle();
  expect(button(/^Pizza/).getAttribute("aria-pressed")).toBe("true");
  await me.vote(room.url, id, [poll.answers[1]?.id as string]);
  await refresh();
  expect(button(/^Soup/).getAttribute("aria-pressed")).toBe("true");
  await bob.closePoll(room.url, id);
  await refresh();
  expect(button(/^Soup/).disabled).toBe(true);
  expect(alerts).not.toHaveBeenCalled();
});

it("does not warn when the poll closes with the new choice included", async () => {
  const { toast } = await import("@jeswr/suite-ui");
  const alerts = vi.spyOn(toast, "error");
  const { id, poll } = await ask(lunch, bob);
  await me.vote(room.url, id, [poll.answers[0]?.id as string]);
  const race: typeof fetch = async (target, init) => {
    const response = await pod.fetch(target, init);
    if (init?.method === "PATCH") await bob.closePoll(room.url, id);
    return response;
  };
  mocks.session = { ...(mocks.session as ChatSession), fetch: race };
  await mount(app());
  await settle();
  await click(button(/^Soup/));
  await settle();
  expect(document.querySelector(".chat-poll-hint")?.textContent).toBe("Poll closed");
  expect(button(/^Soup/).getAttribute("aria-pressed")).toBe("true");
  expect(alerts).not.toHaveBeenCalled();
});

it("keeps a saved vote in an old thread opened from a recent reply after the tick settles", async () => {
  const today = Date.now();
  const early = new Date(today - 45 * 86_400_000);
  vi.setSystemTime(early);
  const old = await me.createRoom({ name: "Long ago", members: [BOB] });
  const poll = await me.send(old.url, pollText(lunch), { poll: lunch });
  vi.setSystemTime(today);
  const reply = await me.send(old.url, "Any news?", { inReplyTo: poll.id });
  const view = await mount(h(ChatApp, null, h(RoomView, { url: old.url, thread: reply.id })));
  const option = () => view.host.querySelector<HTMLButtonElement>("aside .chat-poll-answer");
  await vi.waitFor(async () => {
    await settle();
    expect(option()?.getAttribute("aria-pressed")).toBe("false");
  });
  vi.useFakeTimers({ now: today, toFake: ["Date", "setTimeout", "clearTimeout"] });
  await click(option() as Element);
  await act(() => vi.advanceTimersByTimeAsync(100));
  const stored = await me.messages(old.url, { before: early, days: 1 });
  expect(stored.messages[0]?.votes).toEqual([{ voter: ME, answers: [poll.poll?.answers[0]?.id] }]);
  expect(option()?.getAttribute("aria-pressed")).toBe("true");
  await act(() => vi.advanceTimersByTimeAsync(5_100));
  expect(option()?.getAttribute("aria-pressed")).toBe("true");
  // The count is still live in that same week when the author closes the poll.
  const close = button("Close poll", option()?.closest(".chat-poll") as HTMLElement);
  expect(close?.disabled).toBe(false);
  await click(close);
  await act(() => vi.advanceTimersByTimeAsync(100));
  expect(option()?.disabled).toBe(true);
  expect(option()?.getAttribute("aria-pressed")).toBe("true");
});

it("saves the last tap even when the first vote fails", async () => {
  const { id, poll } = await ask();
  await mount(app());
  await settle();
  const first = deferred<void>();
  const vote = vi.spyOn(ChatClient.prototype, "vote").mockReturnValueOnce(first.promise);
  await click(button(/^Pizza/));
  await click(button(/^Soup/));
  expect(vote).toHaveBeenCalledOnce();
  expect(button(/^Soup/).getAttribute("aria-pressed")).toBe("true");
  await act(() => first.reject(new TypeError("Lost response")));
  await settle();
  expect(vote).toHaveBeenCalledTimes(2);
  expect(vote).toHaveBeenLastCalledWith(room.url, id, [poll.answers[1]?.id]);
  expect((await read(me)).votes).toEqual([{ voter: ME, answers: [poll.answers[1]?.id] }]);
  expect(button(/^Soup/).getAttribute("aria-pressed")).toBe("true");
  expect(button("Close poll").disabled).toBe(false);
});

it("still withdraws the original vote after a conflict with an unrelated message", async () => {
  const { id, poll } = await ask();
  await bob.vote(room.url, id, [poll.answers[0]?.id as string]);
  let writes = 0;
  const competing: typeof fetch = async (target, init) => {
    if (init?.method === "PATCH" && ++writes === 1) await bob.send(room.url, "Anything else?");
    return pod.fetch(target, init);
  };
  await castVote(competing, room.url, {
    id: "withdraw",
    actor: BOB,
    at: new Date(),
    message: id,
    answers: [],
  });
  expect(writes).toBe(2);
  expect((await read(me)).votes).toEqual([]);
  expect((await me.messages(room.url)).messages[1]?.content).toBe("Anything else?");
});

it("preserves a competing message and reads all votes again on a conditional close", async () => {
  const { id, poll } = await ask();
  const answer = poll.answers[0]?.id as string;
  const writes: Headers[] = [];
  const race: typeof fetch = async (target, init) => {
    if (init?.method === "PUT") {
      writes.push(new Headers(init.headers));
      if (writes.length === 1) {
        await me.send(room.url, "Neither day works for me.");
        await bob.vote(room.url, id, [answer]);
      }
    }
    return pod.fetch(target, init);
  };
  await closeOwnPoll(race, room.url, id, ME, new Date());
  expect(writes).toHaveLength(2);
  expect(writes[0]?.get("if-match")).not.toBe(writes[1]?.get("if-match"));
  const result = (await bob.messages(room.url)).messages;
  expect(result[0]?.poll?.closed).toBeDefined();
  expect(result[0]?.votes).toEqual([{ voter: BOB, answers: [answer] }]);
  expect(result[1]?.content).toBe("Neither day works for me.");
});

it("never finalises an unreadable vote as a zero, or closes a message that has gone", async () => {
  const { id, poll } = await ask();
  const answer = poll.answers[0]?.id as string;
  await bob.vote(room.url, id, [answer]);
  const day = dayUrl(await memberContainer(room.url, BOB), new Date());
  const denied = vi.fn<typeof fetch>(async (target, init) =>
    String(target) === day ? new Response(null, { status: 403 }) : pod.fetch(target, init),
  );
  await expect(closeOwnPoll(denied, room.url, id, ME, new Date())).rejects.toMatchObject({
    status: 403,
  });
  expect(denied.mock.calls.every(([, init]) => !init?.method || init.method === "GET")).toBe(true);
  expect((await read(bob)).poll.closed).toBeUndefined();
  await me.remove(room.url, id);
  await expect(closeOwnPoll(pod.fetch, room.url, id, ME, new Date())).rejects.toThrow(
    "missing-message",
  );
});

it("keeps the original question if a different poll reuses its identifier", async () => {
  const request = { id: "one", author: ME, at: new Date(), content: pollText(lunch), poll: lunch };
  await sendMessage(pod.fetch, room.url, request);
  const watch = vi.fn(pod.fetch);
  await sendMessage(watch, room.url, request);
  expect(watch.mock.calls.every(([, init]) => !init?.method || init.method === "GET")).toBe(true);
  const another = { ...lunch, question: "Dinner?" };
  await expect(
    sendMessage(watch, room.url, { ...request, content: pollText(another), poll: another }),
  ).rejects.toThrow("duplicate");
  expect((await read(me)).poll.question).toBe("Lunch?");
});

it("reuses the attempt after a lost reply, blank rows and changes to spacing", async () => {
  const view = await mount(app());
  await settle();
  await writePoll();
  const send = ChatClient.prototype.send;
  const attempts = vi
    .spyOn(ChatClient.prototype, "send")
    .mockImplementationOnce(async (...args) => {
      await send.apply(me, args);
      throw new TypeError("Response lost");
    });
  await submit();
  expect(alert()).toContain("Couldn't create the poll");
  expect((await me.messages(room.url)).messages).toHaveLength(1);
  const first = attempts.mock.calls[0]?.[2];
  vi.setSystemTime(Date.now() + 30_000);
  await click(button(/Add answer$/));
  await type("Answer 3", "  ");
  await type("Answer 1", " Pizza ");
  await type("Question", "Lunch?  ");
  await view.unmount();
  await mount(app());
  await settle();
  await click(button("Create poll"));
  expect(input("Answer 1").value).toBe(" Pizza ");
  await submit();
  expect(dialog()).toBeNull();
  expect(attempts.mock.calls[1]?.[2]).toEqual(first);
  expect((await me.messages(room.url)).messages).toHaveLength(1);
});

it("starts a new attempt when the question, answers or voting rules change", async () => {
  await mount(app());
  await settle();
  await writePoll();
  const send = vi.spyOn(ChatClient.prototype, "send").mockRejectedValue(new Error("Failed"));
  await submit();
  await type("Question", "Dinner?");
  await submit();
  await type("Answer 2", "Pasta");
  await submit();
  await click(dialog().querySelector('[role="switch"]') as Element);
  await submit();
  expect(new Set(send.mock.calls.map(([, , options]) => options?.id)).size).toBe(4);
});

it("keeps a failed poll separate from an unsent message across reload and clears only on success", async () => {
  const initial = await mount(app());
  await settle();
  const field = document.querySelector("textarea") as HTMLTextAreaElement;
  await act(() => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")?.set?.call(
      field,
      "Unsent message",
    );
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await click(button("Create poll"));
  await type("Question", "Lunch?");
  await type("Answer 1", "Pizza");
  await type("Answer 2", "Soup");
  await click(dialog().querySelector('[role="switch"]') as Element);
  const send = vi.spyOn(ChatClient.prototype, "send").mockRejectedValueOnce({ status: 403 });
  await submit();
  expect(alert()).toBe("You don't have access");
  const attempted = send.mock.calls[0]?.[2];
  await initial.unmount();
  await mount(app());
  await settle();
  expect(document.querySelector("textarea")?.value).toBe("Unsent message");
  await click(button("Create poll"));
  expect(input("Question").value).toBe("Lunch?");
  expect(input("Answer 2").value).toBe("Soup");
  expect(dialog().querySelector('[role="switch"]')?.getAttribute("aria-checked")).toBe("true");
  await submit();
  expect(send.mock.calls.at(-1)?.[2]).toEqual(attempted);
  expect(dialog()).toBeNull();
  expect(document.querySelector("textarea")?.value).toBe("Unsent message");
  await click(button("Create poll"));
  expect(input("Question").value).toBe("");
});

it("keeps the vote and close controls in step during slow saves and explains a 403", async () => {
  const { toast } = await import("@jeswr/suite-ui");
  await ask();
  await mount(app());
  await settle();
  const pending = deferred<void>();
  vi.spyOn(ChatClient.prototype, "vote").mockReturnValueOnce(pending.promise);
  await click(button(/^Pizza/));
  expect(button("Close poll").disabled).toBe(true);
  await act(() => pending.reject({ status: 403 }));
  await settle();
  expect(toast.getHistory().at(-1)).toMatchObject({
    title: { props: { role: "alert", children: "You don't have access" } },
  });
  expect(button(/^Pizza/).getAttribute("aria-pressed")).toBe("false");
  const closing = deferred<void>();
  vi.spyOn(ChatClient.prototype, "closePoll").mockReturnValueOnce(closing.promise);
  await click(button("Close poll"));
  expect(button(/^Pizza/).disabled).toBe(true);
  expect(button("Close poll").disabled).toBe(true);
  await act(() => closing.reject({ status: 403 }));
  await settle();
  expect(toast.getHistory().at(-1)).toMatchObject({
    title: { props: { role: "alert", children: "You don't have access" } },
  });
  expect(button(/^Pizza/).disabled).toBe(false);
  expect(button("Close poll").disabled).toBe(false);
});
