// AUTHORED-BY Claude Opus 5.6
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PrivateIndexAccessError } from "../../src/apps/docs/lib/model/errors";
import { verifyPrivateIndexAccess } from "../../src/apps/docs/lib/model/type-index-access";

const root = "https://pod.example/robin/";
const owner = `${root}profile/card#me`;
const description = "https://pod.example/.well-known/solid";
const index = `${root}settings/privateTypeIndex.ttl`;

/** A stock Community Solid Server pod with ACP: new files get no access document of their own. */
function pod(
  member: string,
  resources = [root, `${root}settings/`, index],
  link = "acl",
  described = description,
) {
  const rules = `@prefix acl: <http://www.w3.org/ns/auth/acl#>.
    @prefix acp: <http://www.w3.org/ns/solid/acp#>.
    <#root> a acp:AccessControlResource; acp:resource <${root}>;
      acp:accessControl <#owner>, <#public>; acp:memberAccessControl <#member>.
    <#public> a acp:AccessControl; acp:apply [ a acp:Policy; acp:allow acl:Read;
      acp:anyOf [ a acp:Matcher; acp:agent acp:PublicAgent ] ].
    <#owner> a acp:AccessControl; acp:apply [ a acp:Policy;
      acp:allow acl:Read, acl:Write, acl:Control;
      acp:anyOf [ a acp:Matcher; acp:agent <${owner}> ] ].
    <#member> a acp:AccessControl; acp:apply [ a acp:Policy;
      acp:allow acl:Read, acl:Write, acl:Control;
      acp:anyOf [ a acp:Matcher; acp:agent ${member} ] ].`;
  return vi.fn<typeof fetch>(async (input, init) => {
    const url = String(input instanceof Request ? input.url : input);
    const suffix = link === "acl" ? ".acr" : ".policy";
    const rel = link === "acl" ? "acl" : "http://www.w3.org/ns/solid/acp#accessControl";
    const body = url === `${root}${suffix}` ? rules : resources.includes(url) ? "" : undefined;
    const headers = new Headers({ "content-type": "text/turtle", etag: '"1"' });
    headers.append("link", `<${url}${suffix}>; rel="${rel}"`);
    if (url === root) {
      headers.append("link", '<http://www.w3.org/ns/pim/space#Storage>; rel="type"');
      headers.append(
        "link",
        `<${described}>; rel="http://www.w3.org/ns/solid/terms#storageDescription"`,
      );
    }
    if (body === undefined) return new Response(null, { status: 404, headers });
    return new Response(init?.method === "HEAD" ? null : body, { headers });
  });
}

describe("a private index on an ACP pod", () => {
  beforeEach(() => {
    // The server's public description; anything else asked without credentials is refused.
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) =>
      String(input) === description
        ? new Response(`<${root}> a <http://www.w3.org/ns/pim/space#Storage>.`, {
            headers: { "content-type": "text/turtle" },
          })
        : new Response(null, { status: 401 }),
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("accepts an index that only the owner can reach, before and after it exists", async () => {
    const fetch = pod(`<${owner}>`);
    await expect(verifyPrivateIndexAccess(index, owner, root, fetch)).resolves.toBeUndefined();
    // Nothing outside the pod is asked with the session.
    for (const [input] of fetch.mock.calls)
      expect(String(input instanceof Request ? input.url : input).startsWith(root)).toBe(true);
    // Without a settings folder the root's member rules decide, though its own listing is public.
    await expect(
      verifyPrivateIndexAccess(index, owner, root, pod(`<${owner}>`, [root])),
    ).resolves.toBeUndefined();
  });

  it.each([
    ["everyone", "acp:PublicAgent"],
    ["another person", "<https://eve.example/#me>"],
  ])("refuses one that %s can reach", async (_, member) => {
    await expect(verifyPrivateIndexAccess(index, owner, root, pod(member))).rejects.toThrow(
      PrivateIndexAccessError,
    );
  });

  it("asks nothing of another server that the pod says describes it", async () => {
    const outside = vi.fn(async () => new Response(null, { status: 401 }));
    vi.stubGlobal("fetch", outside);
    const elsewhere = pod(`<${owner}>`, undefined, "acl", "https://elsewhere.example/about");
    await verifyPrivateIndexAccess(index, owner, root, elsewhere).catch(() => {});
    for (const [input] of [...outside.mock.calls, ...elsewhere.mock.calls] as unknown[][])
      expect(String(input instanceof Request ? input.url : input).startsWith(root)).toBe(true);
  });

  it("refuses when an ACP relation names a document that does not exist", async () => {
    await expect(
      verifyPrivateIndexAccess(index, owner, root, pod(`<${owner}>`, undefined, "acp")),
    ).rejects.toThrow(PrivateIndexAccessError);
  });
});
