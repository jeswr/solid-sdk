// AUTHORED-BY Claude Opus 5.5
import { afterEach, expect, it, vi } from "vitest";
import {
  ChatClient,
  findSolidOsChats,
  MAX_SOLIDOS_CHATS,
  solidOsRoom,
} from "../src/apps/chat/lib/client";
import { roomIndex } from "../src/apps/chat/lib/model";
import { createDemoPod } from "../src/lib/demo-pod/pod";

// Listing SolidOS chats that live outside chat/rooms/ through the owner's type index. The
// registrations are pod data, so untrusted: only an in-pod `<folder>/index.ttl#this` that reads
// as a SolidOS chat is listed, and nothing is ever written.
const ROOT = "https://alice.example/";
const ALICE = `${ROOT}profile/card#me`;
const CHAT = `${ROOT}public/chat/`;
const OTHER = `${ROOT}notes/team-chat/`;
const turtle = { "content-type": "text/turtle" };
const LONG_CHAT_INDEX = (title: string) => `@prefix mee: <http://www.w3.org/ns/pim/meeting#>.
@prefix dc: <http://purl.org/dc/elements/1.1/>.
<#this> a mee:LongChat; dc:author <${ALICE}>; dc:title "${title}".`;
const PROFILE = `@prefix solid: <http://www.w3.org/ns/solid/terms#>.
@prefix pim: <http://www.w3.org/ns/pim/space#>.
<#me> pim:storage <${ROOT}>;
  solid:publicTypeIndex <${ROOT}settings/publicTypeIndex.ttl>;
  solid:privateTypeIndex <${ROOT}settings/privateTypeIndex.ttl>.`;
const registration = (name: string, predicate: "instance" | "instanceContainer", target: string) =>
  `<#${name}> a solid:TypeRegistration; solid:forClass mee:LongChat; solid:${predicate} <${target}>.`;
const typeIndex = (
  ...registrations: string[]
) => `@prefix solid: <http://www.w3.org/ns/solid/terms#>.
@prefix mee: <http://www.w3.org/ns/pim/meeting#>.
<> a solid:TypeIndex.
${registrations.join("\n")}`;
afterEach(() => vi.restoreAllMocks());

async function seed(publicIndex: string, privateIndex = typeIndex()) {
  const pod = createDemoPod({ root: ROOT });
  const put = (url: string, body: string) =>
    pod.fetch(url, { method: "PUT", headers: turtle, body });
  await put(`${ROOT}profile/card`, PROFILE);
  await put(`${ROOT}settings/publicTypeIndex.ttl`, publicIndex);
  await put(`${ROOT}settings/privateTypeIndex.ttl`, privateIndex);
  await put(roomIndex(CHAT), LONG_CHAT_INDEX("Solid chat"));
  await put(roomIndex(OTHER), LONG_CHAT_INDEX("Team"));
  return pod;
}

it("lists the SolidOS chats the type index registers, as read-only rooms", async () => {
  const pod = await seed(
    typeIndex(
      registration("a", "instance", `${roomIndex(CHAT)}#this`),
      // Untrusted registrations: another pod, another fragment, a query, a non-index document,
      // the pod root, a container to crawl, and a folder with no chat in it.
      registration("b", "instance", "https://evil.example/chat/index.ttl#this"),
      registration("c", "instance", `${roomIndex(CHAT)}#other`),
      registration("d", "instance", `${roomIndex(CHAT)}?x=1#this`),
      registration("e", "instance", `${CHAT}chat.ttl#this`),
      registration("f", "instance", `${ROOT}index.ttl#this`),
      registration("g", "instanceContainer", `${ROOT}chats/`),
      registration("h", "instance", `${ROOT}missing/index.ttl#this`),
    ),
    typeIndex(
      registration("p", "instance", `${roomIndex(OTHER)}#this`),
      registration("q", "instance", `${roomIndex(CHAT)}#this`),
    ),
  );
  const writes: string[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const method = init?.method ?? "GET";
    if (!["GET", "HEAD", "OPTIONS"].includes(method)) writes.push(`${method} ${String(input)}`);
    return pod.fetch(input, init);
  };
  const client = new ChatClient(fetch, ROOT, ALICE);
  const rooms = await client.solidOsChats();
  expect(rooms.map((room) => [room.url, room.name, room.solidOs]).sort()).toEqual(
    [
      [CHAT, "Solid chat", true],
      [OTHER, "Team", true],
    ].sort(),
  );
  expect(writes).toEqual([]);
});

