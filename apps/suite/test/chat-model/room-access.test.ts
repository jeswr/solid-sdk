// AUTHORED-BY Claude Opus 5.6
import { addGrant, readScopedGrants, setScopedGrants } from "@jeswr/pod-access/roles";
import { Store } from "n3";
import { expect, it } from "vitest";
import {
  addRoomMembers,
  createRoom,
  memberContainer,
  mendRoomAccess,
  removeRoomMembers,
  repairRoomAccess,
} from "../../src/apps/chat/lib/model";
import { parseChat, serializeChat } from "../../src/apps/chat/lib/model/rdf";
import { buildRoomAcl } from "../../src/apps/chat/lib/model/rooms";
import {
  ACL,
  ACP,
  alice,
  bob,
  both,
  carol,
  giving,
  input,
  owns,
  pod,
  reads,
  room,
  rootAcr,
  storage,
  withOldRules,
} from "../chat-acp-pod";

it("gives a room's members access in the server's own model when the pod uses ACP", async () => {
  const p = pod(rootAcr());
  await createRoom(p.fetch, storage, "team", input);
  expect(await p.access(room)).toEqual({ [alice]: owns, [bob]: reads });
  const own = await memberContainer(room, bob);
  expect(await p.access(own)).toEqual({
    [alice]: owns,
    [bob]: [...reads, ...both("append read write")].sort(),
  });
  expect(p.files.get(`${room}.acr`)?.body).not.toContain("Authorization");
});

it("adds and removes people on an ACP pod, keeping the owner's own rules", async () => {
  const p = pod(rootAcr());
  await createRoom(p.fetch, storage, "team", input);
  const kept = await p.dataset(room);
  const extra = await parseChat(
    `<${room}.acr> <${ACP}accessControl> <#mine>. <#mine> <${ACP}apply> <#mine-p>.
     <#mine-p> <${ACP}anyOf> <#mine-m>; <${ACP}allow> <${ACL}Read>. <#mine-m> <${ACP}agent> <https://dave.example/#me>.`,
    `${room}.acr`,
  );
  p.files.set(`${room}.acr`, {
    body: await serializeChat(new Store([...kept, ...extra])),
    etag: '"mine"',
  });
  await addRoomMembers(p.fetch, storage, room, alice, [carol]);
  const dave = { "https://dave.example/#me": ["resource: read"] };
  expect(await p.access(room)).toEqual({ [alice]: owns, [bob]: reads, [carol]: reads, ...dave });
  await removeRoomMembers(p.fetch, storage, room, alice, [bob]);
  expect(await p.access(room)).toEqual({ [alice]: owns, [carol]: reads, ...dave });
  for (const person of [alice, bob, carol])
    expect(Object.keys(await p.access(await memberContainer(room, person)))).not.toContain(bob);
  await removeRoomMembers(p.fetch, storage, room, alice, [carol]);
  expect(await p.access(room)).toEqual({ [alice]: owns, ...dave });
});

it("mends a room whose members were given WAC rules on an ACP pod", async () => {
  const p = pod(rootAcr());
  await createRoom(p.fetch, storage, "team", input);
  const document = `${room}.acr`;
  p.files.set(document, {
    body: await serializeChat(buildRoomAcl(room, document, alice, [bob], "v2")),
    etag: '"wac"',
  });
  // As another visit would: nothing about the pod is remembered.
  await addRoomMembers((...request) => p.fetch(...request), storage, room, alice, [carol]);
  expect(await p.access(room)).toEqual({ [alice]: owns, [bob]: reads, [carol]: reads });
  expect(p.files.get(document)?.body).not.toContain("Authorization");
});

