// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { ChatClient } from "../src/apps/chat/lib/client";
import { buildSolidOsRoom, parseChat, readRoom, roomIndex } from "../src/apps/chat/lib/model";
import { createDemoPod } from "../src/lib/demo-pod/pod";

const BASE = "http://localhost:3142/";
const ROOT = `${BASE}alice/`;
const ME = `${ROOT}profile/card#me`;
const BOB = `${BASE}bob/profile/card#me`;
const ROOM = `${ROOT}chat/rooms/pear-tree/`;
const INDEX = roomIndex(ROOM);
const fixture = (name: string) =>
  readFileSync(new URL(`./chat-model/fixtures/solidos-${name}.ttl`, import.meta.url), "utf8");
const headers = { "content-type": "text/turtle" };

it("shows the SolidOS participant list and colours independently of access", async () => {
  const pod = createDemoPod({ root: ROOT });
  await pod.fetch(INDEX, { method: "PUT", headers, body: fixture("participants") });
  const client = new ChatClient(pod.fetch, ROOT, ME);
  const room = await client.room(ROOM);
  expect(room.participants).toEqual([
    { webId: ME, since: "2026-12-30T23:46:03.000Z", colour: "#ece8dc" },
    { webId: BOB, since: "2026-12-30T23:46:19.000Z", colour: "#cbc7d1" },
  ]);
  expect(room.members).toEqual([ME]);
  expect(room.isDirect).toBe(false);
});

it("gives only the creator a participation record with the same colour as SolidOS", () => {
  const created = new Date("2026-12-01");
  const room = readRoom(
    ROOM,
    buildSolidOsRoom(ROOM, { name: "Pear tree", members: [BOB], creator: ME, created }),
  );
  expect(room?.participants).toEqual([
    { webId: ME, since: created.toISOString(), colour: "#ece8dc" },
  ]);
});

it("ignores duplicate, ambiguous or foreign claims and never uses arbitrary CSS", async () => {
  const body =
    fixture("participants").replace("#ece8dc", "url(https://other.example/)") +
    `
    @prefix wf: <http://www.w3.org/2005/01/wf/flow#>.
    <#this> wf:participation <#too>, <other#p>, <#ambiguous>, <#late>.
    <#too> wf:participant <${ME}>.
    <other#p> wf:participant <https://else.example/#me>.
    <#ambiguous> wf:participant <https://one.example/#me>, <https://two.example/#me>.
    <#late> wf:participant <https://new.example/#me>.`;
  expect(readRoom(ROOM, await parseChat(body, INDEX))?.participants).toEqual([
    { webId: ME, since: "2026-12-30T23:46:03.000Z" },
    { webId: BOB, since: "2026-12-30T23:46:19.000Z", colour: "#cbc7d1" },
    { webId: "https://new.example/#me" },
  ]);
});

it("uses the earliest dated visit even when the first record lacks a date", async () => {
  const data = await parseChat(
    `@prefix wf: <http://www.w3.org/2005/01/wf/flow#>.
     @prefix cal: <http://www.w3.org/2002/12/cal/ical#>.
     <#this> a <http://www.w3.org/ns/pim/meeting#LongChat>; wf:participation <#a>, <#b>, <#c>, <#d>.
     <#a> wf:participant <${BOB}>.
     <#b> wf:participant <${BOB}>; cal:dtstart "2026-02-01".
     <#c> wf:participant <${BOB}>; cal:dtstart "2026-01-01".
     <#d> wf:participant <${BOB}>; cal:dtstart "2026-03-01".`,
    INDEX,
  );
  expect(readRoom(ROOM, data)?.participants).toEqual([
    { webId: BOB, since: "2026-01-01T00:00:00.000Z" },
  ]);
});

const OLD = `@prefix dc: <http://purl.org/dc/elements/1.1/>.
@prefix dct: <http://purl.org/dc/terms/>.
@prefix solid: <http://www.w3.org/ns/solid/terms#>.
@prefix ui: <http://www.w3.org/ns/ui#>.
<#this> a <http://www.w3.org/ns/pim/meeting#LongChat>; dct:creator <${ME}>; dct:title "Old".`;

async function setup(body = fixture("settings"), demo = true) {
  const pod = createDemoPod({ root: ROOT });
  await pod.fetch(INDEX, { method: "PUT", headers, body });
  const writes: RequestInit[] = [];
  const fetch: typeof pod.fetch = async (input, init) => {
    if (init?.method === "PATCH" || (init?.method === "PUT" && String(input) === INDEX)) {
      writes.push(init);
      if (!demo) return new Response(null, { status: 412 });
    }
    return pod.fetch(input, init);
  };
  const client = new ChatClient(fetch, ROOT, ME, fetch, undefined, false, undefined, "demo");
  await client.join(ROOM);
  const read = async () => parseChat(await (await pod.fetch(INDEX)).text(), INDEX);
  return { fetch, read, client, writes };
}

it("reads shared SolidOS settings and changes only the chosen fields", async () => {
  const { client, read, writes } = await setup(
    fixture("settings") +
      `
    <#SharedPreferences> <https://else.example/other> "unknown".
    <#id1798677465695> <http://www.w3.org/ns/solid/terms#newestFirst> false.`,
  );
  const before = await read();
  expect((await client.room(ROOM)).sharedSettings).toEqual({
    colorizeByAuthor: true,
    newestFirst: true,
  });
  await client.setSolidOsDetails(ROOM, {
    name: "Fruit trees",
    newestFirst: false,
    colorizeByAuthor: null,
    inlineImageHeightEms: 8,
    showDeletedMessages: true,
  });
  const updated = await client.room(ROOM);
  expect(updated.name).toBe("Fruit trees");
  expect(updated.sharedSettings).toEqual({
    newestFirst: false,
    inlineImageHeightEms: 8,
    showDeletedMessages: true,
  });
  expect(updated.participants).toHaveLength(2);
  const after = await read();
  expect(
    [...before]
      .filter((q) => !after.has(q))
      .map((q) => q.object.value)
      .sort(),
  ).toEqual(["1", "1", "Plum trees"]);
  expect(
    [...after]
      .filter((q) => !before.has(q))
      .map((q) => q.object.value)
      .sort(),
  ).toEqual(["0", "1", "8", "Fruit trees"]);
  expect(writes).toHaveLength(1);
});