it("leaves out a registered folder that is not a SolidOS chat", async () => {
  const pod = await seed(
    typeIndex(registration("a", "instance", `${ROOT}chat/rooms/x/index.ttl#this`)),
  );
  const client = new ChatClient(pod.fetch, ROOT, ALICE);
  await client.createRoom({ name: "X", members: [] });
  const created = (await client.joinedRooms())[0];
  expect(created && "name" in created && created.name).toBe("X");
  const urls = await findSolidOsChats(pod.fetch, ROOT, ALICE);
  expect(urls).toEqual([`${ROOT}chat/rooms/x/`]);
  expect(await client.solidOsChats()).toEqual([]);
});

it("finds nothing when the profile is outside the pod, and honours cancellation", async () => {
  const pod = await seed(typeIndex(registration("a", "instance", `${roomIndex(CHAT)}#this`)));
  expect(await findSolidOsChats(pod.fetch, ROOT, "https://elsewhere.example/card#me")).toEqual([]);
  expect(await findSolidOsChats(pod.fetch, ROOT, ALICE, new AbortController().signal)).toEqual([
    CHAT,
  ]);
  const controller = new AbortController();
  controller.abort();
  await expect(
    new ChatClient(pod.fetch, ROOT, ALICE).solidOsChats({ signal: controller.signal }),
  ).rejects.toMatchObject({ name: "AbortError" });
  // Any other failure of the index read is the caller's to show (or ignore).
  const broken: typeof globalThis.fetch = async (input, init) =>
    String(input).includes("TypeIndex")
      ? new Response(null, { status: 500 })
      : pod.fetch(input, init);
  await expect(findSolidOsChats(broken, ROOT, ALICE)).rejects.toThrow();
});

it("caps the chats one discovery lists", async () => {
  const many = Array.from({ length: MAX_SOLIDOS_CHATS + 5 }, (_, index) =>
    registration(`r${index}`, "instance", `${ROOT}c${index}/index.ttl#this`),
  );
  const pod = await seed(typeIndex(...many));
  expect(await findSolidOsChats(pod.fetch, ROOT, ALICE)).toHaveLength(MAX_SOLIDOS_CHATS);
});

it("maps only an in-pod index.ttl#this to its room folder", () => {
  expect(solidOsRoom(ROOT, `${roomIndex(CHAT)}#this`)).toBe(CHAT);
  expect(solidOsRoom(ROOT, `${ROOT}index.ttl#this`)).toBeUndefined();
  expect(solidOsRoom(ROOT, "not a url")).toBeUndefined();
  expect(solidOsRoom(ROOT, "https://evil.example/c/index.ttl#this")).toBeUndefined();
  expect(solidOsRoom(ROOT, `${ROOT}a/../b/index.ttl#this`)).toBe(`${ROOT}b/`);
});

// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
// Captured in mashlib 3.1.2 (chat-pane 4.1.0, solid-ui 5.1.0) on CSS 7.
// Settings > private link adds no rdf:type to the registration.
it("reads the private link SolidOS actually saves, without adding a type on the pod", async () => {
  const index = `@prefix solid: <http://www.w3.org/ns/solid/terms#>.

<> a solid:TypeIndex, solid:UnlistedDocument.
<#id1798672589743> solid:instance <../Orchard/index.ttl#this>;
    solid:forClass <http://www.w3.org/ns/pim/meeting#LongChat>.
`;
  const pod = await seed(typeIndex(), index);
  const orchard = `${ROOT}Orchard/`;
  await pod.fetch(roomIndex(orchard), {
    method: "PUT",
    headers: turtle,
    body: LONG_CHAT_INDEX("Orchard"),
  });
  expect((await new ChatClient(pod.fetch, ROOT, ALICE).solidOsChats()).map((r) => r.url)).toEqual([
    orchard,
  ]);
  expect(await (await pod.fetch(`${ROOT}settings/privateTypeIndex.ttl`)).text()).toBe(index);
});