it.each([
  [
    "others may write",
    `<#p> <${ACP}allow> <${ACL}Read>, <${ACL}Write>. <#m> <${ACP}agent> <${bob}>.`,
    false,
  ],
  ["others may read", `<#p> <${ACP}allow> <${ACL}Read>. <#m> <${ACP}agent> <${bob}>.`, true],
  ["the owner may write", `<#p> <${ACP}allow> <${ACL}Write>. <#m> <${ACP}agent> <${alice}>.`, true],
  [
    "only someone left out is named",
    `<#p> <${ACP}allow> <${ACL}Read>. <#m> <${ACP}agent> <${alice}>. <#c> <${ACP}apply> <#q>. <#q> <${ACP}allow> <${ACL}Write>; <${ACP}noneOf> <#n>. <#n> <${ACP}agent> <${carol}>.`,
    false,
  ],
  ["the rules cannot be read", `<#p> <${ACP}allow> <${ACL}Read>; <${ACP}unheardOf> <#m>.`, false],
])("finishes a room only when its existing ACP rules are safe: %s", async (_, rules, safe) => {
  const p = pod(rootAcr());
  p.files.set(room, { body: "", etag: '"room"' });
  const document = `${room}.acr`;
  p.files.set(document, {
    body: `<${document}> a <${ACP}AccessControlResource>; <${ACP}resource> <${room}>; <${ACP}accessControl> <${document}#c>.
      <${document}#c> <${ACP}apply> <${document}#p>. <${document}#p> <${ACP}allOf> <${document}#m>.
      ${rules.replaceAll("<#", `<${document}#`)}`,
    etag: '"theirs"',
  });
  const made = createRoom(p.fetch, storage, "team", input, { resume: true });
  if (safe) await made;
  else await expect(made).rejects.toMatchObject({ code: "unsafe-acl" });
  // The owner's rules stay, and the people invited now get in.
  expect(p.files.get(document)?.body).toContain(`${document}#p`);
  if (safe) expect(Object.keys(await p.access(room))).toContain(bob);
  else expect(p.files.get(document)?.etag).toBe('"theirs"');
});

it("writes no rules when it cannot tell, or cannot write, the kind a pod uses", async () => {
  const other = pod(rootAcr(ACP));
  await expect(createRoom(other.fetch, storage, "team", input)).rejects.toMatchObject({
    code: "access-unsupported",
  });
  expect(other.files.has(`${room}.acr`)).toBe(false);
  expect(other.files.has(room)).toBe(false);
  // A pod that keeps the empty folder changes nothing about why it failed.
  const keeps = pod(rootAcr(ACP));
  const refusing: typeof globalThis.fetch = async (target, init) =>
    init?.method === "DELETE" ? new Response(null, { status: 403 }) : keeps.fetch(target, init);
  await expect(createRoom(refusing, storage, "team", input)).rejects.toMatchObject({
    code: "access-unsupported",
  });
  const down = pod(rootAcr());
  down.failing.add(`${storage}.acr`);
  await expect(createRoom(down.fetch, storage, "team", input)).rejects.toThrow();
  expect(down.files.has(`${room}.acr`)).toBe(false);
  // A room being finished is not this attempt's to take away.
  down.files.set(room, { body: "", etag: '"room"' });
  await expect(createRoom(down.fetch, storage, "team", input, { resume: true })).rejects.toThrow();
  expect(down.files.has(room)).toBe(true);
  down.files.delete(room);
  // Asked again once the pod answers: a failure is not remembered.
  down.failing.clear();
  // The name is free again too.
  await createRoom(down.fetch, storage, "team", input);
  expect(await down.access(room)).toMatchObject({ [bob]: reads });
});

it.each([
  [
    "has WAC rules",
    pod(`<#o> a <${ACL}Authorization>; <${ACL}mode> <${ACL}Read>; <${ACL}agent> <${alice}>.`),
  ],
  ["has no rules yet", pod(undefined)],
])("keeps to WAC when a pod with other document names %s", async (_, p) => {
  await createRoom(p.fetch, storage, "team", input);
  expect(p.files.get(`${room}.acr`)?.body).toContain("Authorization");
});

it("passes on a pod that could not be asked", async () => {
  const p = pod(rootAcr());
  p.failing.add(storage);
  await expect(createRoom(p.fetch, storage, "team", input)).rejects.toThrow();
  expect(p.files.has(`${room}.acr`)).toBe(false);
});

it("keeps a rule of the owner's that builds on one of Chat's as narrow as it was", async () => {
  const p = pod(rootAcr());
  await createRoom(p.fetch, storage, "team", input);
  const document = `${room}.acr`;
  const extra = await parseChat(
    `<${document}> <${ACP}accessControl> <#mine>. <#mine> <${ACP}apply> <#mine-p>.
     <#mine-p> <${ACP}allOf> <#members-matcher>, <#app>; <${ACP}allow> <${ACL}Append>.
     <#app> <${ACP}client> <https://app.example/id>.`,
    document,
  );
  p.files.set(document, {
    body: await serializeChat(new Store([...(await p.dataset(room)), ...extra])),
    etag: '"mine"',
  });
  await repairRoomAccess(p.fetch, storage, room, alice);
  await addRoomMembers(p.fetch, storage, room, alice, [carol]);
  const now = await p.dataset(room);
  for (const quad of extra) expect(now.has(quad)).toBe(true);
});

