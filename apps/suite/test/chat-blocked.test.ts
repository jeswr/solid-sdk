// AUTHORED-BY Claude Opus 5.6
import { Store } from "n3";
import { beforeEach, expect, it, vi } from "vitest";
import { ChatClient, reportText } from "../src/apps/chat/lib/client";
import {
  addBlock,
  type BlockChange,
  blockedFolder,
  blockedUrl,
  ChatIoError,
  formerBlockedUrl,
  loadBlocked,
  readBlocked,
  removeBlock,
  saveBlocked,
} from "../src/apps/chat/lib/model";
import { saveChat } from "../src/apps/chat/lib/model/io";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { PrivateContainerError } from "../src/lib/private-container";

const ROOT = "https://alice.example/";
const ME = `${ROOT}profile/card#me`;
const BOB = "https://bob.example/profile/card#me";
const CAROL = "https://carol.example/profile/card#me";
const URL_ = blockedUrl(ROOT);
const FORMER = formerBlockedUrl(ROOT);
const AT = new Date("2026-10-26T10:00:00.000Z");
const AS = "https://www.w3.org/ns/activitystreams#";

let pod: ReturnType<typeof createDemoPod>;
const secure = vi.fn(async (_folder: string, _created: boolean) => {});
/** What `useBlockedPeople` asks for, over any transport. */
const save = (
  change: Partial<BlockChange>,
  fetch: typeof globalThis.fetch = pod.fetch,
  check: BlockChange["secure"] = secure,
) => saveBlocked(fetch, ROOT, ME, { block: [], at: AT, secure: check, ...change });
const ids = ({ people }: { people: { webId: string }[] }) => people.map(({ webId }) => webId);
const exists = async (url: string) => (await pod.fetch(url)).status === 200;
/** The list as Chat wrote it before it had a folder of its own. */
const seedFormer = (...people: string[]) =>
  saveChat(
    pod.fetch,
    ROOT,
    FORMER,
    people.reduce((list, webId) => addBlock(FORMER, list, ME, webId, AT), new Store()),
    { ifNoneMatch: "*" },
  );
const shared: BlockChange["secure"] = async () => {
  throw new PrivateContainerError("Chat");
};
beforeEach(() => {
  vi.restoreAllMocks();
  secure.mockReset().mockResolvedValue(undefined);
  pod = createDemoPod({ root: ROOT });
});

it("keeps Blocks in an owner-only folder, in ActivityStreams terms, for every device to read", async () => {
  expect(URL_).toBe(`${ROOT}settings/chat-blocked/people.ttl`);
  expect(await loadBlocked(pod.fetch, ROOT, ME)).toEqual({ people: [], former: false });
  expect(await save({ block: [CAROL] })).toEqual({
    people: [{ webId: CAROL, since: AT.toISOString() }],
    former: false,
  });
  // Sealed when made, checked afterwards: each time before anything is written in it.
  expect(secure.mock.calls).toEqual([[blockedFolder(ROOT), true]]);
  await save({ block: [BOB] });
  expect(secure.mock.calls[1]).toEqual([blockedFolder(ROOT), false]);
  expect(ids(await loadBlocked(pod.fetch, ROOT, ME))).toEqual([BOB, CAROL]);
  // Twice is once, and nothing is written for it.
  const fetch = vi.fn(pod.fetch);
  await save({ block: [BOB], at: new Date() }, fetch);
  expect(fetch.mock.calls.every(([, init]) => (init?.method ?? "GET") === "GET")).toBe(true);
  expect(ids(await save({ unblock: BOB }))).toEqual([CAROL]);
  expect(ids(await save({ unblock: BOB }))).toEqual([CAROL]);
});

it("writes nothing when the folder can't be kept private, and seals it before the list", async () => {
  await expect(save({ block: [BOB] }, pod.fetch, shared)).rejects.toBeInstanceOf(
    PrivateContainerError,
  );
  expect(await exists(URL_)).toBe(false);
  let written = true;
  await save({ block: [BOB] }, pod.fetch, async () => {
    written = await exists(URL_);
  });
  expect(written).toBe(false);
});

it("reads a list at the old address, and moves it on the next write", async () => {
  await seedFormer(CAROL, BOB);
  expect(await loadBlocked(pod.fetch, ROOT, ME)).toMatchObject({ former: true });
  expect(ids(await loadBlocked(pod.fetch, ROOT, ME))).toEqual([BOB, CAROL]);
  expect(ids(await save({ unblock: BOB }))).toEqual([CAROL]);
  expect(await exists(FORMER)).toBe(false);
  expect(await loadBlocked(pod.fetch, ROOT, ME)).toEqual({
    people: [{ webId: CAROL, since: AT.toISOString() }],
    former: false,
  });
});

