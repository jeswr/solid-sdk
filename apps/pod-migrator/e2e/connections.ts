// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY GPT-6.1 Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
// Only loaded by Vite's explicit --mode screens development server.
import type { AuthEvent, AuthEventType, Identity, PodAuth } from "@jeswr/pod-auth";
import { PodConnection } from "../src/auth/connections.js";

const terms = "http://www.w3.org/ns/solid/terms#";
const old = "https://storage.inrupt.com/5f8a2c1e-0b7d-4e7a-9a35-1f2f0c6d9b10/";
const fresh = "https://alice.solidcommunity.net/";
/** A move from PodSpaces to solidcommunity.net, with what each account says about itself. */
const accounts = {
  source: {
    webId: "https://id.inrupt.com/alice",
    root: old,
    documents: {
      "https://id.inrupt.com/alice": `<https://id.inrupt.com/alice> <http://www.w3.org/ns/pim/space#storage> <${old}>;
        <http://xmlns.com/foaf/0.1/name> "Alice Example"; <${terms}publicTypeIndex> <${old}settings/index.ttl>.`,
      [`${old}settings/index.ttl`]: ["contacts/", "photos/"]
        .map(
          (path, index) =>
            `<#${index}> a <${terms}TypeRegistration>; <${terms}forClass> <${
              index
                ? "https://schema.org/Photograph"
                : "http://www.w3.org/2006/vcard/ns#AddressBook"
            }>; <${terms}instanceContainer> <${old}${path}>.`,
        )
        .join("\n"),
    } as Record<string, string>,
  },
  target: {
    webId: `${fresh}profile/card#me`,
    root: fresh,
    documents: {
      [`${fresh}profile/card`]: `<#me> <http://www.w3.org/ns/pim/space#storage> <${fresh}>; <${terms}publicTypeIndex> <${fresh}settings/publicTypeIndex.ttl>.`,
      [`${fresh}settings/publicTypeIndex.ttl`]: `<> a <${terms}TypeIndex>.`,
    } as Record<string, string>,
  },
};

/** Just enough of a pod for the account's own documents: read, and replace with an ETag. */
function smallPod(root: string, documents: Record<string, string>): typeof fetch {
  let version = 1;
  return async (input, init) => {
    const request = new Request(input, init);
    const url = request.url.split("#")[0] as string;
    const headers = {
      "content-type": "text/turtle",
      etag: `"${version}"`,
      "wac-allow": 'user="read write append control",public="read"',
      link: `<${url}.acl>; rel="acl"${
        url === root
          ? ', <http://www.w3.org/ns/pim/space#Storage>; rel="type", <https://solidcommunity.net/.well-known/solid>; rel="http://www.w3.org/ns/solid/terms#storageDescription"'
          : ""
      }`,
    };
    if (request.method === "PUT") {
      documents[url] = await request.text();
      version++;
      return new Response(null, { status: 205 });
    }
    const body = documents[url];
    if (body === undefined && !(url.startsWith(root) && url.endsWith("/")))
      return new Response(null, { status: 404 });
    return new Response(request.method === "HEAD" ? null : (body ?? ""), { headers });
  };
}

export function createConnections(): [PodConnection, PodConnection] {
  const signedOutSide = new URLSearchParams(location.search).get("signed-out");
  const make = (side: "source" | "target"): PodConnection => {
    const signedOut = signedOutSide === "both" || signedOutSide === side;
    const { webId, root, documents } = accounts[side];
    const publicFetch = smallPod(root, documents);
    let identity: Identity | null = signedOut
      ? null
      : {
          webId,
          subject: webId,
          issuer: side === "source" ? "https://login.inrupt.com/" : "https://solidcommunity.net/",
          clientId: "https://app.example/clientid.jsonld",
          protocol: "solid-oidc",
          storages: [root],
        };
    const listeners = new Map<AuthEventType, Set<(event: AuthEvent) => void>>();
    const auth: PodAuth = {
      fetch: publicFetch,
      nonInteractiveFetch: publicFetch,
      fetchFor: () => publicFetch,
      retireIfOwnedBy: async () => ({ retired: false, reason: "missing-grant" }),
      restore: async () => identity,
      remembered: async () => [],
      identity: async () => identity,
      login: async () => {
        throw new Error("Screenshot accounts do not sign in");
      },
      logout: async () => {
        identity = null;
        for (const handler of listeners.get("logout") ?? [])
          handler({ type: "logout", identity: null, timestamp: Date.now() });
      },
      on: (type, handler) => {
        const handlers = listeners.get(type) ?? new Set();
        listeners.set(type, handlers);
        handlers.add(handler);
        return () => {
          handlers.delete(handler);
        };
      },
    };
    return new PodConnection(side, async () => auth, publicFetch);
  };
  return [make("source"), make("target")];
}