it("finishes a room an earlier attempt left with WAC rules on an ACP pod", async () => {
  const p = pod(rootAcr());
  await createRoom(p.fetch, storage, "team", input);
  p.files.delete(`${room}index.ttl`);
  const own = await memberContainer(room, bob);
  for (const [folder, writer] of [[room], [own, bob]] as const)
    p.files.set(`${folder}.acr`, {
      body: await serializeChat(buildRoomAcl(folder, `${folder}.acr`, alice, [bob], "v2", writer)),
      etag: '"wac"',
    });
  await createRoom(p.fetch, storage, "team", input, { resume: true });
  expect(await p.access(room)).toEqual({ [alice]: owns, [bob]: reads });
  expect((await p.access(own))[bob]).toEqual([...reads, ...both("append read write")].sort());
});

it.each([
  ["the person", bob, "memberAccessControl", "chat/rooms/", false],
  ["everyone", `${ACP}PublicAgent`, "memberAccessControl", "chat/", false],
  [
    "the person, by the room's own folder",
    bob,
    "memberAccessControl",
    "chat/rooms/team/members/",
    false,
  ],
  ["someone else", carol, "memberAccessControl", "chat/rooms/", true],
  ["the owner", alice, "memberAccessControl", "chat/rooms/", true],
  ["everyone, but only to its own listing", `${ACP}PublicAgent`, "accessControl", "chat/", true],
])("says so when a folder still lets in %s after a removal", async (_, agent, how, folder, gone) => {
  const p = pod(rootAcr());
  await createRoom(p.fetch, storage, "team", { ...input, members: [bob, carol] });
  const above = `${storage}${folder}`;
  p.files.set(`${above}.acr`, { body: giving(above, agent, how), etag: '"above"' });
  const removal = removeRoomMembers(p.fetch, storage, room, alice, [bob]);
  if (gone) await removal;
  else await expect(removal).rejects.toMatchObject({ code: "access-elsewhere" });
  expect(await p.access(room)).toEqual({ [alice]: owns, [carol]: reads });
  // A recheck says the same, for as long as the rule is there.
  const recheck = repairRoomAccess(p.fetch, storage, room, alice);
  if (gone) await recheck;
  else await expect(recheck).rejects.toMatchObject({ code: "access-elsewhere" });
});

it("asks the folders above too when the answer to a removal was lost", async () => {
  const p = pod(rootAcr());
  await createRoom(p.fetch, storage, "team", input);
  const above = `${storage}chat/rooms/`;
  p.files.set(`${above}.acr`, {
    body: giving(above, bob, "memberAccessControl"),
    etag: '"above"',
  });
  const lossy: typeof globalThis.fetch = async (target, init) => {
    const response = await p.fetch(target, init);
    return init?.method === "PUT" && String(target) === `${room}index.ttl`
      ? new Response(null, { status: 502 })
      : response;
  };
  await expect(removeRoomMembers(lossy, storage, room, alice, [bob])).rejects.toMatchObject({
    code: "access-elsewhere",
  });
});

it("does not call a removal done when a folder above could not be read", async () => {
  const p = pod(rootAcr());
  await createRoom(p.fetch, storage, "team", input);
  p.failing.add(`${storage}chat/.acr`);
  await expect(removeRoomMembers(p.fetch, storage, room, alice, [bob])).rejects.toMatchObject({
    code: "access-unverified",
  });
});

it("asks again about a pod that had no rules at its root", async () => {
  const p = pod(undefined);
  await createRoom(p.fetch, storage, "early", input);
  p.files.set(`${storage}.acr`, { body: rootAcr(), etag: '"late"' });
  await createRoom(p.fetch, storage, "team", input);
  expect(await p.access(room)).toEqual({ [alice]: owns, [bob]: reads });
});

const wacRoot = `<#o> a <${ACL}Authorization>; <${ACL}mode> <${ACL}Read>, <${ACL}Write>, <${ACL}Control>;
  <${ACL}agent> <${alice}>; <${ACL}accessTo> <./>; <${ACL}default> <./>.`;