it("can discover a pod under a path and confines all subsequent reads to it", async () => {
  const root = "https://css.example/alice/";
  const me = `${root}profile/card#me`;
  const pod = createDemoPod({ root });
  const chat = `${root}Orchard/`;
  const put = (url: string, body: string) =>
    pod.fetch(root + url, { method: "PUT", headers: turtle, body });
  await put(
    "profile/card",
    `<#me> <http://www.w3.org/ns/pim/space#preferencesFile> <../settings/prefs.ttl>.`,
  );
  await put(
    "settings/prefs.ttl",
    `<${me}> <http://www.w3.org/ns/solid/terms#privateTypeIndex> <private.ttl>, </bob/index.ttl>.`,
  );
  await put(
    "settings/private.ttl",
    typeIndex(
      registration("typed", "instance", `${roomIndex(chat)}#this`),
      `<#other> solid:forClass mee:LongChat; solid:instance </bob/secret/index.ttl#this>.`,
    ),
  );
  await put("Orchard/index.ttl", LONG_CHAT_INDEX("Orchard"));
  const outside: string[] = [];
  const fetch: typeof pod.fetch = async (input, init) => {
    if (!String(input).startsWith(root)) outside.push(String(input));
    return pod.fetch(input, init);
  };
  expect((await new ChatClient(fetch, root, me).solidOsChats()).map((r) => r.url)).toEqual([chat]);
  expect(outside).toEqual(["https://css.example/.well-known/solid"]);
});

// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
it("offers links in other pods separately without loading any of them", async () => {
  const other = "https://bob.example/Orchard/";
  const shared = "https://carol.example/chat/rooms/team/";
  const foreign = (url: string) => `${url}index.ttl#this`;
  const pod = await seed(
    typeIndex(
      registration("mine", "instance", foreign(CHAT)),
      registration("elsewhere", "instance", foreign(other)),
      registration("root", "instance", "https://bob.example/index.ttl#this"),
      '<#literal> solid:forClass mee:LongChat; solid:instance "a link".',
      registration("file", "instance", "file:///chat/index.ttl#this"),
      registration("folder", "instanceContainer", foreign(other)),
      registration("other", "instance", "https://bob.example/else/index.ttl#it"),
      registration("query", "instance", "https://bob.example/r/?u=/index.ttl#this"),
      registration("tooLong", "instance", foreign(`https://bob.example/${"a".repeat(2000)}/`)),
      registration("notChat", "instance", foreign("https://bob.example/doc/")).replace(
        "TypeRegistration",
        "Other",
      ),
    ),
    typeIndex(
      registration("duplicate", "instance", foreign(other)),
      // solid-ui 5.1.0 registrationControl writes just these two statements.
      `<#id1798677114755> solid:instance <${foreign(shared)}>; solid:forClass mee:LongChat.`,
    ),
  );
  const fetch = vi.fn(pod.fetch);
  const client = new ChatClient(fetch, ROOT, ALICE);
  const links = await client.solidOsChats({ includeShared: true });
  expect(links[0]).toMatchObject({ name: "Solid chat", url: CHAT });
  expect(
    links
      .slice(1)
      .map((room) => room.url)
      .sort(),
  ).toEqual([other, shared]);
  for (const room of links.slice(1)) {
    expect(room).toMatchObject({ remote: true, solidOs: true, members: [], isDirect: false });
    expect(client.knownRoom(room.url)).toBeUndefined();
    await expect(client.room(room.url)).rejects.toMatchObject({ code: "closed" });
  }
  expect(fetch.mock.calls.every(([target]) => String(target).startsWith(ROOT))).toBe(true);
  expect((await client.solidOsChats()).map((room) => room.url)).toEqual([CHAT]);
});
