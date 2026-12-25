// AUTHORED-BY Claude Opus 5.6
// A pod that uses ACP. Photos used to take every file there as shared with nobody, so a shared
// album opened without any of its photos, and nobody was told.
import { afterEach, expect, it, vi } from "vitest";
import { endAccess, sharedFromHere, sharedWith } from "../src/apps/photos/lib/data/access";
import { refusalMessage } from "../src/lib/wac-view";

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

function pod(own: string, anyoneReads = false) {
  const documents = new Map([
    [POD, ""],
    [`${POD}photos/`, ""],
    [`${POD}photos/items/`, ""],
    [FILE, ""],
    [`${POD}.acr`, rules(POD, all, `; acp:memberAccessControl ${all}`)],
    [`${FILE}.acr`, rules(FILE, own, "")],
  ]);
  vi.stubGlobal("fetch", async () => new Response(null, { status: anyoneReads ? 200 : 401 }));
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
  return { session, documents };
}

it("reads and ends the access that someone has to a photo", async () => {
  const { session, documents } = pod(`${all}, ${control(BOB, "acl:Read")}`);
  expect(await sharedWith(session, FILE)).toEqual([{ type: "webid", id: BOB }]);
  await endAccess(session, FILE, [{ type: "webid", id: BOB }]);
  expect(await sharedWith(session, FILE)).toEqual([]);
  expect(documents.get(`${FILE}.acr`)).toContain(OWNER);
});

it("lets albums change where anyone can read the storage, without calling them unshared", async () => {
  const { session } = pod(all, true);
  await expect(sharedWith(session, FILE)).rejects.toThrow();
  expect(await sharedFromHere(session, FILE)).toEqual([]);
});

// Taken as shared with nobody, removing the photo left Bob's access in place and said nothing.
it("stops when a rule that depends on the app stands beside someone's access", async () => {
  const { session } = pod(
    `${all}, ${control(BOB, "acl:Read")}, [ acp:apply [ acp:allow acl:Read; acp:anyOf [ acp:agent <${BOB}>; acp:client <https://app.example/id> ] ] ]`,
  );
  const error = await sharedFromHere(session, FILE).catch((reason: unknown) => reason);
  expect(refusalMessage(error)).toBe("This has access rules that can't be shown or changed here.");
});

it("doesn't change an album while its rules can't be read", async () => {
  const { session } = pod(all);
  const offline = {
    ...(session as object),
    fetch: async () => new Response(null, { status: 503 }),
  };
  await expect(sharedFromHere(offline as never, FILE)).rejects.toThrow();
});
