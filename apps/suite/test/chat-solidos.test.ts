// AUTHORED-BY Claude Opus 5.5
import { expect, it } from "vitest";
import { ChatClient } from "../src/apps/chat/lib/client";
import {
  loadMessages,
  parseChat,
  readMessages,
  readRoom,
  readRoomLayout,
  roomIndex,
  sendMessage,
  solidOsDay,
  uploadAttachment,
} from "../src/apps/chat/lib/model";
import { createDemoPod } from "../src/lib/demo-pod/pod";

// A chat made in SolidOS (solid-ui LongChat): `index.ttl#this`, days in yyyy/mm/dd/chat.ttl,
// messages linked by wf:message without a type. Wire-shape fixture, as solid-ui's
// `ChatChannel.updateMessage` writes it: an edit is a new, unlinked message R in the original's
// document with `mostRecentVersion(old) dct:isReplacedBy R`; a delete is the same with
// `R schema:dateDeleted`. Neither writes `dct:replaces`.
const ROOT = "https://alice.example/";
const ALICE = `${ROOT}profile/card#me`;
const BOB = "https://bob.example/profile/card#me";
const CHAT = `${ROOT}public/chat/`;
const AT = new Date("2026-12-09T10:00:00Z");
const turtle = { "content-type": "text/turtle" };
const INDEX = `@prefix mee: <http://www.w3.org/ns/pim/meeting#>.
@prefix dc: <http://purl.org/dc/elements/1.1/>.
@prefix xsd: <http://www.w3.org/2001/XMLSchema#>.
<#this> a mee:LongChat; dc:author <${ALICE}>; dc:created "2026-12-01T09:00:00Z"^^xsd:dateTime;
  dc:title "Solid chat".`;
const PREFIXES = `@prefix sioc: <http://rdfs.org/sioc/ns#>.
@prefix dct: <http://purl.org/dc/terms/>.
@prefix foaf: <http://xmlns.com/foaf/0.1/>.
@prefix xsd: <http://www.w3.org/2001/XMLSchema#>.
`;
const DAY = `@prefix sioc: <http://rdfs.org/sioc/ns#>.
@prefix dct: <http://purl.org/dc/terms/>.
@prefix foaf: <http://xmlns.com/foaf/0.1/>.
@prefix flow: <http://www.w3.org/2005/01/wf/flow#>.
@prefix schema: <http://schema.org/>.
@prefix xsd: <http://www.w3.org/2001/XMLSchema#>.
<../../../index.ttl#this> flow:message <#Msg1>, <#Msg2>, <#Msg5>.
<#Msg1> sioc:content "Hello from SolidOS"; dct:created "2026-12-09T09:00:00Z"^^xsd:dateTime;
  foaf:maker <${ALICE}>.
<#Msg2> sioc:content "Frist"; dct:created "2026-12-09T09:01:00Z"^^xsd:dateTime;
  foaf:maker <${BOB}>; dct:isReplacedBy <#Msg3>.
<#Msg3> sioc:content "Firts"; dct:created "2026-12-09T09:02:00Z"^^xsd:dateTime;
  foaf:maker <${BOB}>; dct:isReplacedBy <#Msg4>.
<#Msg4> sioc:content "First"; dct:created "2026-12-09T09:03:00Z"^^xsd:dateTime;
  foaf:maker <${BOB}>.
<#Msg5> sioc:content "Oops, wrong chat"; dct:created "2026-12-09T09:04:00Z"^^xsd:dateTime;
  foaf:maker <${ALICE}>; dct:isReplacedBy <#Msg6>.
<#Msg6> sioc:content "(message deleted)"; dct:created "2026-12-09T09:05:00Z"^^xsd:dateTime;
  foaf:maker <${ALICE}>; schema:dateDeleted "2026-12-09T09:05:00Z"^^xsd:dateTime.`;

