// AUTHORED-BY Claude Opus 4.8 (Fable unavailable) — re-review/upgrade candidate; see docs/MODEL-PROVENANCE.md
// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
import { describe, it, expect } from "vitest";
import { parseRdf } from "@jeswr/fetch-rdf";
import {
  readKnows,
  addFriend,
  removeFriend,
  parseGroup,
  buildGroup,
  groupsStore,
  GROUP_CLASS,
  type Group,
} from "./social.js";
import { createMemoryPod, TEST_POD_ROOT, TEST_WEBID } from "./integrations/core/testing.js";

const WEBID = "https://alice.example/profile/card#me";
const BOB = "https://bob.example/profile/card#me";
const CAROL = "https://carol.example/profile/card#me";

describe("foaf:knows reading", () => {
  it("reads and sorts the knows set", async () => {
    const ds = await parseRdf(
      `@prefix foaf: <http://xmlns.com/foaf/0.1/>.
       <${WEBID}> foaf:knows <${CAROL}>, <${BOB}> .`,
      "text/turtle",
    );
    expect(readKnows(WEBID, ds)).toEqual([BOB, CAROL]);
  });

  it("returns [] when no knows triples", async () => {
    const ds = await parseRdf(
      `@prefix foaf: <http://xmlns.com/foaf/0.1/>. <${WEBID}> a foaf:Person .`,
      "text/turtle",
    );
    expect(readKnows(WEBID, ds)).toEqual([]);
  });
});

describe("addFriend / removeFriend (I/O, read-modify-write)", () => {
  it("adds idempotently and removes on the profile card", async () => {
    const pod = createMemoryPod();

    let friends = await addFriend({ webId: TEST_WEBID, friend: BOB, fetchImpl: pod.fetch });
    expect(friends).toEqual([BOB]);

    // Idempotent re-add: still just one.
    friends = await addFriend({ webId: TEST_WEBID, friend: BOB, fetchImpl: pod.fetch });
    expect(friends).toEqual([BOB]);

    friends = await addFriend({ webId: TEST_WEBID, friend: CAROL, fetchImpl: pod.fetch });
    expect(friends).toEqual([BOB, CAROL].sort());

    friends = await removeFriend({ webId: TEST_WEBID, friend: BOB, fetchImpl: pod.fetch });
    expect(friends).toEqual([CAROL]);

    // The seeded profile fields survive the mutations.
    const raw = pod.get("https://pod.test/alice/profile/card") ?? "";
    expect(raw).toContain("storage");
    expect(raw).toContain("Alice Test");
  });
});

describe("group build/parse round-trip", () => {
  const url = `${TEST_POD_ROOT}contacts/groups/family.ttl`;

  it("stamps vcard:Group and preserves name + members", () => {
    const group: Group = { name: "Family", members: [BOB, CAROL] };
    const ds = buildGroup(url, group);
    expect([...ds].some((q) => q.object.value === GROUP_CLASS)).toBe(true);
    const parsed = parseGroup(url, ds);
    expect(parsed?.name).toBe("Family");
    expect(parsed?.members).toEqual([BOB, CAROL].sort());
  });

  it("returns undefined for a non-group document", () => {
    const ds = buildGroup(url, { name: "X", members: [] });
    expect(parseGroup(`${TEST_POD_ROOT}contacts/groups/other.ttl`, ds)).toBeUndefined();
  });
});

describe("groupsStore CRUD (I/O)", () => {
  it("creates, lists, updates membership and deletes a group", async () => {
    const pod = createMemoryPod();
    const store = groupsStore({ podRoot: TEST_POD_ROOT, webId: TEST_WEBID, fetchImpl: pod.fetch });

    const { url, etag } = await store.create({ name: "Work", members: [BOB] }, "Work");
    let groups = await store.list();
    expect(groups).toHaveLength(1);
    expect(groups[0].data.members).toEqual([BOB]);

    await store.update(url, { name: "Work", members: [BOB, CAROL] }, etag);
    const reread = await store.read(url);
    expect(reread?.data.members).toEqual([BOB, CAROL].sort());

    await store.remove(url);
    groups = await store.list();
    expect(groups).toHaveLength(0);
  });
});

it("ignores foreign literal and blank friend values without erasing them", async () => {
  const body = `@prefix foaf: <http://xmlns.com/foaf/0.1/>.
    <${WEBID}> foaf:knows <${BOB}>, "Someone", [foaf:name "A friend"].
    <${CAROL}> foaf:knows <${WEBID}>.`;
  const writes: RequestInit[] = [];
  const fetchImpl: typeof fetch = async (_input, init) => {
    if (init?.method === "PUT") writes.push(init);
    return new Response(body, {
      headers: { "content-type": "text/turtle", etag: '"one"' },
    });
  };
  expect(readKnows(WEBID, await parseRdf(body, "text/turtle"))).toEqual([BOB]);
  expect(await addFriend({ webId: WEBID, friend: BOB, fetchImpl })).toEqual([BOB]);
  expect(await removeFriend({ webId: WEBID, friend: CAROL, fetchImpl })).toEqual([BOB]);
  expect(writes).toEqual([]);
  expect(await addFriend({ webId: WEBID, friend: CAROL, fetchImpl })).toEqual([BOB, CAROL]);
  expect(writes).toHaveLength(1);
  expect(writes[0]?.redirect).toBe("error");
  const written = await parseRdf(String(writes[0]?.body), "text/turtle");
  expect(written.size).toBe(6);
  expect(readKnows(CAROL, written)).toEqual([WEBID]);
  expect(writes[0]?.body).toContain("Someone");
  expect(writes[0]?.body).toContain("A friend");
});

it("refuses to update friends without a version for the card", async () => {
  const fetchImpl: typeof fetch = async () =>
    new Response("", { headers: { "content-type": "text/turtle" } });
  await expect(addFriend({ webId: WEBID, friend: BOB, fetchImpl })).rejects.toThrow();
});
