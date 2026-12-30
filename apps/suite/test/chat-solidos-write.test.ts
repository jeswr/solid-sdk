// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { ChatClient } from "../src/apps/chat/lib/client";
import {
  loadChat,
  NS,
  readDate,
  readRefs,
  readText,
  roomIndex,
  singleRef,
} from "../src/apps/chat/lib/model";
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