async function seed() {
  const pod = createDemoPod({ root: ROOT });
  await pod.fetch(roomIndex(CHAT), { method: "PUT", headers: turtle, body: INDEX });
  await pod.fetch(`${CHAT}2026/12/09/chat.ttl`, { method: "PUT", headers: turtle, body: DAY });
  return pod;
}

it("reads a SolidOS chat's descriptor from #this with Dublin Core terms", async () => {
  const room = readRoom(CHAT, await parseChat(INDEX, roomIndex(CHAT)));
  expect(room).toEqual({
    id: `${roomIndex(CHAT)}#this`,
    name: "Solid chat",
    creator: ALICE,
    created: "2026-12-01T09:00:00.000Z",
    members: [ALICE],
    solidOs: true,
  });
  // dcterms fallbacks, and a chat without an author or title.
  const terms = await parseChat(
    `<#this> a <http://www.w3.org/ns/pim/meeting#LongChat>; <http://purl.org/dc/terms/creator> <${BOB}>;
      <http://purl.org/dc/terms/title> "Terms"; <http://purl.org/dc/terms/created> "2026-12-02T00:00:00Z".`,
    roomIndex(CHAT),
  );
  expect(readRoom(CHAT, terms)).toMatchObject({
    name: "Terms",
    creator: BOB,
    created: "2026-12-02T00:00:00.000Z",
    members: [BOB],
  });
  const bare = await parseChat(
    "<#this> a <http://www.w3.org/ns/pim/meeting#LongChat>.",
    roomIndex(CHAT),
  );
  expect(readRoom(CHAT, bare)).toMatchObject({ name: "", creator: undefined, members: [] });
  expect(
    readRoom(CHAT, await parseChat("<#this> a <https://example.org/Other>.", roomIndex(CHAT))),
  ).toBeUndefined();
  expect(await readRoomLayout(CHAT, await parseChat(INDEX, roomIndex(CHAT)))).toMatchObject({
    solidOs: true,
  });
});

it("reads untyped messages linked by wf:message and shows only the latest edit", async () => {
  const day = `${CHAT}2026/12/09/chat.ttl`;
  const messages = readMessages(await parseChat(DAY, day), { solidOs: true });
  // Edits are followed to the newest version, shown in place of the original; a delete done
  // as a replacement marks the original deleted.
  expect(
    messages.map(({ id, content, author, published, updated, deletedAt }) => ({
      id: id.split("#")[1],
      content,
      author,
      published,
      updated,
      deletedAt,
    })),
  ).toEqual([
    {
      id: "Msg1",
      content: "Hello from SolidOS",
      author: ALICE,
      published: "2026-12-09T09:00:00.000Z",
      updated: undefined,
      deletedAt: undefined,
    },
    {
      id: "Msg2",
      content: "First",
      author: BOB,
      published: "2026-12-09T09:01:00.000Z",
      updated: "2026-12-09T09:03:00.000Z",
      deletedAt: undefined,
    },
    {
      id: "Msg5",
      content: "(message deleted)",
      author: ALICE,
      published: "2026-12-09T09:04:00.000Z",
      updated: "2026-12-09T09:05:00.000Z",
      deletedAt: "2026-12-09T09:05:00.000Z",
    },
  ]);
  // A linked message that already has a type keeps it; a literal link is not a message.
  const typed = await parseChat(
    `<#this> <http://www.w3.org/2005/01/wf/flow#message> <#Typed>, "text".
     <#Typed> a <http://rdfs.org/sioc/ns#Note>; <http://rdfs.org/sioc/ns#content> "Typed".`,
    day,
  );
  expect(readMessages(typed).map((message) => message.content)).toEqual(["Typed"]);
});

