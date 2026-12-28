// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import { describe, expect, it, vi } from "vitest";
import { ChatClient } from "../src/apps/chat/lib/client";
import {
  directRooms,
  forgetRecent,
  type MailSample,
  mailSearchHref,
  plainMessage,
  RECENT_LIMIT,
  RECENT_ROOMS,
  RECENT_TTL,
  recentActivity,
  recentChat,
  recentEmails,
  sampleMail,
} from "../src/apps/contacts/state/recent";
import { MailClient } from "../src/apps/mail/lib/client";
import { parseQuery } from "../src/apps/mail/lib/search";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/seed";
import { buildDemoStory } from "../src/lib/demo-pod/story";

const ROOT = "https://alice.example/";
const ME = `${ROOT}card#me`;
type Message = MailSample["messages"][number];
const message = (id: string, given: Partial<Record<keyof Message, unknown>>) =>
  ({
    value: `${ROOT}mail/a/messages/${id}.ttl#it`,
    to: new Set<string>(),
    cc: new Set<string>(),
    isRead: true,
    ...given,
  }) as unknown as Message;
const sample = (...messages: Message[]): MailSample => ({ messages, partial: false });

describe("recent mail with one person", () => {
  it("lists what they wrote and what was sent to them, newest conversation first", () => {
    const thread = `${ROOT}mail/a/threads/t.ttl#it`;
    const found = recentEmails(
      sample(
        message("1", { sender: "mailto:Bram@Example.org", subjectLine: " Old ", isRead: false }),
        message("2", {
          sender: "mailto:me@example.org",
          to: new Set(["mailto:bram%40example.org"]),
          dateSent: new Date("2026-01-02"),
          partOfThread: thread,
          subjectLine: "First",
        }),
        message("3", {
          sender: "mailto:bram@example.org",
          dateSent: new Date("2026-01-03"),
          partOfThread: thread,
          subjectLine: "Re: First",
          isRead: false,
        }),
        message("4", {
          sender: "mailto:me@example.org",
          cc: new Set(["mailto:bram@example.org"]),
          dateSent: new Date("2026-01-01"),
          partOfThread: thread,
        }),
        message("5", { sender: "mailto:%E0%A4%A@example.org" }),
        message("6", {}),
      ),
      ["mailto:bram@example.org"],
    );
    expect(found.map(({ subject, received, unread }) => [subject, received, unread])).toEqual([
      ["Re: First", true, true],
      ["Old", true, true],
    ]);
    expect(found[0]?.href).toMatch(/^\/mail\/t\/[\w-]+$/);
    expect(found[1]?.date).toBeUndefined();
  });

  it("names a message without a subject, and shows only the newest few", () => {
    const many = Array.from({ length: RECENT_LIMIT + 3 }, (_, index) =>
      message(`${index}`, {
        sender: "mailto:bram@example.org",
        dateSent: new Date(2026, 0, index + 1),
      }),
    );
    const found = recentEmails(sample(...many), ["bram@example.org"]);
    expect(found).toHaveLength(RECENT_LIMIT);
    expect(found[0]?.subject).toBe("(No subject)");
    expect(found[0]?.date).toEqual(new Date(2026, 0, RECENT_LIMIT + 3));
  });

  it("links to a search Mail can read, however odd the address", () => {
    const href = mailSearchHref(["mailto:a@example.org", 'b"c@example.org']);
    const query = new URL(href, ROOT).searchParams.get("q") as string;
    expect(query).toBe(
      'from:"a@example.org" OR to:"a@example.org" OR from:"b\\"c@example.org" OR to:"b\\"c@example.org"',
    );
    expect(() => parseQuery(query)).not.toThrow();
    expect(mailSearchHref(["mailto:%EA", "A@EXAMPLE.ORG", "mailto:a%40example.org"])).toBe(
      mailSearchHref(["a@example.org"]),
    );
  });

  it("keeps inbox matches when another folder is unreadable and retries incomplete reads", async () => {
    const accounts = vi.spyOn(MailClient.prototype, "accounts").mockResolvedValue(["home"]);
    const incoming = message("1", { sender: "mailto:bram@example.org", subjectLine: "Lunch" });
    const folders = vi
      .spyOn(MailClient.prototype, "folderSample")
      .mockResolvedValueOnce([incoming])
      .mockRejectedValueOnce({ status: 403 })
      .mockRejectedValueOnce({ status: 500 })
      .mockResolvedValue([]);
    try {
      const session = {
        mode: "demo",
        webId: ME,
        displayName: "Alice",
        storageUrl: ROOT,
        fetch: vi.fn(),
        subscribe: () => () => {},
        reset: async () => {},
      } as const;
      const person = { emails: ["bram@example.org"] };
      expect(await recentActivity(session, person)).toMatchObject({
        emails: [{ subject: "Lunch" }],
        mailProblem: "forbidden",
        partial: true,
      });
      folders.mockRejectedValueOnce({ status: 503 });
      expect(await recentActivity(session, person)).toMatchObject({
        emails: [{ subject: "Lunch" }],
        mailProblem: "unavailable",
        partial: true,
      });
      expect(await recentActivity(session, person)).toEqual({
        emails: recentEmails(sample(incoming), person.emails),
        searchHref: mailSearchHref(person.emails),
        partial: false,
      });
      await recentActivity(session, person);
      expect(accounts).toHaveBeenCalledOnce();
      expect(folders.mock.calls.map(([, keys]) => keys[0])).toEqual([
        "inbox",
        "sent",
        "archive",
        "sent",
        "archive",
        "sent",
      ]);
    } finally {
      folders.mockRestore();
      accounts.mockRestore();
    }
  });

  it("reads no mail when Mail is absent or no address is usable, and distinguishes a 403", async () => {
    const fetch = vi.fn(async () => new Response(null, { status: 403 }));
    const session = {
      mode: "solid",
      webId: ME,
      displayName: "Alice",
      storageUrl: ROOT,
      fetch,
      publicFetch: fetch,
      subscribe: () => () => {},
    } as const;
    const person = { emails: ["bram@example.org"] };
    vi.stubEnv("NEXT_PUBLIC_SUITE_WITHOUT", "mail");
    try {
      expect((await recentActivity(session, person)).emails).toHaveLength(0);
    } finally {
      vi.unstubAllEnvs();
    }
    await recentActivity(session, { emails: ["%E0%A4%A@example.org"] });
    expect(fetch).not.toHaveBeenCalled();
    expect(await recentActivity(session, person)).toMatchObject({
      emails: [],
      mailProblem: "forbidden",
      partial: true,
    });
    const reads = fetch.mock.calls.length;
    expect(reads).toBeGreaterThan(0);
    await recentActivity(session, person);
    expect(fetch.mock.calls.length).toBe(reads * 2);
  });

  it("reads a bounded sample, shared between at most two mail accounts", async () => {
    const folderSample = vi.fn(async (account: string, [folder]: readonly string[], cap: number) =>
      folder === "inbox"
        ? Array.from({ length: account === "a" ? cap : 1 }, (_, i) => message(`${account}${i}`, {}))
        : [message("shared", {})],
    );
    const read = await sampleMail({ accounts: async () => ["a", "b", "c"], folderSample });
    expect(folderSample.mock.calls).toEqual([
      ["a", ["inbox"], 25],
      ["a", ["sent"], 20],
      ["a", ["archive"], 15],
      ["b", ["inbox"], 25],
      ["b", ["sent"], 20],
      ["b", ["archive"], 15],
    ]);
    expect(read.messages).toHaveLength(27);
    expect(read.partial).toBe(true);
    // Small folders, but an account was left out.
    const small = async () => [message("m", {})];
    const accounts = async () => ["a", "b", "c"];
    expect((await sampleMail({ accounts, folderSample: small })).partial).toBe(true);
    expect(await sampleMail({ accounts: async () => [], folderSample })).toEqual({
      messages: [],
      partial: false,
    });
  });
});