const wacRule = (folder: string, who: string) =>
  `<#mine> a <${ACL}Authorization>; <${ACL}mode> <${ACL}Read>; ${who}; <${ACL}default> <${folder}>.`;
const openings = (attempt: Promise<unknown>) =>
  attempt.then(
    () => [],
    (error) => ({ code: error.code, openings: error.openings }),
  );
const team = { ...input, members: [bob, carol] };
const opts = (p: ReturnType<typeof pod>) =>
  ({ fetch: p.fetch, root: storage, webId: alice, kind: "folder" }) as const;

it.each([
  ["that person", { type: "webid", id: bob }, "editor", { to: "people", people: [bob] }],
  ["everyone", { type: "public" }, "viewer", { to: "anyone", people: [] }],
] as const)("does not call a removal done on a WAC pod while the room's folder is shared with %s", async (_, agent, role, opening) => {
  const p = pod(wacRoot);
  await createRoom(p.fetch, storage, "team", team);
  const shared = await addGrant([room], { agent, role, inherited: false, source: room }, opts(p));
  expect(shared.applied).toEqual([room]);
  const told = { code: "access-elsewhere", openings: [{ folder: room, ...opening }] };
  expect(await openings(removeRoomMembers(p.fetch, storage, room, alice, [bob]))).toEqual(told);
  // Trying again, or checking, finds the same.
  expect(await openings(removeRoomMembers(p.fetch, storage, room, alice, [bob]))).toEqual(told);
  expect(await openings(repairRoomAccess(p.fetch, storage, room, alice))).toEqual(told);
});

it("says so when a share of the room and its contents outlives a removal on a WAC pod", async () => {
  const p = pod(wacRoot);
  await createRoom(p.fetch, storage, "team", team);
  const now = await readScopedGrants(room, opts(p));
  const editor = {
    agent: { type: "webid", id: bob },
    role: "editor",
    inherited: false,
    source: "",
  } as const;
  const others = (rows: typeof now.folder) => [
    ...rows.filter(({ agent }) => !("id" in agent && agent.id === bob)),
    editor,
  ];
  const shared = await setScopedGrants(
    room,
    { folder: others(now.folder), contents: others(now.contents) },
    opts(p),
  );
  expect(shared.failed).toEqual([]);
  expect(await openings(removeRoomMembers(p.fetch, storage, room, alice, [bob]))).toEqual({
    code: "access-elsewhere",
    openings: [{ folder: room, to: "people", people: [bob] }],
  });
});

it.each([
  ["the person", `<${ACL}agent> <${bob}>`, { to: "people", people: [bob] }],
  ["everyone", `<${ACL}agentClass> <http://xmlns.com/foaf/0.1/Agent>`, { to: "anyone" }],
  ["signed-in people", `<${ACL}agentClass> <${ACL}AuthenticatedAgent>`, { to: "signed-in" }],
  ["a group", `<${ACL}agentGroup> <https://groups.example/a#us>`, { to: "group" }],
  ["a class nobody knows", `<${ACL}agentClass> <https://x.example/#C>`, { to: "unclear" }],
  ["someone else", `<${ACL}agent> <https://dave.example/#me>`, undefined],
])("looks at each member's folder on a WAC pod after a removal: %s", async (_, who, opening) => {
  const p = pod(wacRoot, ".acl");
  await createRoom(p.fetch, storage, "team", team);
  const folder = await memberContainer(room, carol);
  await p.add(folder, wacRule(folder, who));
  p.asked.length = 0;
  const removal = await openings(removeRoomMembers(p.fetch, storage, room, alice, [bob]));
  expect(removal).toEqual(
    opening ? { code: "access-elsewhere", openings: [{ folder, people: [], ...opening }] } : [],
  );
  // From what the change read anyway: no document twice but the room's own, which says first who
  // was let in, and nothing of the folders above.
  const read = p.asked.filter((asked) => asked.startsWith("GET") && asked.endsWith(".acl"));
  read.splice(read.indexOf(`GET ${room}.acl`), 1);
  expect(new Set(read).size).toBe(read.length);
  expect(p.asked.filter((asked) => !asked.includes(room))).toEqual([]);
  // Whoever is not on the list counts in a check of the whole room.
  await expect(repairRoomAccess(p.fetch, storage, room, alice)).rejects.toMatchObject({
    code: "access-elsewhere",
  });
});