it("ignores a dct:isReplacedBy that does not come from the author's own SolidOS edit", async () => {
  const day = `${CHAT}2026/12/09/chat.ttl`;
  const contents = async (body: string, solidOs = true) =>
    readMessages(await parseChat(`${PREFIXES}${body}`, day), solidOs ? { solidOs } : undefined)
      .map((message) => message.content)
      .sort();
  const victim = `<#Msg1> a sioc:Note; sioc:content "Alice's"; dct:created "2026-12-09T09:00:00Z"^^xsd:dateTime; foaf:maker <${ALICE}>`;
  // A third party (Bob) hides Alice's message with a replacement of his own. SolidOS cannot
  // verify foaf:maker, so only the same-maker, same-document check guards against this.
  expect(
    await contents(`${victim}; dct:isReplacedBy <#Bob>.
      <#Bob> a sioc:Note; sioc:content "Bob's"; foaf:maker <${BOB}>.`),
  ).toEqual(["Alice's", "Bob's"]);
  // A pointer at nothing.
  expect(await contents(`${victim}; dct:isReplacedBy <#Nothing>.`)).toEqual(["Alice's"]);
  // A replacement in another document, even by the same author.
  expect(
    await contents(`${victim}; dct:isReplacedBy <${CHAT}2026/12/10/chat.ttl#Msg2>.
      <${CHAT}2026/12/10/chat.ttl#Msg2> a sioc:Note; sioc:content "Elsewhere"; foaf:maker <${ALICE}>.`),
  ).toEqual(["Alice's", "Elsewhere"]);
  // A replacement without an author does not match an authored message, nor the reverse.
  expect(
    await contents(`<#Msg1> a sioc:Note; sioc:content "Anon"; dct:isReplacedBy <#Msg2>.
      <#Msg2> a sioc:Note; sioc:content "Signed"; foaf:maker <${ALICE}>.`),
  ).toEqual(["Anon", "Signed"]);
  expect(
    await contents(`${victim}; dct:isReplacedBy <#Msg2>.
      <#Msg2> a sioc:Note; sioc:content "Unsigned".`),
  ).toEqual(["Alice's", "Unsigned"]);
  // Outside a SolidOS chat (a v1 room, where every member can append) the pointer is never honoured.
  const valid = `${victim}; dct:isReplacedBy <#Msg2>.
    <#Msg2> a sioc:Note; sioc:content "Edited"; foaf:maker <${ALICE}>.`;
  expect(await contents(valid, false)).toEqual(["Alice's", "Edited"]);
  // A typed or linked edit is shown once, in place of the original.
  expect(await contents(valid)).toEqual(["Edited"]);
  // A message claiming to be replaced by Alice's cannot hide it: her text still shows.
  expect(
    await contents(`${victim}.
      <#Forged> a sioc:Note; sioc:content "Forged"; foaf:maker <${ALICE}>; dct:isReplacedBy <#Msg1>.`),
  ).toEqual(["Alice's"]);
  // A third party links two of Alice's real messages (both linked by the chat) with
  // dct:isReplacedBy: solid-ui never links an edit, so both stay visible as written.
  expect(
    await contents(`<#this> <http://www.w3.org/2005/01/wf/flow#message> <#Msg1>, <#Msg2>.
      ${victim}.
      <#Msg2> a sioc:Note; sioc:content "Alice's second"; foaf:maker <${ALICE}>.
      <#Msg1> dct:isReplacedBy <#Msg2>.`),
  ).toEqual(["Alice's", "Alice's second"]);
});

