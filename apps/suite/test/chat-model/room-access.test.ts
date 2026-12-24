// AUTHORED-BY Claude Opus 5.6
import { readAcp } from "@jeswr/pod-access";
import { Store } from "n3";
import { expect, it } from "vitest";
import {
  addRoomMembers,
  createRoom,
  memberContainer,
  removeRoomMembers,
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
  expect(p.files.get(document)?.etag).toBe('"theirs"');
});

it("writes no rules when it cannot tell, or cannot write, the kind a pod uses", async () => {
  const other = pod(rootAcr(ACP));
  await expect(createRoom(other.fetch, storage, "team", input)).rejects.toMatchObject({
    code: "access-unsupported",
  });
  expect(other.files.has(`${room}.acr`)).toBe(false);
  const down = pod(rootAcr());
  down.failing.add(`${storage}.acr`);
  await expect(createRoom(down.fetch, storage, "team", input)).rejects.toThrow();
  expect(down.files.has(`${room}.acr`)).toBe(false);
  // Asked again once the pod answers: a failure is not remembered.
  down.failing.clear();
  await createRoom(down.fetch, storage, "team-two", input);
  expect(await down.access(`${storage}chat/rooms/team-two/`)).toMatchObject({ [bob]: reads });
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
