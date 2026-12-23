// AUTHORED-BY Claude Opus 5.6
import { Store } from "n3";
import { beforeEach, expect, it, vi } from "vitest";
import { ChatClient, reportText } from "../src/apps/chat/lib/client";
import {
  addBlock,
  blockedUrl,
  ChatIoError,
  loadBlocked,
  readBlocked,
  removeBlock,
  saveBlocked,
} from "../src/apps/chat/lib/model";
import { createDemoPod } from "../src/lib/demo-pod/pod";

const ROOT = "https://alice.example/";
const ME = `${ROOT}profile/card#me`;
const BOB = "https://bob.example/profile/card#me";
const CAROL = "https://carol.example/profile/card#me";
const URL_ = blockedUrl(ROOT);
const AT = new Date("2026-10-26T10:00:00.000Z");
const AS = "https://www.w3.org/ns/activitystreams#";

let pod: ReturnType<typeof createDemoPod>;
beforeEach(() => {
  vi.restoreAllMocks();
  pod = createDemoPod({ root: ROOT });
});

it("keeps Blocks in the owner's settings, in ActivityStreams terms, for every device to read", async () => {
  expect(URL_).toBe(`${ROOT}settings/chat-blocked.ttl`);
  expect(await loadBlocked(pod.fetch, ROOT, ME)).toEqual([]);
  expect(await saveBlocked(pod.fetch, ROOT, ME, CAROL, true, AT)).toEqual([
    { webId: CAROL, since: AT.toISOString() },
  ]);
  await saveBlocked(pod.fetch, ROOT, ME, BOB, true, AT);
  expect((await loadBlocked(pod.fetch, ROOT, ME)).map(({ webId }) => webId)).toEqual([BOB, CAROL]);
  // Twice is once, and nothing is written for it.
  const fetch = vi.fn(pod.fetch);
  await saveBlocked(fetch, ROOT, ME, BOB, true, new Date());
  expect(fetch.mock.calls.every(([, init]) => (init?.method ?? "GET") === "GET")).toBe(true);
  expect(await saveBlocked(pod.fetch, ROOT, ME, BOB, false, AT)).toMatchObject([{ webId: CAROL }]);
  expect(await saveBlocked(pod.fetch, ROOT, ME, BOB, false, AT)).toHaveLength(1);
});

it("reads only the owner's own Blocks, and removes every copy of one", () => {
  const url = URL_;
  let list = addBlock(url, new Store(), ME, BOB, AT);
  expect(readBlocked(url, list, CAROL)).toEqual([]);
  // Another device's record of the same person, and one naming the owner.
  const copy = addBlock(url, new Store(), ME, BOB, AT);
  list = new Store([...list, ...copy]);
  list = new Store([...list, ...addBlock(url, new Store(), ME, ME, AT)]);
  expect(readBlocked(url, list, ME)).toEqual([{ webId: BOB, since: AT.toISOString() }]);
  expect(readBlocked(url, removeBlock(url, list, BOB), ME)).toEqual([]);
  // Listed, but not a Block.
  const other = new Store([...list].filter(({ object }) => object.value !== `${AS}Block`));
  expect(readBlocked(url, other, ME)).toEqual([]);
  expect(() => addBlock(url, new Store(), ME, "javascript:alert(1)", AT)).toThrow();
});

it("writes again on what another device saved first, once", async () => {
  await saveBlocked(pod.fetch, ROOT, ME, CAROL, true, AT);
  let races = 1;
  const racing: typeof globalThis.fetch = async (input, init) => {
    if (init?.method === "PUT" && races-- > 0) return new Response(null, { status: 412 });
    return pod.fetch(input, init);
  };
  expect(await saveBlocked(racing, ROOT, ME, BOB, true, AT)).toHaveLength(2);
  races = 5;
  await expect(saveBlocked(racing, ROOT, ME, BOB, false, AT)).rejects.toBeInstanceOf(ChatIoError);
  // Anything but "not there yet" is a failure, never an empty list.
  const refused: typeof globalThis.fetch = async () => new Response(null, { status: 403 });
  await expect(loadBlocked(refused, ROOT, ME)).rejects.toMatchObject({ status: 403 });
});

