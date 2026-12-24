// AUTHORED-BY Claude Opus 5.6
// A pod that uses ACP. Photos used to take every file there as shared with nobody, so a shared
// album opened without any of its photos, and nobody was told.
import { afterEach, expect, it, vi } from "vitest";
import { endAccess, sharedWith } from "../src/apps/photos/lib/data/access";

const POD = "https://photos-acp.example/alice/";
const OWNER = `${POD}profile/card#me`;
const BOB = "https://bob.example/#me";
const FILE = `${POD}photos/items/one.ttl`;
const control = (who: string, modes: string) =>
  `[ acp:apply [ acp:allow ${modes}; acp:anyOf [ acp:agent <${who}> ] ] ]`;
const all = control(OWNER, "acl:Read, acl:Write, acl:Control");
const rules = (of: string, own: string, members: string) =>
  `@prefix acp: <http://www.w3.org/ns/solid/acp#>. @prefix acl: <http://www.w3.org/ns/auth/acl#>.
<${of}.acr> a acp:AccessControlResource; acp:resource <${of}>; acp:accessControl ${own}${members}.`;

afterEach(() => vi.unstubAllGlobals());

it("reads and ends the access that someone has to a photo", async () => {
  const documents = new Map([
    [POD, ""],
    [`${POD}photos/`, ""],
    [`${POD}photos/items/`, ""],
    [FILE, ""],
    [`${POD}.acr`, rules(POD, all, `; acp:memberAccessControl ${all}`)],
    [`${FILE}.acr`, rules(FILE, `${all}, ${control(BOB, "acl:Read")}`, "")],
  ]);
  // Nobody without an account can read the pod.
  vi.stubGlobal("fetch", async () => new Response(null, { status: 401 }));
  let version = 0;
  const server: typeof fetch = async (input, init) => {
    const url = String(input);
    const headers = new Headers({ "content-type": "text/turtle" });
    if (!url.endsWith(".acr")) headers.set("link", `<${url}.acr>; rel="acl"`);
    if (init?.method === "PUT") {
      version += 1;
      documents.set(url, String(init.body));
      return new Response(null, { status: 205, headers });
    }
    const body = documents.get(url);
    if (body === undefined) return new Response(null, { status: 404, headers });
    headers.set("etag", `"${version}-text/turtle"`);
    return new Response(init?.method === "HEAD" ? null : body, { headers });
  };
  const session = { fetch: server, webId: OWNER, storageUrl: POD, mode: "pod" } as never;
  expect(await sharedWith(session, FILE)).toEqual([{ type: "webid", id: BOB }]);
  await endAccess(session, FILE, [{ type: "webid", id: BOB }]);
  expect(await sharedWith(session, FILE)).toEqual([]);
  expect(documents.get(`${FILE}.acr`)).toContain(OWNER);
});