it("uses one conditional patch on a real pod, without sending the old graph", async () => {
  const { fetch, writes } = await setup(undefined, false);
  const client = new ChatClient(fetch, ROOT, ME);
  await expect(
    client.setSolidOsDetails(ROOM, { name: "Round fruit", newestFirst: false }),
  ).rejects.toMatchObject({ status: 412 });
  expect(writes).toHaveLength(1);
  const [write] = writes;
  expect(write?.method).toBe("PATCH");
  expect(new Headers(write?.headers).get("if-match")).toMatch(/^".+"$/);
  expect(write?.body).toContain("DELETE DATA");
  expect(write?.body).toContain("INSERT DATA");
  expect(write?.body).not.toContain("colorizeByAuthor");
  expect(write?.body).not.toContain("participant");
});

it("can set the first shared options on a room with a terms title", async () => {
  const { client, read } = await setup(OLD);
  await client.setSolidOsDetails(ROOM, { name: "Old trees", expandImagesInline: true });
  expect((await client.room(ROOM)).sharedSettings).toEqual({ expandImagesInline: true });
  expect([...(await read())].find((q) => q.object.value === "Old trees")?.predicate.value).toBe(
    "http://purl.org/dc/terms/title",
  );
});

it("reads both boolean spellings and leaves strange settings alone", async () => {
  const { client, writes } = await setup(`${OLD}
    <#this> ui:sharedPreferences <#prefs>.
    <#prefs> solid:expandImagesInline true; solid:colorizeByAuthor false;
      solid:inlineImageHeightEms -5; solid:showDeletedMessages "perhaps";
      solid:newestFirst true, false; solid:authorDateOnLeft <#list>.`);
  expect((await client.room(ROOM)).sharedSettings).toEqual({
    colorizeByAuthor: false,
    expandImagesInline: true,
  });
  for (const change of [
    { showDeletedMessages: true },
    { authorDateOnLeft: true },
    { newestFirst: false },
    { inlineImageHeightEms: 12 },
  ])
    await expect(client.setSolidOsDetails(ROOM, change)).rejects.toMatchObject({
      code: "invalid-input",
    });
  expect(writes).toEqual([]);
});

it("never changes a different author, ambiguous title, another document or a visitor record", async () => {
  for (const [data, change] of [
    [`${OLD} <#this> dc:author <${BOB}>.`, { name: "Wrong author" }],
    [`${OLD} <#this> dct:title "Un autre"@fr.`, { name: "Ambiguous" }],
    [OLD.replace('"Old"', '"Vieux"@fr'), { name: "Lost language" }],
    [`${OLD} <#this> ui:sharedPreferences <other.ttl#prefs>.`, { newestFirst: true }],
    [`${OLD} <#this> ui:sharedPreferences <#this>.`, { newestFirst: false }],
    [`${OLD} <#this> ui:sharedPreferences <#a>, <#b>.`, { newestFirst: false }],
    [
      `${OLD} <#this> ui:sharedPreferences <#a>; <http://www.w3.org/2005/01/wf/flow#participation> <#a>.`,
      { newestFirst: true },
    ],
    [OLD, { name: "a".repeat(201) }],
    [OLD, { inlineImageHeightEms: 0 }],
    [OLD, { inlineImageHeightEms: 2.1 }],
    [OLD, { newestFirst: "true" as never }],
    ["<#it> a <https://jeswr.org/ns/pod-chat#ChatRoom>.", { name: "Wrong kind" }],
  ] as const) {
    const { client, writes } = await setup(data);
    await expect(client.setSolidOsDetails(ROOM, change)).rejects.toThrow();
    expect(writes).toEqual([]);
  }
  const { client, writes } = await setup();
  await expect(
    client.setSolidOsDetails("https://other.example/room/", { name: "No" }),
  ).rejects.toMatchObject({ code: "not-author" });
  await client.leave(ROOM);
  await expect(client.setSolidOsDetails(ROOM, { name: "Gone" })).rejects.toThrow();
  expect(writes).toEqual([]);
});

it("sets a missing title, but never creates a preference record for a reset", async () => {
  const { client, writes } = await setup(OLD.replace('; dct:title "Old"', ""));
  await client.setSolidOsDetails(ROOM, { newestFirst: null });
  expect(writes).toHaveLength(0);
  await client.setSolidOsDetails(ROOM, { name: "Plum blossom" });
  expect((await client.room(ROOM)).name).toBe("Plum blossom");
  expect(writes[0]?.body).toContain("http://purl.org/dc/elements/1.1/title");
  expect(writes[0]?.body).not.toContain("sharedPreferences");
});

it("refuses a conflicting author even if the displayed name is the creator's", async () => {
  const { client, writes } = await setup(`${OLD} <#this> dc:author <${ME}>; dct:creator <${BOB}>.`);
  expect((await client.room(ROOM)).creator).toBe(ME);
  await expect(client.setSolidOsDetails(ROOM, { name: "Other" })).rejects.toMatchObject({
    code: "not-author",
  });
  expect(writes).toEqual([]);
});
