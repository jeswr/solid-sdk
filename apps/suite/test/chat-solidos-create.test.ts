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

const profile = `${ROOT}profile/card`;
const prefs = `${ROOT}settings/prefs.ttl`;
const index = `${ROOT}settings/privateTypeIndex.ttl`;
const published = `${ROOT}settings/publicTypeIndex.ttl`;
const types = `@prefix solid: <http://www.w3.org/ns/solid/terms#>.
<> a solid:TypeIndex, solid:UnlistedDocument.
<#earlier> solid:forClass <${LONG_CHAT}>; solid:instance <../Old/index.ttl#this>.
<#other> <https://example.org/annotation> "Don't touch".`;
async function seeded(target = index, body = types) {
  const pod = createDemoPod({ root: ROOT });
  const put = (url: string, data: string) =>
    pod.fetch(url, { method: "PUT", headers: { "content-type": "text/turtle" }, body: data });
  await put(
    profile,
    `<#me> <${NS.PIM}preferencesFile> <${prefs}>; <${NS.SOLID}publicTypeIndex> <${published}>.`,
  );
  await put(prefs, `<${ME}> <${NS.SOLID}privateTypeIndex> <${target}>.`);
  await put(published, "");
  await put(target, body);
  return { pod, put };
}

it("registers just the new #this in private preferences and preserves untyped links and annotations", async () => {
  const { pod } = await seeded();
  const writes: { url: string; method: string; body: unknown }[] = [];
  const fetch: typeof pod.fetch = async (input, init) => {
    if (
      init?.method &&
      !["GET", "HEAD"].includes(init.method) &&
      String(input).includes("/settings/")
    )
      writes.push({ url: String(input), method: init.method, body: init.body });
    return pod.fetch(input, init);
  };
  const client = new ChatClient(fetch, ROOT, ME, fetch, undefined, false, undefined, "demo");
  const before = await loadChat(fetch, ROOT, index);
  const created = await client.createRoom(options);
  expect(created.registrationFailed).toBeUndefined();
  expect(writes).toHaveLength(1);
  expect(writes[0]).toMatchObject({ url: index, method: "PATCH" });
  expect(String(writes[0]?.body)).not.toContain("earlier");
  const after = await loadChat(fetch, ROOT, index);
  for (const quad of before.dataset) expect(after.dataset.has(quad)).toBe(true);
  expect(after.dataset.size).toBe(before.dataset.size + 3);
  expect((await client.solidOsChats()).map((room) => room.url)).toEqual([ROOM]);
});

it("reports a saved room without exposing it through a listed, shared or unverifiable index", async () => {
  for (const [target, body, mode] of [
    [published, types, "demo"],
    [index, types.replace("UnlistedDocument", "ListedDocument"), "demo"],
    [index, types, "solid"],
  ] as const) {
    const { pod } = await seeded(target, body);
    const client = new ChatClient(
      pod.fetch,
      ROOT,
      ME,
      pod.fetch,
      undefined,
      false,
      undefined,
      mode,
    );
    const created = await client.createRoom(options);
    expect(created.registrationFailed).toBe(true);
    expect((await client.joinedRooms()).map((room) => room.url)).toEqual([ROOM]);
    expect(await (await pod.fetch(target)).text()).toBe(body);
  }
});

it("bootstraps a missing private index without putting the room address on the profile", async () => {
  const pod = createDemoPod({ root: ROOT });
  await pod.fetch(profile, {
    method: "PUT",
    headers: { "content-type": "text/turtle" },
    body: '<#me> <http://xmlns.com/foaf/0.1/name> "Alice".',
  });
  const fetch: typeof pod.fetch = async (input, init) => {
    const result = await pod.fetch(input, init);
    if (init?.method === "HEAD" && String(input) === ROOT)
      result.headers.set("wac-allow", 'user="read write append control"');
    return result;
  };
  const client = new ChatClient(fetch, ROOT, ME, fetch, undefined, false, undefined, "demo");
  const created = await client.createRoom(options);
  expect(created.registrationFailed).toBeUndefined();
  const card = await loadChat(fetch, ROOT, profile);
  expect(singleRef(card.dataset, ME, `${NS.PIM}preferencesFile`)).toBe(prefs);
  expect(card.dataset.size).toBe(2);
  expect(
    singleRef((await loadChat(fetch, ROOT, prefs)).dataset, ME, `${NS.SOLID}privateTypeIndex`),
  ).toBe(index);
  expect((await client.solidOsChats()).map((room) => room.url)).toEqual([ROOM]);
  expect((await fetch(published)).status).toBe(404);
});
