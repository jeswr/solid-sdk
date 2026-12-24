// AUTHORED-BY Claude Opus 5.6
import { readAcp } from "@jeswr/pod-access";
import { Store } from "n3";
import { expect, it } from "vitest";
import {
  addRoomMembers,
  createRoom,
  memberContainer,
  removeRoomMembers,
  repairRoomAccess,
  roomContainer,
} from "../../src/apps/chat/lib/model";
import { parseChat, serializeChat } from "../../src/apps/chat/lib/model/rdf";
import { buildRoomAcl } from "../../src/apps/chat/lib/model/rooms";

const [alice, bob, carol] = ["alice", "bob", "carol"].map((n) => `https://${n}.example/#me`) as [
  string,
  string,
  string,
];
const storage = "https://pod.example/alice/";
const room = roomContainer(`${storage}chat/rooms/team/`);
const at = new Date("2026-12-24T09:00:00Z");
const input = { name: "Team", creator: alice, created: at, members: [bob] };
const ACP = "http://www.w3.org/ns/solid/acp#";
const ACL = "http://www.w3.org/ns/auth/acl#";
/** The root rules Community Solid Server writes for a new pod, granting `modes`' own terms. */
const rootAcr = (modes = ACL) => `
  @prefix acp: <${ACP}>.
  <#root> a acp:AccessControlResource; acp:resource <./>;
    acp:accessControl <#fullOwnerAccess>, <#publicReadAccess>;
    acp:memberAccessControl <#fullOwnerAccess>.
  <#publicReadAccess> a acp:AccessControl; acp:apply [ a acp:Policy; acp:allow <${modes}Read>;
    acp:anyOf [ a acp:Matcher; acp:agent acp:PublicAgent ] ].
  <#fullOwnerAccess> a acp:AccessControl; acp:apply [ a acp:Policy;
    acp:allow <${modes}Read>, <${modes}Write>, <${modes}Control>;
    acp:anyOf [ a acp:Matcher; acp:agent <${alice}> ] ].`;

/** A pod whose access documents are named `.acr`, as Community Solid Server's are with ACP. */
function pod(root: string | undefined) {
  const files = new Map<string, { body: string; etag: string }>([
    [storage, { body: "", etag: '"root"' }],
  ]);
  if (root !== undefined) files.set(`${storage}.acr`, { body: root, etag: '"acr"' });
  let version = 0;
  const failing = new Set<string>();
  const fetch: typeof globalThis.fetch = async (target, init = {}) => {
    const request = new Request(target, { ...init, redirect: "manual" });
    const { url, method, headers } = request;
    if (failing.has(url)) return new Response(null, { status: 503 });
    const existing = files.get(url);
    const links = [...(url.endsWith(".acr") ? [] : [`<${url}.acr>; rel="acl"`])];
    const answer = (status: number, etag = existing?.etag, body: string | null = null) =>
      new Response(body, {
        status,
        headers: {
          "content-type": "text/turtle",
          ...(links.length ? { link: links.join(", ") } : {}),
          ...(etag ? { etag } : {}),
        },
      });
    if (method === "HEAD" || method === "GET") {
      if (!existing) return answer(404);
      let body = existing.body;
      if (url.endsWith("/")) {
        body += `<${url}> a <http://www.w3.org/ns/ldp#BasicContainer>, <http://www.w3.org/ns/ldp#Container>.\n`;
        for (const child of files.keys())
          if (child !== url && child.startsWith(url) && !child.slice(url.length, -1).includes("/"))
            body += `<${url}> <http://www.w3.org/ns/ldp#contains> <${child}>.\n`;
      }
      return answer(200, existing.etag, method === "GET" ? body : null);
    }
    if (method === "DELETE") {
      if ([...files.keys()].some((child) => child !== url && child.startsWith(url)))
        return answer(409);
      files.delete(url);
      return answer(204);
    }
    if (
      headers.get("if-none-match") === "*" ? existing : headers.get("if-match") !== existing?.etag
    )
      return answer(412);
    const etag = `"${++version}"`;
    files.set(url, { body: await request.text(), etag });
    return answer(existing ? 204 : 201, etag);
  };
  const dataset = async (url: string) => {
    const document = `${url}.acr`;
    return parseChat(files.get(document)?.body ?? "", document);
  };
  /** Who may do what, from this folder's own ACP document, as its server reads it. */
  const access = async (url: string) => {
    const { grants } = readAcp(await dataset(url), url, `${url}.acr`, "css");
    const people: Record<string, string[]> = {};
    for (const { who, modes, appliesTo } of grants)
      for (const clause of who) {
        const names = clause.map((subject) => ("webId" in subject ? subject.webId : subject.kind));
        const key = names.join("+");
        people[key] = [
          ...(people[key] ?? []),
          `${appliesTo}: ${[...modes].sort().join(" ")}`,
        ].sort();
      }
    return people;
  };
  return { fetch, files, access, dataset, failing };
}
const both = (modes: string) => [`members: ${modes}`, `resource: ${modes}`];
const reads = both("read");
const owns = both("append control read write");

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

const giving = (folder: string, agent: string, how: string) => `
  <${folder}.acr#r> <${ACP}resource> <${folder}>; <${ACP}${how}> <${folder}.acr#c>.
  <${folder}.acr#c> <${ACP}apply> <${folder}.acr#p>. <${folder}.acr#p> <${ACP}anyOf> <${folder}.acr#m>;
    <${ACP}allow> <${ACL}Read>. <${folder}.acr#m> <${ACP}agent> <${agent}>.`;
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
  // What the room itself says is right either way, so a recheck of it succeeds.
  expect(await p.access(room)).toEqual({ [alice]: owns, [carol]: reads });
  await repairRoomAccess(p.fetch, storage, room, alice);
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
