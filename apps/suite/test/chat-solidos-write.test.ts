// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
import { readFileSync } from "node:fs";
import { DataFactory } from "n3";
import { expect, it, vi } from "vitest";
import { ChatClient } from "../src/apps/chat/lib/client";
import {
  ChatNode,
  loadChat,
  MAX_SOLIDOS_VERSIONS,
  NS,
  readDate,
  readRefs,
  readText,
  roomIndex,
  serializeChat,
  singleRef,
} from "../src/apps/chat/lib/model";
import { attachmentKind, attachmentLinks, joinAttachments } from "../src/apps/chat/lib/text";
import { createDemoPod } from "../src/lib/demo-pod/pod";

const ROOT = "https://alice.example/";
const ME = `${ROOT}profile/card#me`;
const ROOM = `${ROOT}Orchard/`;
const INDEX = roomIndex(ROOM);
const DAY = `${ROOM}2026/12/30/chat.ttl`;
const AT = new Date("2026-12-30T23:35:00Z");
const FIRST = `${DAY}#Msg1798672553096`;
const REPLY = `${DAY}#Msg1798672571644`;
const LAST = `${DAY}#Msg1798672589448`;
const DELETED = `${DAY}#Msg1798673119304`;
const headers = { "content-type": "text/turtle" };
const fixture = (name: string) =>
  readFileSync(new URL(`./chat-model/fixtures/solidos-${name}.ttl`, import.meta.url), "utf8");

async function setup(extra = "") {
  const pod = createDemoPod({ root: ROOT });
  const put = (url: string, body: string) => pod.fetch(url, { method: "PUT", headers, body });
  await put(INDEX, fixture("index"));
  await put(DAY, `${fixture("day")}\n${extra}`);
  const writes: {
    method: string;
    url: string;
    headers: Headers;
    body: BodyInit | null | undefined;
  }[] = [];
  const fetch: typeof pod.fetch = async (input, init) => {
    if (init?.method && !["HEAD", "GET"].includes(init.method))
      writes.push({
        method: init.method,
        url: String(input),
        headers: new Headers(init.headers),
        body: init.body,
      });
    return pod.fetch(input, init);
  };
  const client = new ChatClient(fetch, ROOT, ME);
  const graph = async (url = DAY) => (await loadChat(fetch, ROOM, url)).dataset;
  const page = async () => (await client.messages(ROOM, { days: 1, before: AT })).messages;
  return { pod, put, fetch, writes, client, graph, page };
}

