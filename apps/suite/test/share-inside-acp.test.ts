// AUTHORED-BY Claude Opus 5.6
// A pod that uses ACP: what is left inside a folder is said as on any other pod.

import { removeCopiedGrants } from "@jeswr/pod-access/roles";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DriveSharingAdapter } from "../src/apps/drive/lib/sharing/share-adapter";
import { clearInside, insideNotice } from "../src/shell/share/inside-access";

const POD = "https://pod.example/alice/";
const OWNER = `${POD}profile/card#me`;
const BOB = "https://bob.example/#me";
const FOLDER = `${POD}drive/plans/`;
const FILE = `${FOLDER}salaries.txt`;
const OPEN = `${FOLDER}open.txt`;
const P = `@prefix acp: <http://www.w3.org/ns/solid/acp#>. @prefix acl: <http://www.w3.org/ns/auth/acl#>. @prefix ldp: <http://www.w3.org/ns/ldp#>.`;
const c = (who: string, modes: string) =>
  `[ acp:apply [ acp:allow ${modes}; acp:anyOf [ acp:agent ${who} ] ] ]`;
const all = c(`<${OWNER}>`, "acl:Read, acl:Write, acl:Control");
const acr = (r: string, own: string[], mem: string[] = []) =>
  `${P} <${r}.acr> a acp:AccessControlResource; acp:resource <${r}>; acp:accessControl ${own.join(", ")}${mem.length ? `; acp:memberAccessControl ${mem.join(", ")}` : ""}.`;
vi.mock("@jeswr/pod-access/roles", async (original) => {
  const actual = await original<typeof import("@jeswr/pod-access/roles")>();
  return { ...actual, removeCopiedGrants: vi.fn(actual.removeCopiedGrants) };
});

let docs: Map<string, string>;
const server = vi.fn<typeof fetch>(async (input, init) => {
  const url = String(input);
  const method = init?.method ?? "GET";
  const isAcr = url.endsWith(".acr");
  const headers = new Headers({
    "content-type": isAcr || url.endsWith("/") ? "text/turtle" : "text/plain",
  });
  if (!isAcr) headers.set("link", `<${url}.acr>; rel="acl"`);
  if (method === "PUT" && isAcr) {
    docs.set(url, String(init?.body));
    return new Response(null, { status: 205, headers });
  }
  const body = docs.get(url);
  if (body === undefined) return new Response(null, { status: 404, headers });
  headers.set("etag", `"${body.length}"`);
  return Object.defineProperty(new Response(method === "HEAD" ? null : body, { headers }), "url", {
    value: url,
  });
});
beforeEach(() => {
  docs = new Map([
    [POD, `${P} <${POD}> a ldp:Container; ldp:contains <${POD}drive/>.`],
    [`${POD}drive/`, `${P} <${POD}drive/> a ldp:Container; ldp:contains <${FOLDER}>.`],
    [FOLDER, `${P} <${FOLDER}> a ldp:Container; ldp:contains <${FILE}>, <${OPEN}>.`],
    [FILE, "secret"],
    [OPEN, "open"],
    [`${POD}.acr`, acr(POD, [all], [all])],
    // The folder after Bob and "anyone with the link" were taken off it.
    [`${FOLDER}.acr`, acr(FOLDER, [all], [all])],
    [`${FILE}.acr`, acr(FILE, [all, c(`<${BOB}>`, "acl:Read, acl:Write")])],
    [`${OPEN}.acr`, acr(OPEN, [all, c("acp:PublicAgent", "acl:Read")])],
  ]);
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(null, { status: 401 })),
  );
});
afterEach(() => vi.unstubAllGlobals());
const session = { fetch: server, webId: OWNER, storageUrl: POD };
it.each([
  ["Bob", { type: "webid", id: BOB }, FILE],
  ["Anyone with the link", { type: "public" }, OPEN],
] as const)("says which items inside a folder %s can still open", async (name, agent, item) => {
  const result = await new DriveSharingAdapter(session as never).clearInside(FOLDER, agent);
  expect(result.remaining).toEqual([item]);
  expect(insideNotice(name, result)).toMatchObject({ attention: true });
});

it("does not call a folder checked when its rules can't be read as WAC", async () => {
  vi.mocked(removeCopiedGrants).mockResolvedValueOnce({
    model: "acp",
    removed: [],
    remaining: [],
    failed: [],
    incomplete: false,
    unchecked: [],
    status: "done",
  });
  const result = await clearInside([FOLDER], { type: "webid", id: BOB }, session);
  expect(insideNotice("Bob", result)?.text).toContain("couldn't be checked");
});