it("moves a record that has no date of its own under today's", async () => {
  const undated = new Store(
    [...addBlock(FORMER, new Store(), ME, CAROL, AT)].filter(
      ({ predicate }) => predicate.value !== `${AS}published`,
    ),
  );
  await saveChat(pod.fetch, ROOT, FORMER, undated, { ifNoneMatch: "*" });
  expect((await loadBlocked(pod.fetch, ROOT, ME)).people).toEqual([
    { webId: CAROL, since: undefined },
  ]);
  expect((await save({ block: [BOB] })).people).toContainEqual({
    webId: CAROL,
    since: AT.toISOString(),
  });
});

it("keeps the old list where it is while no private folder can be had, but still unblocks", async () => {
  await seedFormer(CAROL, BOB);
  await expect(save({ block: [ME] }, pod.fetch, shared)).rejects.toBeInstanceOf(
    PrivateContainerError,
  );
  expect(await save({ unblock: BOB }, pod.fetch, shared)).toMatchObject({ former: true });
  expect(ids(await loadBlocked(pod.fetch, ROOT, ME))).toEqual([CAROL]);
  expect(await exists(URL_)).toBe(false);
  // Someone in neither list: nothing to write.
  expect(ids(await save({ unblock: BOB }, pod.fetch, shared))).toEqual([CAROL]);
  // And in the folder itself, once others can read it.
  await save({ block: [BOB] });
  expect(await save({ unblock: BOB }, pod.fetch, shared)).toMatchObject({ former: false });
  expect(ids(await loadBlocked(pod.fetch, ROOT, ME))).toEqual([CAROL]);
});

it("says so when the old copy could not be deleted, and never brings somebody back", async () => {
  await seedFormer(CAROL);
  const stuck: typeof globalThis.fetch = async (input, init) =>
    init?.method === "DELETE" ? new Response(null, { status: 500 }) : pod.fetch(input, init);
  expect(await save({ block: [BOB] }, stuck)).toMatchObject({ former: true });
  expect(ids(await loadBlocked(pod.fetch, ROOT, ME))).toEqual([BOB, CAROL]);
  await expect(save({ unblock: CAROL }, stuck)).rejects.toMatchObject({ status: 500 });
  // Gone already is as good as deleted.
  const gone: typeof globalThis.fetch = async (input, init) => {
    const response = await pod.fetch(input, init);
    return init?.method === "DELETE" ? new Response(null, { status: 404 }) : response;
  };
  expect(await save({ unblock: CAROL }, gone)).toMatchObject({ former: false });
  expect(ids(await loadBlocked(pod.fetch, ROOT, ME))).toEqual([BOB]);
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
  await save({ block: [CAROL] });
  let races = 1;
  const racing: typeof globalThis.fetch = async (input, init) => {
    if (init?.method === "PUT" && races-- > 0) return new Response(null, { status: 412 });
    return pod.fetch(input, init);
  };
  expect(ids(await save({ block: [BOB] }, racing))).toHaveLength(2);
  races = 5;
  await expect(save({ unblock: BOB }, racing)).rejects.toBeInstanceOf(ChatIoError);
  // Anything but "not there yet" is a failure, never an empty list.
  const refused: typeof globalThis.fetch = async () => new Response(null, { status: 403 });
  await expect(loadBlocked(refused, ROOT, ME)).rejects.toMatchObject({ status: 403 });
});

it("leaves blocked people out of unread counts, previews, reactions and search", async () => {
  const me = new ChatClient(pod.fetch, ROOT, ME, pod.fetch, "Alice", false, undefined, "demo");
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
  me.setBlocked(new Set((await me.blockedPeople()).people.map(({ webId }) => webId)));
  expect(await look()).toEqual({
    unread: 0,
    latest: "Something of mine",
    reactions: 0,
    found: 1,
    newest: undefined,
  });
  // Whoever asks for the newest message itself still learns there is one.
  expect((await me.latestMessage(room.url, { withBlocked: true }))?.content).toBe("Something rude");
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

it("never delivers a report into the sender's own storage", async () => {
  // The recipient's profile is theirs to write, so it could name a folder of Alice's.
  const Runner = "https://8.8.4.4/profile/card#me";
  const network = vi.fn<typeof globalThis.fetch>(async (input) =>
    String(input).startsWith("https://8.8.4.4/")
      ? new Response(`<${Runner}> <http://www.w3.org/ns/ldp#inbox> <${ROOT}public/>.`, {
          headers: { "content-type": "text/turtle" },
        })
      : new Response(null, { status: 201 }),
  );
  const me = new ChatClient(network, ROOT, ME, network, "Alice");
  expect(await me.report(Runner, REPORT)).toBe(false);
  expect(network.mock.calls.filter(([, init]) => init?.method === "POST")).toEqual([]);
});
