// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ChatClient, type Room } from "../src/apps/chat/lib/client";
import {
  castVote,
  closeOwnPoll,
  dayUrl,
  memberContainer,
  type PollInput,
  pollText,
  sendMessage,
} from "../src/apps/chat/lib/model";
import type { ChatSession } from "../src/apps/chat/state/chat-context";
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