it("asks a WAC pod nothing about the folders above a room", async () => {
  const p = pod(wacRoot, ".acl");
  await createRoom(p.fetch, storage, "team", input);
  await addRoomMembers(p.fetch, storage, room, alice, [carol]);
  await repairRoomAccess(p.fetch, storage, room, alice);
  expect(p.asked.filter((asked) => !asked.includes(room))).toEqual([
    `GET ${storage}chat/`,
    `PUT ${storage}chat/`,
    `GET ${storage}chat/rooms/`,
    `PUT ${storage}chat/rooms/`,
  ]);
});

const everyone = `${ACP}PublicAgent`;
const signedIn = `${ACP}AuthenticatedAgent`;
it.each([
  ["everyone", "chat/", everyone, { to: "anyone", people: [] }],
  ["signed-in people", "chat/rooms/", signedIn, { to: "signed-in", people: [] }],
  ["someone else", "", carol, { to: "people", people: [carol] }],
])("starts nothing on an ACP pod while a folder above is open to %s, and says which", async (_, path, agent, opening) => {
  const p = pod(rootAcr());
  const folder = `${storage}${path}`;
  await createRoom(p.fetch, storage, "first", input);
  await p.add(folder, giving(folder, agent));
  const told = { code: "folder-shared", openings: [{ folder, ...opening }] };
  for (const made of [input, { ...input, name: "" }])
    expect(await openings(createRoom(p.fetch, storage, "team", made))).toEqual(told);
  // Nothing is left behind, so the name is free.
  expect([...p.files.keys()].filter((url) => url.startsWith(room))).toEqual([]);
  const first = `${storage}chat/rooms/first/`;
  const before = new Map(p.files);
  const dave = "https://dave.example/#me";
  expect(await openings(addRoomMembers(p.fetch, storage, first, alice, [dave]))).toEqual(told);
  expect(p.files).toEqual(before);
});

it("lets a folder above be shared with the people a room is for", async () => {
  const p = pod(rootAcr());
  p.files.set(`${storage}chat/.acr`, { body: giving(`${storage}chat/`, bob), etag: '"above"' });
  await createRoom(p.fetch, storage, "team", input);
  p.files.set(`${storage}chat/.acr`, { body: giving(`${storage}chat/`, carol), etag: '"above2"' });
  expect((await addRoomMembers(p.fetch, storage, room, alice, [carol])).added).toEqual([carol]);
});

it("asks the room for its rules when its descriptor doesn't say where they are", async () => {
  const p = pod(rootAcr());
  await createRoom(p.fetch, storage, "team", input);
  const quiet: typeof fetch = async (url, init) => {
    const response = await p.fetch(url, init);
    if (String(url) !== `${room}index.ttl`) return response;
    const headers = new Headers(response.headers);
    headers.delete("link");
    return new Response(response.body, { status: response.status, headers });
  };
  await p.add(`${storage}chat/`, giving(`${storage}chat/`, everyone));
  await expect(addRoomMembers(quiet, storage, room, alice, [carol])).rejects.toMatchObject({
    code: "folder-shared",
  });
});

it("starts nothing when the rules of a folder above could not be read", async () => {
  const p = pod(rootAcr());
  await createRoom(p.fetch, storage, "first", input);
  p.failing.add(`${storage}chat/.acr`);
  await expect(createRoom(p.fetch, storage, "team", input)).rejects.toThrow();
  expect(p.files.has(`${room}index.ttl`)).toBe(false);
});

/** A policy on `chat/` for everything in it, from what it says and who its matchers name. */
const policy = (says: string, name = "p") => {
  const document = `${storage}chat/.acr`;
  return `<${document}#root> <${ACP}resource> <${storage}chat/>; <${ACP}memberAccessControl> <${document}#c-${name}>.
    <${document}#c-${name}> <${ACP}apply> <${document}#${name}>. ${says.replaceAll("<#", `<${document}#`)}
    <${document}#bob> <${ACP}agent> <${bob}>. <${document}#dave> <${ACP}agent> <https://dave.example/#me>.
    <${document}#all> <${ACP}agent> <${everyone}>. <${document}#in> <${ACP}agent> <${signedIn}>.
    <${document}#app> <${ACP}client> <https://app.example/id>. <${document}#any-app> <${ACP}client> <${ACP}PublicClient>.
    <${document}#bob-app> <${ACP}agent> <${bob}>; <${ACP}client> <https://app.example/id>.
    <${document}#idp> <${ACP}issuer> <https://idp.example/>. <${document}#vc> <${ACP}agent> <${bob}>; <${ACP}vc> <https://x.example/VC>.
    <${document}#empty> a <${ACP}Matcher>.`;
};
const allow = (how: string, modes = "Read") =>
  `<#p> <${ACP}allow> ${modes
    .split(" ")
    .map((mode) => `<${ACL}${mode}>`)
    .join(", ")}; ${how.replace(/(\w+Of)/g, `<${ACP}$1>`)}.`;
