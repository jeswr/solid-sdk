// AUTHORED-BY Claude Opus 5.5
// pod-access and pod-media-store together, over the real Solid backend behind a reactive
// (anonymous-first) fetch. A publicly readable WAC container answers the anonymous HEAD with
// `user="read",public="read"`, which storage-client reports as `allow: null` (no WAC evidence).
// The media store must still see "exposed", the refusal no `allowUnknownExposureFor` lifts,
// and never the overridable "unknown".
import { checkOwnerOnly, checkOwnerOnlyAuto } from "@jeswr/pod-access";
import { exposureFromOwnerOnly } from "@jeswr/pod-media-store";
import { deriveFeatures } from "@jeswr/storage-capabilities";
import { createSolidBackend } from "@jeswr/storage-client/solid";
import { expect, test, vi } from "vitest";

const ROOT = "https://pod.example/";
const LIBRARY = `${ROOT}media/`;
const ACL_URL = `${LIBRARY}.acl`;
const OWNER = `${ROOT}profile/card#me`;
const OWNER_RULE = `@prefix acl: <http://www.w3.org/ns/auth/acl#>.
<#owner> a acl:Authorization; acl:agent <${OWNER}>; acl:accessTo <${LIBRARY}>;
  acl:default <${LIBRARY}>; acl:mode acl:Read, acl:Write, acl:Control.
`;
const PUBLIC_RULE = `<#public> a acl:Authorization; acl:agentClass <http://xmlns.com/foaf/0.1/Agent>;
  acl:accessTo <${LIBRARY}>; acl:default <${LIBRARY}>; acl:mode acl:Read.
`;

function pod(acl: string, publicRead: boolean) {
  const answer = (method: string, url: string, authenticated: boolean) => {
    if (url === LIBRARY && (method === "HEAD" || method === "GET")) {
      if (!authenticated && !publicRead) return new Response(null, { status: 401 });
      return new Response(null, {
        status: 200,
        headers: {
          "content-type": "text/turtle",
          link: `<http://www.w3.org/ns/ldp#BasicContainer>; rel="type", <${ACL_URL}>; rel="acl"`,
          "wac-allow": authenticated
            ? `user="read write append control",public="${publicRead ? "read" : ""}"`
            : 'user="read",public="read"',
        },
      });
    }
    if (url === ACL_URL && (method === "HEAD" || method === "GET")) {
      if (!authenticated) return new Response(null, { status: 401 });
      return new Response(method === "GET" ? acl : null, {
        status: 200,
        headers: { "content-type": "text/turtle", etag: '"1"' },
      });
    }
    return new Response(null, { status: 404 });
  };
  const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const first = answer(method, url, false);
    return first.status === 401 ? answer(method, url, true) : first;
  });
  const features = deriveFeatures({
    protocol: "solid",
    id: ROOT,
    root: ROOT,
    owner: null,
    descriptionUrl: null,
    services: [],
    capabilities: [],
    sources: ["probe"],
    fetchedAt: 0,
    maxAgeMs: 3_600_000,
    etag: null,
    verificationMethods: [],
  });
  return createSolidBackend({
    fetch,
    root: ROOT,
    features: {
      ...features,
      accessControl: { state: "available", detail: { model: "wac" }, evidence: "test" },
    },
  });
}

test("a public-read WAC library probed anonymously is exposed, not unknown", async () => {
  const storage = pod(OWNER_RULE + PUBLIC_RULE, true);
  expect((await storage.head(LIBRARY, { revalidate: true })).allow).toBeNull();
  const explicit = exposureFromOwnerOnly((url) =>
    checkOwnerOnly({ storage, url, ownerWebId: OWNER }),
  );
  const auto = exposureFromOwnerOnly((url) =>
    checkOwnerOnlyAuto({ storage, url, ownerWebId: OWNER }),
  );
  expect(await explicit(LIBRARY)).toBe("exposed");
  expect(await auto(LIBRARY)).toBe("exposed");
});

test("an owner-only library answered with WAC evidence is private", async () => {
  const storage = pod(OWNER_RULE, false);
  const check = exposureFromOwnerOnly((url) => checkOwnerOnly({ storage, url, ownerWebId: OWNER }));
  expect(await check(LIBRARY)).toBe("private");
});