const room = (url: string, given: object = {}) =>
  ({ url, name: "", isDirect: true, members: [ME, "https://bram.example/#me"], ...given }) as never;
const chatMessage = (given: object) => ({ content: "Hi", deleted: false, author: ME, ...given });

describe("the direct chat with one person", () => {
  it("reads a bounded number of rooms and leaves out what is unreadable or a group", async () => {
    const read = vi.fn(async (url: string) => {
      if (url === "1") throw new Error("gone");
      return room(url, { isDirect: url !== "2" });
    });
    const urls = Array.from({ length: RECENT_ROOMS + 5 }, (_, index) => `${index}`);
    const rooms = await directRooms({ room: read }, urls);
    expect(read).toHaveBeenCalledTimes(RECENT_ROOMS);
    expect(rooms).toHaveLength(RECENT_ROOMS - 2);
  });

  it("shows the newest message that was not deleted", async () => {
    const messages = vi.fn(async () => ({
      messages: [
        chatMessage({ content: "One", author: "https://bram.example/#me" }),
        chatMessage({ content: "Two\nlines", published: "2026-01-02T10:00:00Z" }),
        chatMessage({ content: "Message deleted", deleted: true }),
      ],
      next: null,
    }));
    const client = { webId: ME, messages } as never;
    const rooms = [room("https://alice.example/chat/rooms/x/")];
    expect(await recentChat(client, rooms, "https://bram.example/#me")).toEqual({
      href: expect.stringMatching(/^\/chat\/r\/[\w-]+$/),
      text: "Two lines",
      own: true,
      date: new Date("2026-01-02T10:00:00Z"),
    });
    messages.mockResolvedValue({ messages: [chatMessage({ content: "One" })], next: null });
    expect(await recentChat(client, rooms, "https://bram.example/#me")).not.toHaveProperty("date");
    // Nobody else, and never the user's own account.
    expect(await recentChat(client, rooms, "https://carol.example/#me")).toBeUndefined();
    expect(await recentChat(client, rooms, ME)).toBeUndefined();
  });

  it("still links the chat when it is quiet or cannot be read", async () => {
    const rooms = [room("https://alice.example/chat/rooms/x/")];
    const quiet = { webId: ME, messages: async () => ({ messages: [], next: null }) } as never;
    const broken = {
      webId: ME,
      messages: async () => {
        throw new Error("offline");
      },
    } as never;
    for (const client of [quiet, broken])
      expect(await recentChat(client, rooms, "https://bram.example/#me")).toEqual({
        href: expect.any(String),
      });
  });

  it("shows links and mentions in a message by their label", () => {
    expect(
      plainMessage('See @[Launch plan](https://alice.example/plan "chip:doc") today\n please'),
    ).toBe("See Launch plan today please");
    expect(plainMessage("x".repeat(500))).toHaveLength(200);
  });
});