const deny = (how: string, modes?: string) =>
  policy(allow(how, modes).replace("<#p>", "<#no>").replace("allow>", "deny>"), "no");
it.each([
  ["names them", allow("anyOf <#dave>, <#bob>"), "people"],
  ["names them in one app", allow("allOf <#bob>, <#app>"), "people"],
  ["names them and someone else at once", allow("allOf <#bob>, <#dave>"), undefined],
  [
    "is for everyone but them, whom it takes signed out",
    allow("anyOf <#all>; noneOf <#bob>"),
    "anyone",
  ],
  ["is for signed-in people but them", allow("anyOf <#in>; noneOf <#bob>"), "signed-in"],
  ["is for them, but nobody signed in", allow("anyOf <#bob>; noneOf <#in>"), undefined],
  ["is for them outside one app", allow("anyOf <#bob>; noneOf <#bob-app>"), "people"],
  ["is for any app", allow("anyOf <#any-app>"), "anyone"],
  ["is for one app", allow("anyOf <#app>"), "signed-in"],
  ["is for one provider", allow("anyOf <#idp>"), "signed-in"],
  ["asks for credentials the server never sees", allow("anyOf <#vc>"), undefined],
  ["says only whom it leaves out", allow("noneOf <#dave>"), undefined],
  ["names nobody", allow("anyOf <#empty>"), undefined],
  ["is taken back for them", `${allow("anyOf <#bob>")}\n${deny("anyOf <#bob>")}`, undefined],
  ["is taken back for everyone", `${allow("anyOf <#bob>")}\n${deny("anyOf <#all>")}`, undefined],
  ["is taken back in one app", `${allow("anyOf <#bob>")}\n${deny("anyOf <#bob-app>")}`, "people"],
  [
    "is taken back for others",
    `${allow("anyOf <#bob>")}\n${deny("anyOf <#all>; noneOf <#bob>")}`,
    "people",
  ],
  [
    "is taken back in part",
    `${allow("anyOf <#bob>", "Read Append")}\n${deny("anyOf <#bob>")}`,
    "people",
  ],
  ["cannot be read", `${allow("anyOf <#dave>")} <#p> <${ACP}unheardOf> <#dave>.`, "unclear"],
])("tells whether a rule on the Chat folder lets in someone removed when it %s", async (_, says, to) => {
  const p = pod(rootAcr());
  await createRoom(p.fetch, storage, "team", input);
  p.files.set(`${storage}chat/.acr`, { body: policy(says), etag: '"above"' });
  const result = await openings(removeRoomMembers(p.fetch, storage, room, alice, [bob]));
  expect(result).toEqual(
    to
      ? {
          code: "access-elsewhere",
          openings: [{ folder: `${storage}chat/`, to, people: to === "people" ? [bob] : [] }],
        }
      : [],
  );
});

it("counts rules a folder's document places elsewhere as letting in, never as keeping out", async () => {
  const folder = `${storage}chat/`;
  const elsewhere = (rules: string) =>
    rules.replace(`<${ACP}resource> <${folder}>`, `<${ACP}resource> <${room}>`);
  const p = pod(rootAcr());
  await createRoom(p.fetch, storage, "team", input);
  p.files.set(`${folder}.acr`, {
    body: elsewhere(giving(folder, bob, "accessControl")),
    etag: '"above"',
  });
  const told = {
    code: "access-elsewhere",
    openings: [{ folder, to: "people", people: [bob] }],
  };
  expect(await openings(removeRoomMembers(p.fetch, storage, room, alice, [bob]))).toEqual(told);
  p.files.set(`${folder}.acr`, {
    body: `${giving(folder, bob)}\n${elsewhere(deny("anyOf <#all>"))}`,
    etag: '"above2"',
  });
  expect(await openings(removeRoomMembers(p.fetch, storage, room, alice, [bob]))).toEqual(told);
});