it("leaves blocked people out of unread counts, previews, reactions and search", async () => {
  const me = new ChatClient(pod.fetch, ROOT, ME, pod.fetch, "Alice", false);
  const bob = new ChatClient(pod.fetch, ROOT, BOB, pod.fetch, "Bob", false);
  const room = await me.createRoom({ name: "Club", members: [BOB] });
  const mine = await me.send(room.url, "Something of mine");
  await bob.send(room.url, "Something rude");
  await bob.react(room.url, mine.id, "👎");
  const look = async () => {
    const summary = (await me.roomSummaries([room]))[room.url];
    return {
      unread: summary?.unread,
      latest: summary?.latest?.content,
      reactions: (await me.messages(room.url)).messages[0]?.reactions.length,
      found: (await me.search("something", { timeZone: "UTC" })).results.length,
      newest: (await me.latestMessage(room.url))?.content,
    };
  };
  expect(await look()).toEqual({
    unread: 1,
    latest: "Something rude",
    reactions: 1,
    found: 2,
    newest: "Something rude",
  });
  await me.saveBlocked(BOB, true);
  me.setBlocked(new Set((await me.blockedPeople()).map(({ webId }) => webId)));
  expect(await look()).toEqual({
    unread: 0,
    latest: "Something of mine",
    reactions: 0,
    found: 1,
    newest: undefined,
  });
  // The messages are still in the page: the reader may choose to show one.
  expect((await me.messages(room.url)).messages).toHaveLength(2);
});

const REPORT = {
  roomName: "Club\nReason: Spam",
  message: {
    id: `${ROOT}chat/rooms/club/members/b/2026/10/26.ttl#m`,
    author: BOB,
    content: "Rude words",
    published: AT.toISOString(),
  },
  link: "https://suite.example/chat/r/abc?message=def",
  reason: "abuse" as const,
  note: "  Again  ",
};
it("says in a report who wrote what, where, and why it is reported", () => {
  expect(reportText(REPORT)).toBe(
    [
      "Reason: Abuse or harassment",
      "Note: Again",
      "Conversation: Club Reason: Spam",
      `Written by: ${BOB}`,
      `Date: ${AT.toISOString()}`,
      `Open it in Chat: ${REPORT.link}`,
      `Message address: ${REPORT.message.id}`,
      "Message:",
      "Rude words",
    ].join("\n"),
  );
  const long = reportText({
    ...REPORT,
    note: "",
    message: { id: REPORT.message.id, content: "x".repeat(5000) },
  });
  expect(long).toContain("Written by: unknown");
  expect(long).not.toContain("Note:");
  expect(long).not.toContain("Date:");
  expect(long.endsWith(`${"x".repeat(2000)}…`)).toBe(true);
});

it("delivers a report to the one person named, and says when it could not", async () => {
  // A public IP exercises the real delivery guards without DNS.
  const Runner = "https://8.8.4.4/profile/card#me";
  const posts: { url: string; body: string }[] = [];
  let status = 201;
  const network: typeof globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (init?.method === "POST") {
      posts.push({ url, body: String(init.body) });
      return new Response(null, { status });
    }
    return url.startsWith("https://8.8.4.4/profile/card")
      ? new Response(`<${Runner}> <http://www.w3.org/ns/ldp#inbox> <https://8.8.4.4/inbox/>.`, {
          headers: { "content-type": "text/turtle" },
        })
      : new Response(null, { status: 404 });
  };
  const me = new ChatClient(network, ROOT, ME, network, "Alice");
  expect(await me.report(Runner, REPORT)).toBe(true);
  expect(posts).toHaveLength(1);
  expect(posts[0]?.url).toBe("https://8.8.4.4/inbox/");
  for (const words of [
    "Announce",
    "Alice reported a message in Club",
    "Rude words",
    REPORT.message.id,
  ])
    expect(posts[0]?.body).toContain(words);
  status = 403;
  expect(await me.report(Runner, REPORT)).toBe(false);
  const unnamed = new ChatClient(network, ROOT, ME, network);
  status = 201;
  await unnamed.report(Runner, REPORT);
  expect(posts.at(-1)?.body).toContain("alice.example reported a message");
});