it("follows a SolidOS edit chain with a bound and a cycle guard", async () => {
  const day = `${CHAT}2026/12/09/chat.ttl`;
  const read = async (body: string) =>
    readMessages(
      await parseChat(`@prefix schema: <http://schema.org/>.\n${PREFIXES}${body}`, day),
      {
        solidOs: true,
      },
    ).map(({ content, deletedAt }) => [content, deletedAt !== undefined]);
  const note = (id: string, content: string, next?: string, extra = "") =>
    `<#${id}> sioc:content "${content}"; foaf:maker <${ALICE}>${next ? `; dct:isReplacedBy <#${next}>` : ""}${extra}.\n`;
  const linked = (...ids: string[]) =>
    `<#this> <http://www.w3.org/2005/01/wf/flow#message> ${ids.map((id) => `<#${id}>`).join(", ")}.\n`;
  // A delete revoked by a later version that is not deleted.
  expect(
    await read(
      linked("A") +
        note("A", "Hi", "B") +
        note("B", "(message deleted)", "C", '; schema:dateDeleted "2026-12-09T09:05:00Z"') +
        note("C", "Hi again"),
    ),
  ).toEqual([["Hi again", false]]);
  // A message deleted in place keeps its deletion.
  expect(
    await read(
      linked("A") + note("A", "Gone", undefined, '; schema:dateDeleted "2026-12-09T09:05:00Z"'),
    ),
  ).toEqual([["Gone", true]]);
  // The chain stops at the first version by someone else.
  expect(
    await read(
      `${linked("A") + note("A", "One", "B") + note("B", "Two", "C")}<#C> sioc:content "Three"; foaf:maker <${BOB}>.`,
    ),
  ).toEqual([["Two", false]]);
  // Two linked messages that replace each other are shown as written.
  expect(await read(linked("A", "B") + note("A", "One", "B") + note("B", "Two", "A"))).toEqual([
    ["One", false],
    ["Two", false],
  ]);
  // Two unlinked typed messages that replace each other are also shown as written.
  const typedNote = (id: string, content: string, next: string) =>
    `<#${id}> a sioc:Note; sioc:content "${content}"; foaf:maker <${ALICE}>; dct:isReplacedBy <#${next}>.\n`;
  expect(await read(typedNote("A", "One", "B") + typedNote("B", "Two", "A"))).toEqual([
    ["One", false],
    ["Two", false],
  ]);
  // A loop after the first edit ends the chain there.
  expect(await read(linked("A") + note("A", "One", "B") + note("B", "Two", "A"))).toEqual([
    ["Two", false],
  ]);
  // A version without text shows as empty.
  expect(await read(`${linked("A") + note("A", "One", "B")}<#B> foaf:maker <${ALICE}>.`)).toEqual([
    ["", false],
  ]);
  // A chain longer than the bound shows the last version within it.
  const versions = Array.from({ length: 60 }, (_, index) =>
    note(`V${index}`, `v${index}`, index < 59 ? `V${index + 1}` : undefined),
  );
  expect(await read(linked("V0") + versions.join(""))).toEqual([["v50", false]]);
});

it("loads a SolidOS chat's days from yyyy/mm/dd/chat.ttl, and never writes to it", async () => {
  const pod = await seed();
  const page = await loadMessages(pod.fetch, CHAT, AT, AT, 1, { reader: ALICE });
  expect(page.messages.map((message) => message.content)).toEqual([
    "Hello from SolidOS",
    "First",
    "(message deleted)",
  ]);
  await expect(
    sendMessage(pod.fetch, CHAT, { id: "x", author: ALICE, content: "Hi", at: AT }),
  ).rejects.toMatchObject({ code: "read-only" });
  const file = Object.assign(new Blob(["x"]), { name: "a.txt" });
  await expect(uploadAttachment(pod.fetch, CHAT, ALICE, file)).rejects.toMatchObject({
    code: "read-only",
  });
  expect(solidOsDay(`${CHAT}2026/12/09.ttl`)).toBe(`${CHAT}2026/12/09/chat.ttl`);
  expect(() => solidOsDay(`${CHAT}index.ttl`)).toThrow();
});

it("opens a SolidOS chat through the client as a read-only room", async () => {
  const pod = await seed();
  const client = new ChatClient(pod.fetch, ROOT, ALICE);
  const room = await client.room(CHAT);
  expect(room).toMatchObject({ name: "Solid chat", solidOs: true, isDirect: false });
  const page = await client.messages(CHAT, { before: AT, days: 1, since: AT });
  expect(page.messages.map(({ content, edited, deleted }) => [content, edited, deleted])).toEqual([
    ["Hello from SolidOS", false, false],
    ["First", true, false],
    ["Message deleted", false, true],
  ]);
  await expect(client.react(CHAT, page.messages[0]?.id as string, "👍")).rejects.toThrow();
});
