// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
import { expect, it } from "vitest";
import { ChatClient, LONG_CHAT } from "../src/apps/chat/lib/client";
import {
  createRoom,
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
const BOB = "https://bob.example/profile/card#me";
const ROOM = `${ROOT}chat/rooms/orchard/`;
const UI = "http://www.w3.org/ns/ui#";
const options = { name: "Orchard", members: [ME, BOB, BOB], solidOs: true };

it("creates a SolidOS room with named Read and Append on the folder and days, before any content", async () => {
  const pod = createDemoPod({ root: ROOT });
  const puts: string[] = [];
  const fetch: typeof pod.fetch = async (input, init) => {
    if (init?.method === "PUT") puts.push(String(input));
    return pod.fetch(input, init);
  };
  const client = new ChatClient(fetch, ROOT, ME, fetch, undefined, false, undefined, "demo");
  const room = await client.createRoom(options);
  expect(room).toMatchObject({
    url: ROOM,
    solidOs: true,
    name: "Orchard",
    creator: ME,
    members: [ME, BOB],
    isDirect: false,
  });
  expect(client.inviteLink(ROOM, "https://suite.example")).toBe(`${roomIndex(ROOM)}#this`);
  const acl = `${ROOM}.acl`;
  expect(puts.filter((u) => u.startsWith(ROOM))).toEqual([ROOM, acl, roomIndex(ROOM)]);
  const rules = (await loadChat(fetch, ROOM, acl)).dataset;
  const modes = (id: string) =>
    readRefs(rules, `${acl}#${id}`, `${NS.ACL}mode`)
      .map((m) => m.slice(NS.ACL.length))
      .sort();
  expect(modes("owner")).toEqual(["Control", "Read", "Write"]);
  expect(modes("members")).toEqual(["Append", "Read"]);
  for (const [id, person] of [
    ["owner", ME],
    ["members", BOB],
  ] as const) {
    const rule = `${acl}#${id}`;
    expect(singleRef(rules, rule, `${NS.ACL}agent`)).toBe(person);
    expect(singleRef(rules, rule, `${NS.ACL}accessTo`)).toBe(ROOM);
    expect(singleRef(rules, rule, `${NS.ACL}default`)).toBe(ROOM);
  }
  expect([...rules].some((q) => q.predicate.value === `${NS.ACL}agentClass`)).toBe(false);
  const doc = (await loadChat(fetch, ROOM, roomIndex(ROOM))).dataset;
  const id = `${roomIndex(ROOM)}#this`;
  expect(singleRef(doc, id, `${NS.RDF}type`)).toBe(LONG_CHAT);
  expect(singleRef(doc, id, `${NS.DC}author`)).toBe(ME);
  expect(readText(doc, id, `${NS.DC}title`)).toBe("Orchard");
  expect(readDate(doc, id, `${NS.DC}created`)).toBe(room.created);
  expect(singleRef(doc, id, `${UI}sharedPreferences`)).toBe(`${roomIndex(ROOM)}#SharedPreferences`);
  expect([...doc].some((q) => q.object.value === BOB)).toBe(false);
  expect((await client.joinedRooms())[0]).toMatchObject({ url: ROOM, solidOs: true });
  const sent = await client.send(ROOM, "Hello");
  expect(sent.id).toMatch(/\/\d{4}\/\d{2}\/\d{2}\/chat\.ttl#/);
  expect((await client.messages(ROOM, { days: 1 })).messages.map((m) => m.content)).toEqual([
    "Hello",
  ]);
});

it("never adopts an existing folder or changes its access to make a SolidOS room", async () => {
  const pod = createDemoPod({ root: ROOT });
  const client = new ChatClient(
    pod.fetch,
    ROOT,
    ME,
    pod.fetch,
    undefined,
    false,
    undefined,
    "demo",
  );
  const first = await client.createRoom({ name: "Orchard", members: [] });
  const acl = `${first.url}.acl`;
  const before = await (await pod.fetch(acl)).text();
  const second = await client.createRoom(options);
  expect(second.url).toBe(`${ROOT}chat/rooms/orchard-2/`);
  expect(second.solidOs).toBe(true);
  expect(await (await pod.fetch(acl)).text()).toBe(before);
  expect((await client.room(first.url)).solidOs).toBeUndefined();
  await expect(
    createRoom(
      pod.fetch,
      ROOT,
      "orchard",
      { name: "Other", creator: ME, created: new Date(), members: [] },
      { solidOs: true, resume: true },
    ),
  ).rejects.toMatchObject({ code: "invalid-input" });
  expect(await (await pod.fetch(acl)).text()).toBe(before);
});

it("rejects a public class or reserved ACP agent in place of a named person before creating anything", async () => {
  const pod = createDemoPod({ root: ROOT });
  const client = new ChatClient(pod.fetch, ROOT, ME, pod.fetch, undefined, false);
  for (const agent of [
    `${NS.FOAF}Agent`,
    `${NS.ACL}AuthenticatedAgent`,
    "http://www.w3.org/ns/solid/acp#PublicAgent",
  ])
    await expect(client.createRoom({ ...options, members: [agent] })).rejects.toMatchObject({
      code: "invalid-input",
    });
  expect((await pod.fetch(ROOM)).status).toBe(404);
});
