// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
import { parseRdf } from "@jeswr/fetch-rdf";
import { expect, it } from "vitest";
import { longChatToCanonical, parseLongChat, serializeLongChat } from "./reconcile.js";

const day = "https://alice.example/Orchard/2026/12/30/chat.ttl";
const room = "https://alice.example/Orchard/index.ttl#this";
const root = `${day}#Msg1798672553096`;
const reply = `${day}#Msg1798672571644`;
// From mashlib 3.1.2, chat-pane 4.1.0 and solid-ui 5.1.0. Proofs and actions omitted.
const body = `@prefix sioc: <http://rdfs.org/sioc/ns#>.
@prefix wf: <http://www.w3.org/2005/01/wf/flow#>.
@prefix dct: <http://purl.org/dc/terms/>.
@prefix foaf: <http://xmlns.com/foaf/0.1/>.
@prefix xsd: <http://www.w3.org/2001/XMLSchema#>.
<../../../index.ttl#this> wf:message <#Msg1798672553096>, <#Msg1798672571644>.
<#Msg1798672553096> sioc:content "Apple blossom";
    dct:created "2026-12-30T23:15:53Z"^^xsd:dateTime;
    foaf:maker <../../../../profile/card#me>;
    sioc:has_reply <#Msg1798672553096-thread>;
    dct:isReplacedBy <#Msg1798672589448>.
<#Msg1798672571644> sioc:content "A reply from Alice";
    dct:created "2026-12-30T23:16:11Z"^^xsd:dateTime;
    foaf:maker <../../../../profile/card#me>.
<#Msg1798672553096-thread> a sioc:Thread; sioc:has_member <#Msg1798672571644>.
<#Msg1798672589448> sioc:content "Apple blossom in spring";
    sioc:has_reply <#Msg1798672553096-thread>.`;

it("reads untyped room links and thread membership without changing the day", async () => {
  const graph = await parseRdf(body, "text/turtle", { baseIRI: day });
  const before = [...graph];
  expect(longChatToCanonical(graph, root)).toMatchObject({
    room,
    content: "Apple blossom",
    author: "https://alice.example/profile/card#me",
    published: "2026-12-30T23:15:53.000Z",
    replacedBy: `${day}#Msg1798672589448`,
  });
  expect(longChatToCanonical(graph, reply)).toMatchObject({
    room,
    content: "A reply from Alice",
    inReplyTo: root,
  });
  expect(longChatToCanonical(graph, `${day}#Msg1798672589448`)).toBeUndefined();
  expect([...graph]).toEqual(before);
});

it("recognises a reply on a later day from the SolidOS thread address only in that chat", async () => {
  const next = day.replace("/30/", "/31/");
  const later = (thread: string) =>
    parseLongChat(
      next,
      `<${room}> <http://www.w3.org/2005/01/wf/flow#message> <#Msg1>.
       <#Msg1> <http://rdfs.org/sioc/ns#content> "Later".
       <${thread}> <http://rdfs.org/sioc/ns#has_member> <#Msg1>.`,
      "text/turtle",
      `${next}#Msg1`,
    );
  expect((await later(`${root}-thread`))?.inReplyTo).toBe(root);
  for (const thread of [`${root}-other`, `${root.replace("Orchard", "Another")}-thread`, "urn:bad"])
    expect(await later(thread)).toEqual({
      id: `${next}#Msg1`,
      room,
      content: "Later",
      mediaType: "text/plain",
    });
});

it("keeps legacy direct replies and rejects untrusted or empty message links", async () => {
  const parse = (extra: string) =>
    parseLongChat(day, `${body}\n${extra}`, "text/turtle", `${day}#Msg2`);
  expect(
    (await parse(`<#Msg2> a sioc:Note. <#Msg1798672553096> sioc:has_reply <#Msg2>.`))?.inReplyTo,
  ).toBe(root);
  expect(await parse(`<urn:bad> wf:message <#Msg2>. <#Msg2> sioc:content "Text".`)).toBeUndefined();
  expect(await parse(`<${room}> wf:message <#Msg2>.`)).toBeUndefined();
  expect(
    await parse(`<${room}> wf:message <#Msg2>. <#Msg2> a sioc:Thread; sioc:content "Text".`),
  ).toBeUndefined();
});

it("links a new day entry to the named SolidOS room and keeps standalone resources separate", async () => {
  const write = async (channel: string, id: string) => {
    const ttl = await serializeLongChat(
      { room: channel, content: "Apple", mediaType: "text/plain" },
      id,
    );
    return parseLongChat(day, ttl, "text/turtle", id);
  };
  expect(await write(room, root)).toMatchObject({ room, content: "Apple" });
  expect((await write(room, "https://alice.example/Orchard/msg.ttl#it"))?.room).toBeUndefined();
  expect((await write(room.replace("Orchard", "Other"), root))?.room).toBeUndefined();
  expect((await write("urn:room", root))?.room).toBeUndefined();
});
