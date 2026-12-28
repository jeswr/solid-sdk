// AUTHORED-BY Claude Opus 5.6
// A pod in memory that keeps access documents as they are written, for tests of who a room's rules
// let in. It enforces nothing: what the stored rules say is what is looked at.
import { readAcp } from "@jeswr/pod-access";
import { memberContainer, roomContainer } from "../src/apps/chat/lib/model";
import { parseChat, serializeChat } from "../src/apps/chat/lib/model/rdf";
import { buildRoomAcl } from "../src/apps/chat/lib/model/rooms";

export const [alice, bob, carol] = ["alice", "bob", "carol"].map(
  (n) => `https://${n}.example/#me`,
) as [string, string, string];
export const storage = "https://pod.example/alice/";
export const room = roomContainer(`${storage}chat/rooms/team/`);
export const at = new Date("2026-12-24T09:00:00Z");
export const input = { name: "Team", creator: alice, created: at, members: [bob] };
export const ACP = "http://www.w3.org/ns/solid/acp#";
export const ACL = "http://www.w3.org/ns/auth/acl#";
/** The root rules Community Solid Server writes for a new pod, granting `modes`' own terms. */
export const rootAcr = (modes = ACL) => `
  @prefix acp: <${ACP}>.
  <#root> a acp:AccessControlResource; acp:resource <./>;
    acp:accessControl <#fullOwnerAccess>, <#publicReadAccess>;
    acp:memberAccessControl <#fullOwnerAccess>.
  <#publicReadAccess> a acp:AccessControl; acp:apply [ a acp:Policy; acp:allow <${modes}Read>;
    acp:anyOf [ a acp:Matcher; acp:agent acp:PublicAgent ] ].
  <#fullOwnerAccess> a acp:AccessControl; acp:apply [ a acp:Policy;
    acp:allow <${modes}Read>, <${modes}Write>, <${modes}Control>;
    acp:anyOf [ a acp:Matcher; acp:agent <${alice}> ] ].`;

/**
 * A pod whose access documents are named `.acr`, as Community Solid Server's are with ACP, or
 * `.acl`, as they are with WAC.
 */
export function pod(root: string | undefined, name: ".acr" | ".acl" = ".acr") {
  const files = new Map<string, { body: string; etag: string }>([
    [storage, { body: "", etag: '"root"' }],
  ]);
  if (root !== undefined) files.set(`${storage}${name}`, { body: root, etag: '"acr"' });
  let version = 0;
  const failing = new Set<string>();
  const asked: string[] = [];
  const fetch: typeof globalThis.fetch = async (target, init = {}) => {
    const request = new Request(target, { ...init, redirect: "manual" });
    const { url, method, headers } = request;
    asked.push(`${method} ${url}`);
    if (failing.has(url)) return new Response(null, { status: 503 });
    const existing = files.get(url);
    const links = [...(url.endsWith(name) ? [] : [`<${url}${name}>; rel="acl"`])];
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
    const document = `${url}${name}`;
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
  /** Puts a rule of the owner's into a folder's access document, beside what is there. */
  const add = async (folder: string, rules: string) => {
    const document = `${folder}${name}`;
    const kept = files.get(document)?.body ?? "";
    files.set(document, { body: `${kept}\n${rules}`, etag: `"add${++version}"` });
  };
  return { fetch, files, access, dataset, failing, asked, add };
}
export const both = (modes: string) => [`members: ${modes}`, `resource: ${modes}`];
export const reads = both("read");
export const owns = both("append control read write");

/** An ACP rule on `folder` that lets `agent` read it (`accessControl`) or what is in it. */
export const giving = (folder: string, agent: string, how = "memberAccessControl") => `
  <${folder}.acr#r> <${ACP}resource> <${folder}>; <${ACP}${how}> <${folder}.acr#c>.
  <${folder}.acr#c> <${ACP}apply> <${folder}.acr#p>. <${folder}.acr#p> <${ACP}anyOf> <${folder}.acr#m>;
    <${ACP}allow> <${ACL}Read>. <${folder}.acr#m> <${ACP}agent> <${agent}>.`;
/** Rewrites a room's rules as they were on ACP pods before Chat wrote any in ACP's terms. */
export async function withOldRules(
  p: ReturnType<typeof pod>,
  url: string,
  people: readonly string[],
  named = people,
) {
  const folders: [string, string?][] = [[url]];
  for (const person of people) folders.push([await memberContainer(url, person), person]);
  for (const [folder, writer] of folders)
    p.files.set(`${folder}.acr`, {
      body: await serializeChat(
        buildRoomAcl(folder, `${folder}.acr`, people[0] as string, named, "v2", writer),
      ),
      etag: '"old"',
    });
}