describe("one person across the pod's apps", () => {
  it("retries just Archive across cards, then refreshes every folder after five minutes", async () => {
    const pod = createDemoPod({ root: DEMO_ROOT, snapshot: await buildDemoStory(Date.now()) });
    let down = true;
    const fetch = vi.fn<typeof pod.fetch>(async (input, init) => {
      if (down && decodeURIComponent(String(input)).endsWith("/folders/system:archive.ttl"))
        return new Response(null, { status: 503 });
      return pod.fetch(input, init);
    });
    const session = {
      mode: "demo",
      webId: DEMO_WEBID,
      displayName: "Alice",
      storageUrl: DEMO_ROOT,
      fetch,
      subscribe: pod.subscribe,
      reset: async () => {},
    } as const;
    const carol = { emails: ["carol.wilder@example.org"] };
    const bram = { emails: ["bram@example.org"] };
    const first = await recentActivity(session, carol);
    expect(first.mailProblem).toBe("unavailable");
    expect(first.emails.length).toBeGreaterThan(0);
    const count = fetch.mock.calls.length;
    const [second, same] = await Promise.all([
      recentActivity(session, bram),
      recentActivity(session, carol),
    ]);
    expect(second.mailProblem).toBe("unavailable");
    expect(second.emails.length).toBeGreaterThan(0);
    expect(same).toEqual(first);
    expect(fetch.mock.calls.slice(count).map(([url]) => decodeURIComponent(String(url)))).toEqual([
      expect.stringMatching(/\/folders\/system:archive\.ttl$/),
    ]);
    down = false;
    expect((await recentActivity(session, bram)).partial).toBe(false);
    const recovered = fetch.mock.calls.length;
    expect(recovered).toBeGreaterThan(count + 1);
    await recentActivity(session, carol);
    expect(fetch.mock.calls).toHaveLength(recovered);
    const time = vi.spyOn(Date, "now").mockReturnValue(Date.now() + RECENT_TTL);
    try {
      await recentActivity(session, carol);
      expect(
        fetch.mock.calls.slice(recovered).map(([url]) => decodeURIComponent(String(url))),
      ).toEqual(
        expect.arrayContaining(
          ["inbox", "sent", "archive"].map((key) =>
            expect.stringContaining(`/folders/system:${key}.ttl`),
          ),
        ),
      );
    } finally {
      time.mockRestore();
    }
  });

  it("finds the demo story's mail and chat, and reads the pod once for everyone", async () => {
    const pod = createDemoPod({ root: DEMO_ROOT, snapshot: await buildDemoStory(Date.now()) });
    const fetch = vi.fn(pod.fetch);
    const session = {
      mode: "demo",
      webId: DEMO_WEBID,
      displayName: "Alice",
      storageUrl: DEMO_ROOT,
      fetch,
      subscribe: pod.subscribe,
      reset: async () => {},
    } as const;
    const carol = {
      emails: ["carol.wilder@example.org"],
      webId: "https://carol.demo.pod/profile/card#me",
    };
    const first = vi.fn();
    const found = await recentActivity(session, carol, first);
    expect(found.emails.length).toBeGreaterThan(0);
    expect(first).toHaveBeenCalledExactlyOnceWith({
      emails: found.emails,
      partial: false,
      searchHref: found.searchHref,
    });
    expect(found.chat?.text).toContain("Lunch on Sunday?");
    expect(found.partial).toBe(false);
    const reads = fetch.mock.calls.length;
    const bram = await recentActivity(session, { emails: ["bram@example.org"] });
    expect(bram.emails.length).toBeGreaterThan(0);
    expect(bram.chat).toBeUndefined();
    expect(fetch.mock.calls.length).toBe(reads);
    // Someone blocked in Chat is no longer quoted on their card.
    await new ChatClient(session.fetch, session.storageUrl, session.webId).saveBlocked(
      carol.webId,
      true,
    );
    forgetRecent(session);
    expect((await recentActivity(session, carol)).chat).toBeUndefined();
    // Someone else on Solid: the list of chats is not read again, only a chat with them would be.
    const stranger = { emails: [], webId: "https://nobody.demo.pod/profile/card#me" };
    const settled = fetch.mock.calls.length;
    expect(await recentActivity(session, stranger)).not.toHaveProperty("chat");
    expect(fetch.mock.calls.length).toBe(settled);
    // Nothing to look for: nothing is read or found.
    expect(await recentActivity(session, { emails: [] })).toMatchObject({ emails: [] });
    // Or once the user has written to someone.
    forgetRecent(session);
    await recentActivity(session, { emails: ["bram@example.org"] });
    const again = fetch.mock.calls.length;
    expect(again).toBeGreaterThan(reads);
    // The sample is read again once it is old.
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + RECENT_TTL + 1);
    await recentActivity(session, { emails: ["bram@example.org"] });
    expect(fetch.mock.calls.length).toBeGreaterThan(again);
    vi.restoreAllMocks();
  });

  it("reads and quotes no chat in a build without Chat", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUITE_WITHOUT", "chat");
    try {
      const pod = createDemoPod({ root: DEMO_ROOT, snapshot: await buildDemoStory(Date.now()) });
      const fetch = vi.fn(pod.fetch);
      const found = await recentActivity(
        {
          mode: "demo",
          webId: DEMO_WEBID,
          displayName: "Alice",
          storageUrl: DEMO_ROOT,
          fetch,
          subscribe: pod.subscribe,
          reset: async () => {},
        },
        {
          emails: ["carol.wilder@example.org"],
          webId: "https://carol.demo.pod/profile/card#me",
        },
      );
      expect(found.emails.length).toBeGreaterThan(0);
      expect(found).not.toHaveProperty("chat");
      expect(fetch.mock.calls.some(([url]) => String(url).includes("/chat/"))).toBe(false);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("flags a failed Mail check, omits failed Chat and tries both again next time", async () => {
    const fetch = vi.fn(async () => new Response(null, { status: 500 }));
    const session = {
      mode: "solid",
      webId: ME,
      displayName: "Alice",
      storageUrl: ROOT,
      fetch,
      publicFetch: fetch,
      subscribe: () => () => {},
    } as const;
    const person = { emails: ["bram@example.org"], webId: "https://bram.example/#me" };
    const unavailable = {
      emails: [],
      partial: true,
      mailProblem: "unavailable",
      searchHref: mailSearchHref(person.emails),
    };
    expect(await recentActivity(session, person)).toEqual(unavailable);
    const reads = fetch.mock.calls.length;
    expect(reads).toBeGreaterThan(0);
    expect(await recentActivity(session, person)).toEqual(unavailable);
    expect(fetch.mock.calls.length).toBe(reads * 2);
  });
});
