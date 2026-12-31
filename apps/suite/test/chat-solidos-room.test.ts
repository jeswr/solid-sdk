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