it.each([
  ["one member's folder", async () => memberContainer(room, carol)],
  ["the removed person's old folder", async () => memberContainer(room, bob)],
  ["the room's folder", async () => room],
])("looks at the owner's own rules on %s on an ACP pod", async (_, where) => {
  const p = pod(rootAcr());
  await createRoom(p.fetch, storage, "team", team);
  const folder = await where();
  await p.add(folder, giving(folder, bob, "accessControl"));
  expect(await openings(removeRoomMembers(p.fetch, storage, room, alice, [bob]))).toEqual({
    code: "access-elsewhere",
    openings: [{ folder, to: "people", people: [bob] }],
  });
});

it("does not confirm access after an unconfirmed removal while a folder above lets them in", async () => {
  const p = pod(rootAcr());
  await createRoom(p.fetch, storage, "team", input);
  const above = `${storage}chat/`;
  p.files.set(`${above}.acr`, { body: giving(above, bob), etag: '"above"' });
  p.failing.add(`${above}.acr`);
  const removal = () => removeRoomMembers(p.fetch, storage, room, alice, [bob]);
  await expect(removal()).rejects.toMatchObject({ code: "access-unverified" });
  p.failing.clear();
  const told = {
    code: "access-elsewhere",
    openings: [{ folder: above, to: "people", people: [bob] }],
  };
  expect(await openings(repairRoomAccess(p.fetch, storage, room, alice))).toEqual(told);
  // Nor does removing them a second time, now that the list no longer names them.
  expect(await openings(removal())).toEqual(told);
  p.files.delete(`${above}.acr`);
  await repairRoomAccess(p.fetch, storage, room, alice);
  expect((await removal()).removed).toEqual([]);
  p.failing.add(`${room}.acr`);
  await expect(removal()).rejects.toMatchObject({ code: "access-unverified" });
});

it("gives a finished room's members access when it held WAC rules on an ACP pod", async () => {
  const p = pod(rootAcr());
  await createRoom(p.fetch, storage, "team", input);
  const right = new Map(p.files);
  await withOldRules(p, room, [alice, bob]);
  expect(await mendRoomAccess(p.fetch, storage, room, alice)).toBe(true);
  expect(await p.access(room)).toEqual({ [alice]: owns, [bob]: reads });
  expect((await p.access(await memberContainer(room, bob)))[bob]).toEqual(
    [...reads, ...both("append read write")].sort(),
  );
  for (const [url, { body }] of right)
    if (!url.endsWith(".acr")) expect(p.files.get(url)?.body).toBe(body);
  // Once right, it is only looked at.
  p.asked.length = 0;
  expect(await mendRoomAccess(p.fetch, storage, room, alice)).toBe(true);
  expect(p.asked.filter((asked) => asked.startsWith("PUT"))).toEqual([]);
});

it("finishes mending a room that was mended in part", async () => {
  const p = pod(rootAcr());
  await createRoom(p.fetch, storage, "team", input);
  await withOldRules(p, room, [alice, bob]);
  const own = await memberContainer(room, bob);
  p.failing.add(`${own}.acr`);
  await expect(mendRoomAccess(p.fetch, storage, room, alice)).rejects.toThrow();
  p.failing.clear();
  const flaky: typeof fetch = async (url, init) =>
    init?.method === "PUT" && String(url) === `${own}.acr`
      ? new Response(null, { status: 503 })
      : p.fetch(url, init);
  await expect(mendRoomAccess(flaky, storage, room, alice)).rejects.toMatchObject({
    code: "access-unverified",
  });
  expect(await p.access(room)).toEqual({ [alice]: owns, [bob]: reads });
  expect(await mendRoomAccess(p.fetch, storage, room, alice)).toBe(true);
  expect(Object.keys(await p.access(own))).toContain(bob);
});

it("lets in only people the old rules name, however the member list reads", async () => {
  for (const named of [
    [alice, bob],
    [alice, bob, carol, "https://dave.example/#me"],
    [alice, bob, "https://dave.example/#me"],
  ]) {
    const p = pod(rootAcr());
    await createRoom(p.fetch, storage, "team", team);
    await withOldRules(p, room, [alice, bob, carol], named);
    const before = new Map(p.files);
    expect(await mendRoomAccess(p.fetch, storage, room, alice)).toBe(false);
    expect(p.files).toEqual(before);
  }
});