it("posts to the actual SolidOS day only after joining and preserves all its statements", async () => {
  const { client, graph, page, writes, pod } = await setup(
    '<#other> <https://example.org/extra> "leave me".',
  );
  const before = await graph();
  expect(singleRef(before, FIRST, `${NS.DCT}isReplacedBy`)).toBe(LAST);
  expect((await page()).map(({ id, inReplyTo, deleted }) => [id, inReplyTo, deleted])).toEqual([
    [FIRST, undefined, false],
    [REPLY, FIRST, false],
    [DELETED, undefined, true],
  ]);
  const send = () => client.send(ROOM, "From Chat", { at: AT, id: "orchard" });
  await expect(send()).rejects.toMatchObject({ code: "read-only" });
  expect(writes).toEqual([]);
  await client.join(ROOM);
  writes.length = 0;
  await expect(client.send(ROOM, "Copy", { at: AT, forwarded: true })).rejects.toMatchObject({
    code: "read-only",
  });
  const message = await send();
  expect(message).toMatchObject({ id: `${DAY}#orchard`, content: "From Chat", author: ME });
  expect(writes.map(({ method, url }) => [method, url])).toEqual([["PATCH", DAY]]);
  expect(writes[0]?.headers.get("if-match")).toMatch(/^"/);
  expect(writes[0]?.body).not.toContain("leave me");
  const after = await graph();
  for (const quad of before) expect(after.has(quad)).toBe(true);
  expect(readRefs(after, `${INDEX}#this`, `${NS.WF}message`)).toContain(message.id);
  expect(readText(after, message.id, `${NS.SIOC}content`)).toBe("From Chat");
  expect(singleRef(after, message.id, `${NS.FOAF}maker`)).toBe(ME);
  expect(readDate(after, message.id, `${NS.DCT}created`)).toBe(AT.toISOString());
  expect(readText(after, message.id, "https://w3id.org/security#proofValue")).toBeUndefined();
  expect((await pod.fetch(`${ROOM}2026/12/30.ttl`)).status).toBe(404);
  expect((await page()).filter(({ id }) => id === message.id)).toHaveLength(1);
  await expect(send()).rejects.toMatchObject({ code: "duplicate", subject: message.id });
  await client.leave(ROOM);
  await expect(send()).rejects.toMatchObject({ code: "read-only" });
});

it("creates a missing UTC day and its folders without replacing concurrent work", async () => {
  const { fetch, writes, graph, client } = await setup();
  await client.join(ROOM);
  writes.length = 0;
  const day = `${ROOM}2027/01/01/chat.ttl`;
  const at = new Date("2026-12-31T23:59:00-01:00");
  const fresh = new ChatClient(fetch, ROOT, ME);
  const sent = await fresh.send(ROOM, "New year", { at });
  expect(
    writes.map(({ method, url, headers }) => [method, url, headers.get("if-none-match")]),
  ).toEqual(
    ["2027/", "2027/01/", "2027/01/01/", "2027/01/01/chat.ttl"].map((path) => [
      "PUT",
      ROOM + path,
      "*",
    ]),
  );
  expect(sent.id.startsWith(`${day}#`)).toBe(true);
  expect(readRefs(await graph(day), `${INDEX}#this`, `${NS.WF}message`)).toEqual([sent.id]);
});

it("adds each edit and deletion after the latest version, preserving proofs, threads and unknown data", async () => {
  const { client, graph, page, writes } = await setup(
    '<#Msg1798672589448> <https://example.org/note> "keep".',
  );
  await page();
  await expect(client.edit(ROOM, FIRST, "Preview")).rejects.toMatchObject({ code: "read-only" });
  await client.join(ROOM);
  writes.length = 0;
  const initial = await graph();
  await client.edit(ROOM, FIRST, "Edited here");
  const edited = await graph();
  const revision = singleRef(edited, LAST, `${NS.DCT}isReplacedBy`) as string;
  expect(revision).toMatch(/^https:.*chat\.ttl#Msg/);
  expect(readRefs(edited, revision, `${NS.SIOC}has_reply`)).toEqual([`${FIRST}-thread`]);
  expect(readRefs(edited, `${INDEX}#this`, `${NS.WF}message`)).not.toContain(revision);
  expect((await page()).find((m) => m.id === FIRST)).toMatchObject({
    edited: true,
    content: "Edited here",
  });
  for (const quad of initial) expect(edited.has(quad)).toBe(true);
  await client.remove(ROOM, FIRST);
  const removed = await graph();
  const tombstone = singleRef(removed, revision, `${NS.DCT}isReplacedBy`) as string;
  expect(readText(removed, tombstone, `${NS.SIOC}content`)).toBe("(message deleted)");
  expect(readDate(removed, tombstone, `${NS.SCHEMA}dateDeleted`)).toBeDefined();
  expect(readRefs(removed, tombstone, `${NS.SIOC}has_reply`)).toEqual([`${FIRST}-thread`]);
  for (const quad of edited) expect(removed.has(quad)).toBe(true);
  expect(writes).toHaveLength(2);
  expect(writes[1]?.body).toContain("<http://schema.org/dateDeleted>");
  for (const { method, url, headers, body } of writes) {
    expect([method, url]).toEqual(["PATCH", DAY]);
    expect(headers.get("if-match")).toMatch(/^"/);
    expect(body).not.toContain("proofValue");
  }
  expect((await page()).map((m) => [m.id, m.deleted])).toEqual([
    [FIRST, true],
    [REPLY, false],
    [DELETED, true],
  ]);
  await expect(client.edit(ROOM, FIRST, "Again")).rejects.toMatchObject({ code: "deleted" });
  await expect(client.remove(ROOM, DELETED)).rejects.toMatchObject({ code: "deleted" });
  await expect(client.edit(ROOM, REPLY, "   ")).rejects.toMatchObject({ code: "invalid-input" });
  expect(writes).toHaveLength(2);
});

it("checks the current room, target, author and edit chain again before writing", async () => {
  const { client, put, page, writes } = await setup();
  await client.join(ROOM);
  await page();
  writes.length = 0;
  const body = fixture("day");
  const tryEdit = () => client.edit(ROOM, FIRST, "No");
  for (const replacement of [
    body.replaceAll("../../../../profile/card#me", "https://bob.example/me"),
    body.replaceAll("index.ttl#this", "index.ttl#other"),
    `${body}\n<#Msg1798672589448> <${NS.AS}attributedTo> <https://bob.example/me>.`,
    `${body}\n<#Msg1798672553096> <${NS.DCT}isReplacedBy> <#missing>.`,
    `${body}\n<#Msg1798672589448> <${NS.DCT}isReplacedBy> <#Msg1798672553096>.`,
    body.replaceAll("<http://xmlns.com/foaf/0.1/maker>", "<https://example.org/wasMaker>"),
  ]) {
    await put(DAY, replacement);
    await expect(tryEdit()).rejects.toThrow();
  }
  await put(DAY, body);
  await put(INDEX, "");
  await expect(tryEdit()).rejects.toMatchObject({ code: "read-only" });
  const other = `${ROOT}Another/`;
  await client.join(other);
  writes.length = 0;
  await expect(client.remove(other, FIRST)).rejects.toThrow();
  expect(writes).toHaveLength(0);
});

it("does not overwrite a concurrent edit when the day changes after the read", async () => {
  const { client, fetch, graph } = await setup();
  await client.join(ROOM);
  const other = new ChatClient(
    async (input, init) => {
      if (init?.method === "PATCH") await client.edit(ROOM, FIRST, "First edit");
      return fetch(input, init);
    },
    ROOT,
    ME,
  );
  for (const reader of [client, other]) await reader.messages(ROOM, { days: 1, before: AT });
  await expect(other.edit(ROOM, FIRST, "Second edit")).rejects.toMatchObject({ status: 412 });
  expect(
    readText(
      await graph(),
      singleRef(await graph(), LAST, `${NS.DCT}isReplacedBy`) as string,
      `${NS.SIOC}content`,
    ),
  ).toBe("First edit");
});

it("will not save an edit beyond the last version the reader can show", async () => {
  const { client, graph, page, put, writes } = await setup(
    '<#other> <http://www.w3.org/2005/01/wf/flow#message> "bad link".',
  );
  const day = await graph();
  let previous = LAST;
  for (let i = 1; i < MAX_SOLIDOS_VERSIONS; i++) {
    const id = `${DAY}#v${i}`;
    new ChatNode(previous, day, DataFactory).setIri(`${NS.DCT}isReplacedBy`, id);
    const version = new ChatNode(id, day, DataFactory);
    version.setIri(`${NS.FOAF}maker`, ME);
    version.setText(`${NS.SIOC}content`, "Again");
    previous = id;
  }
  await put(DAY, await serializeChat(day));
  await client.join(ROOM);
  writes.length = 0;
  await page();
  await expect(client.remove(ROOM, FIRST)).rejects.toMatchObject({ code: "too-many" });
  expect(writes).toEqual([]);
});

it("reuses the SolidOS thread on an edited post and adds only a member and the new message", async () => {
  const { client, graph, writes, page } = await setup();
  await client.join(ROOM);
  const before = await graph();
  writes.length = 0;
  const sent = await client.send(ROOM, "Yes please", { at: AT, inReplyTo: FIRST });
  expect(sent.inReplyTo).toBe(FIRST);
  expect(writes.map(({ url, method }) => [url, method])).toEqual([[DAY, "PATCH"]]);
  const after = await graph();
  const thread = `${FIRST}-thread`;
  expect(readRefs(after, FIRST, `${NS.SIOC}has_reply`)).toEqual([thread]);
  expect(readRefs(after, thread, `${NS.SIOC}has_member`).sort()).toEqual([REPLY, sent.id].sort());
  for (const quad of before) expect(after.has(quad)).toBe(true);
  expect((await page()).find((m) => m.id === sent.id)?.inReplyTo).toBe(FIRST);
  for (const target of [
    DELETED,
    LAST,
    FIRST.replace("Orchard", "Other"),
    FIRST.replace("/chat.ttl", ".ttl"),
    FIRST.replace("/30/", "/31/../30/"),
  ])
    await expect(client.send(ROOM, "No", { at: AT, inReplyTo: target })).rejects.toThrow();
  expect(writes).toHaveLength(1);
});

it("links a later day's reply in both files and completes an interrupted link on retry", async () => {
  const { fetch, client, graph, writes } = await setup();
  await client.join(ROOM);
  const at = new Date("2026-12-31T10:00:00Z");
  const next = DAY.replace("/30/", "/31/");
  const parent = await client.send(ROOM, "Later?", { at: AT });
  const thread = `${parent.id}-thread`;
  const before = await graph();
  await client.edit(ROOM, parent.id, "Tomorrow?");
  const edited = singleRef(await graph(), parent.id, `${NS.DCT}isReplacedBy`) as string;
  let interrupt = true;
  const other = new ChatClient(
    async (input, init) => {
      if (interrupt && String(input) === DAY && init?.method === "PATCH") {
        interrupt = false;
        return new Response(null, { status: 503 });
      }
      return fetch(input, init);
    },
    ROOT,
    ME,
  );
  const id = "tomorrow";
  const send = () => other.send(ROOM, "Yes", { at, id, inReplyTo: parent.id });
  writes.length = 0;
  await expect(send()).rejects.toMatchObject({ status: 503 });
  const sent = await send();
  expect(sent.inReplyTo).toBe(parent.id);
  const root = await graph();
  for (const quad of before) expect(root.has(quad)).toBe(true);
  for (const message of [parent.id, edited])
    expect(singleRef(root, message, `${NS.SIOC}has_reply`)).toBe(thread);
  expect(singleRef(root, thread, `${NS.RDF}type`)).toBe(`${NS.SIOC}Thread`);
  for (const doc of [root, await graph(next)])
    expect(singleRef(doc, thread, `${NS.SIOC}has_member`)).toBe(sent.id);
  expect(writes.filter((w) => w.url === next)).toHaveLength(1);
  expect((await other.messages(ROOM, { before: at, days: 1 })).messages).toMatchObject([
    { id: sent.id, inReplyTo: parent.id },
  ]);
  await send();
  await expect(
    other.send(ROOM, "Different", { at, id, inReplyTo: parent.id }),
  ).rejects.toMatchObject({ code: "duplicate" });
  expect(writes.filter((w) => w.url === DAY)).toHaveLength(1);
});

it("never follows a thread link to another document or mixes room layouts", async () => {
  const { client, writes } = await setup(`
    <#Msg1798672571644> <${NS.SIOC}has_reply> <../other.ttl#thread>.
    <../other.ttl#thread> a <${NS.SIOC}Thread>.
  `);
  await client.join(ROOM);
  const plain = await client.createRoom({ name: "Plain", members: [] });
  writes.length = 0;
  await expect(client.send(ROOM, "No", { at: AT, inReplyTo: REPLY })).rejects.toThrow();
  await expect(
    client.send(plain.url, "No", { at: AT, inReplyTo: FIRST.replace(ROOM, plain.url) }),
  ).rejects.toThrow();
  expect(writes).toEqual([]);
});

const SOLID_ACTION = `${DAY}#id1798672562098`;
const SCHEMA = "http://schema.org/";
const BOB = "https://bob.example/profile#me";
const mentioned = `@prefix schema: <${SCHEMA}>.
<#fromBob> a schema:DisagreeAction; schema:agent <${BOB}>; schema:target <#Msg1798672589448>.
<#id1798672562098> <https://example.org/annotation> "keep".`;

it("shows SolidOS reactions on the original and on later versions, including a blocked person's filter", async () => {
  const { client, page } = await setup(`${mentioned}
    <../../../index.ttl#this> <${NS.WF}message> <#noText>, <./other.ttl#root>.
    <#noText> a <${NS.AS}Like>.
    <#noType> schema:target <#Msg1798672589448>; schema:agent <${ME}>.
    [] a schema:AgreeAction; schema:agent <${BOB}>; schema:target <#Msg1798672589448>.
    <#star> a schema:EndorseAction; schema:agent <${ME}>; schema:target <#Msg1798672589448>.
    <#heart> a <https://schema.org/LikeAction>; schema:agent <${ME}>; schema:target <#Msg1798672589448>.
    <#laugh> a schema:ReactAction; schema:agent <${BOB}>; schema:target <#Msg1798672589448>; <${NS.SIOC}content> "😂".
    <#conflict> a schema:AgreeAction; schema:agent <${ME}>, <${BOB}>; schema:target <#Msg1798672589448>.
    <#two> a schema:AgreeAction; schema:agent <${BOB}>; schema:target <#Msg1798672589448>, <#Msg1798672553096>.
    <#text> a schema:ReactAction; schema:agent <${BOB}>; schema:target <#Msg1798672589448>; <${NS.SIOC}content> "👍999".
    <#other> a schema:UnknownAction; schema:agent <${BOB}>; schema:target <#Msg1798672589448>.
    <./elsewhere#act> a schema:AgreeAction; schema:agent <${BOB}>; schema:target <#Msg1798672589448>.`);
  const reactions = async () => (await page()).find((message) => message.id === FIRST)?.reactions;
  expect(await reactions()).toEqual(
    expect.arrayContaining([
      { emoji: "👍", reactedByMe: true, count: 1, people: [ME] },
      { emoji: "👎", reactedByMe: false, count: 1, people: [BOB] },
      { emoji: "⭐️", reactedByMe: true, count: 1, people: [ME] },
      { emoji: "❤️", reactedByMe: true, count: 1, people: [ME] },
      { emoji: "😂", reactedByMe: false, count: 1, people: [BOB] },
    ]),
  );
  expect(await reactions()).toHaveLength(5);
  client.setBlocked(new Set([BOB]));
  expect(await reactions()).toHaveLength(3);
});

it("adds SolidOS actions in place and refuses to toggle on a preview, deletion or text", async () => {
  const { client, graph, page, writes } = await setup(mentioned);
  await expect(client.react(ROOM, FIRST, "❤️")).rejects.toMatchObject({ code: "read-only" });
  await client.join(ROOM);
  writes.length = 0;
  await expect(client.react(ROOM, FIRST, "no")).rejects.toMatchObject({ code: "invalid-input" });
  await expect(client.react(ROOM, DELETED, "👍")).rejects.toMatchObject({ code: "deleted" });
  expect(writes).toEqual([]);
  const before = await graph();
  await client.react(ROOM, FIRST, "❤️");
  await client.react(ROOM, FIRST, "🌻");
  expect(writes.map((w) => [w.method, w.url])).toEqual([
    ["PATCH", DAY],
    ["PATCH", DAY],
  ]);
  for (const { headers, body } of writes) {
    expect(headers.get("if-match")).toMatch(/^"/);
    expect(body).toContain(`<${SCHEMA}agent> <${ME}>`);
    expect(body).toContain(`<${SCHEMA}target> <${FIRST}>`);
    expect(body).not.toContain("DELETE");
  }
  expect(writes[0]?.body).toContain(`<${SCHEMA}LikeAction>`);
  expect(writes[1]?.body).toContain(`<${NS.SIOC}content> "\\U0001f33b"`);
  const after = await graph();
  const custom = [...after].find((q) => q.object.value === `${SCHEMA}ReactAction`);
  expect(readText(after, custom?.subject.value as string, `${NS.SIOC}content`)).toBe("🌻");
  for (const quad of before) expect(after.has(quad)).toBe(true);
  expect((await page())[0]?.reactions.map((r) => r.emoji).sort()).toEqual(
    ["👍", "👎", "❤️", "🌻"].sort(),
  );
});

it("takes back only our own action's target, keeping annotations and other people's reactions", async () => {
  const { fetch, client, graph, writes } = await setup(mentioned);
  await client.join(ROOM);
  writes.length = 0;
  // Demo pods only accept INSERT DATA. Check the exact conditional request sent to a Solid server.
  for (const emoji of ["👍", "👎"]) {
    const change = client.react(ROOM, FIRST, emoji);
    await expect(change).rejects.toMatchObject({ status: 422 });
    const request = writes.at(-1);
    expect(request?.method).toBe("PATCH");
    expect(request?.headers.get("if-match")).toMatch(/^"/);
    const body = String(request?.body);
    expect(body).toContain(`DELETE DATA {\n<${SOLID_ACTION}> <${SCHEMA}target> <${FIRST}> .\n\n}`);
    expect(body).not.toContain("annotation");
    expect(body).not.toContain("fromBob");
    expect(body.includes(`<${SCHEMA}DisagreeAction>`)).toBe(emoji === "👎");
  }
  const demo = new ChatClient(fetch, ROOT, ME, fetch, undefined, false, undefined, "demo");
  const before = await graph();
  await demo.react(ROOM, FIRST, "👎");
  const after = await graph();
  for (const quad of before) {
    const takenBack =
      quad.subject.value === SOLID_ACTION && quad.predicate.value === `${SCHEMA}target`;
    expect(after.has(quad)).toBe(!takenBack);
  }
  const reactions = async () =>
    (await demo.messages(ROOM, { days: 1, before: AT })).messages[0]?.reactions;
  expect(await reactions()).toEqual([
    { emoji: "👎", reactedByMe: true, count: 2, people: [ME, BOB] },
  ]);
  await demo.react(ROOM, FIRST, "👎");
  expect(await reactions()).toEqual([{ emoji: "👎", reactedByMe: false, count: 1, people: [BOB] }]);
});

it("lists pictures, files and camera images from SolidOS day folders, without walking unrelated folders", async () => {
  const { client, put } = await setup();
  const today = `${ROOM}2026/12/31/`;
  const picture = `${today}Pictures/Pear%20leaf.png`;
  const file = `${today}Files/Pear%20label.txt`;
  const camera = `${today}Image_1798675598032.png`;
  await put(`${today}chat.ttl`, fixture("media").replaceAll("http://localhost:3142/alice/", ROOT));
  for (const path of [
    picture,
    file,
    camera,
    `${today}Other/private.png`,
    `${today}Files/More/note.txt`,
  ])
    await put(path, "");
  const { messages } = await client.messages(ROOM, {
    before: new Date("2026-12-31T00:07:00Z"),
    days: 1,
  });
  const links = messages.flatMap(({ content }) => attachmentLinks(content, ROOM));
  expect(links).toEqual([picture, file]);
  expect(links.map(attachmentKind)).toEqual(["picture", "file"]);
  expect(await client.files(ROOM)).toEqual([file, camera, picture]);
});

it("uploads one new file per address under the SolidOS day, with an ordinary clickable message", async () => {
  const { client, writes, pod } = await setup();
  const image = new File(["png"], "Pear leaf.png", { type: "image/png" });
  await expect(client.attach(ROOM, image)).rejects.toMatchObject({ code: "read-only" });
  expect(writes).toEqual([]);
  await client.join(ROOM);
  writes.length = 0;
  vi.setSystemTime(AT);
  try {
    const picture = await client.attach(ROOM, image);
    const file = await client.attach(ROOM, new File(["Pear"], "Pear.txt", { type: "text/plain" }));
    const dir = `${ROOM}2026/12/30/`;
    expect(picture.slice(dir.length)).toMatch(/^Pictures\/[a-f0-9]{8}-Pear%20leaf\.png$/);
    expect(file.slice(dir.length)).toMatch(/^Files\/[a-f0-9]{8}-Pear\.txt$/);
    expect((await pod.fetch(picture)).headers.get("content-type")).toContain("image/png");
    expect(await (await pod.fetch(file)).text()).toBe("Pear");
    expect(writes.every((w) => w.method === "PUT" && w.headers.get("if-none-match") === "*")).toBe(
      true,
    );
    for (const url of [picture, file]) {
      const message = await client.send(ROOM, joinAttachments("", [url]), { at: AT });
      expect(message.content).toBe(url);
      expect(message.id.startsWith(DAY)).toBe(true);
    }
    expect(await client.files(ROOM)).toEqual([file, picture]);
    await expect(client.deleteAttachment(ROOM, picture)).rejects.toMatchObject({
      code: "invalid-input",
    });
    await client.leave(ROOM);
    await expect(client.attach(ROOM, image)).rejects.toMatchObject({ code: "read-only" });
  } finally {
    vi.useRealTimers();
  }
});