it("mends only a room the account made, and nothing on a WAC pod", async () => {
  const p = pod(rootAcr());
  await createRoom(p.fetch, storage, "team", input);
  await expect(mendRoomAccess(p.fetch, storage, room, bob)).rejects.toMatchObject({
    code: "not-author",
  });
  const wac = pod(wacRoot);
  await createRoom(wac.fetch, storage, "team", input);
  const before = new Map(wac.files);
  expect(await mendRoomAccess(wac.fetch, storage, room, alice)).toBe(true);
  expect(wac.files).toEqual(before);
});

it("leaves a room with old rules closed while others could read it", async () => {
  const p = pod(rootAcr());
  const chat = `${storage}chat/`;
  await createRoom(p.fetch, storage, "team", input);
  await withOldRules(p, room, [alice, bob], [alice, bob]);
  await p.add(chat, giving(chat, `${ACP}PublicAgent`));
  await expect(mendRoomAccess(p.fetch, storage, room, alice)).rejects.toMatchObject({
    code: "folder-shared",
    openings: [{ folder: chat, to: "anyone" }],
  });
  expect(Object.keys(await p.access(room))).not.toContain(bob);
});

// Whoever can write in the room's folder can change its member list, but not its access rules.
const eve = "https://eve.example/#me";
const dan = "https://dan.example/#me";
async function changedList(name: ".acr" | ".acl") {
  const p = pod(name === ".acr" ? rootAcr() : wacRoot, name);
  await createRoom(p.fetch, storage, "team", { ...input, members: [bob, carol] });
  const index = `${room}index.ttl`;
  const list = (body: string) => p.files.set(index, { body, etag: '"theirs"' });
  const body = () => p.files.get(index)?.body as string;
  /** The folders whose rules name somebody. */
  const letIn = (person: string) =>
    [...p.files].filter(([url, file]) => url.endsWith(name) && file.body.includes(person)).length;
  return { ...p, list, body, letIn };
}
it.each([
  ".acr",
  ".acl",
] as const)("lets in nobody the owner didn't, whatever the member list says, and names them (%s)", async (name) => {
  const p = await changedList(name);
  const told = { code: "list-changed", people: [eve] };
  p.list(p.body().replaceAll(carol, eve));
  await expect(repairRoomAccess(p.fetch, storage, room, alice)).rejects.toMatchObject(told);
  await expect(addRoomMembers(p.fetch, storage, room, alice, [dan])).rejects.toMatchObject(told);
  expect([p.letIn(eve), p.letIn(dan)]).toEqual([0, 0]);
  // Taking somebody else off works, and still says so.
  const removal = removeRoomMembers(p.fetch, storage, room, alice, [bob]);
  await expect(removal).rejects.toMatchObject(told);
  expect([p.letIn(eve), p.letIn(bob)]).toEqual([0, 0]);
  // The owner settles it, one way or the other.
  await repairRoomAccess(p.fetch, storage, room, alice, [eve]);
  expect(p.letIn(eve)).toBeGreaterThan(0);
  await repairRoomAccess(p.fetch, storage, room, alice);
  await removeRoomMembers(p.fetch, storage, room, alice, [eve]);
  expect(p.letIn(eve)).toBe(0);
});
it("names somebody who was put on the list just after a person was added", async () => {
  const p = await changedList(".acl");
  const busy: typeof fetch = async (url, init) => {
    const response = await p.fetch(url, init);
    if (init?.method === "PUT" && String(url).endsWith("/index.ttl"))
      p.list(p.body().replaceAll(carol, eve));
    return response;
  };
  await expect(addRoomMembers(busy, storage, room, alice, [dan])).rejects.toMatchObject({
    code: "list-changed",
    people: [eve],
  });
  expect(p.letIn(eve)).toBe(0);
  expect(p.letIn(dan)).toBeGreaterThan(0);
});
it("does not let somebody removed back in when the old member list returns", async () => {
  const p = await changedList(".acl");
  const before = p.body();
  await removeRoomMembers(p.fetch, storage, room, alice, [bob]);
  p.list(before);
  await expect(repairRoomAccess(p.fetch, storage, room, alice)).rejects.toMatchObject({
    code: "list-changed",
    people: [bob],
  });
  expect(p.letIn(bob)).toBe(0);
  // Taking them off again is all it needs.
  await removeRoomMembers(p.fetch, storage, room, alice, [bob]);
  await repairRoomAccess(p.fetch, storage, room, alice);
});
