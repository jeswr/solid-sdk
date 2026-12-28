// AUTHORED-BY Codex (GPT-6.1 Sol)
import { type StorageClient, StorageError } from "@jeswr/storage-client";
import { createMemoryStorage } from "@jeswr/storage-client/memory";
import { createSolidBackend } from "@jeswr/storage-client/solid";
import { type PageData, type SiteData, type StoredPage, serializePage } from "../src/index.js";
export const root = "https://pod.example/";
export const owner = `${root}profile/card#me`;
export const at = new Date("2026-11-10T12:00:00Z");
export const siteData: SiteData = {
  name: "Field notes",
  description: "Notes & discoveries",
  author: "Robin Fiction",
  theme: "paper",
  inLanguage: "en-GB",
  created: at,
  modified: at,
};
export const pageData: PageData = {
  title: "A good beginning",
  slug: "a-good-beginning",
  body: "## Welcome\n\n**Hello**, world.",
  summary: "A little introduction.",
  kind: "post",
  status: "draft",
  position: 0,
  modified: at,
};
/**
 * Stand-in for an edit made outside Publish (another client, a hand edit): writes the page source
 * directly, so tests can reach states `savePage` now refuses for a published page.
 */
export async function editSourceDirectly(
  storage: StorageClient,
  page: StoredPage,
  data: PageData,
): Promise<StoredPage> {
  const written = await storage.write(page.url, await serializePage(page.url, data), {
    ifMatch: page.etag,
    contentType: "text/turtle",
  });
  return { url: page.url, etag: written.etag as string, data };
}
const wacRoot = (webId: string) =>
  `@prefix acl: <http://www.w3.org/ns/auth/acl#>. <#owner> a acl:Authorization; acl:agent <${webId}>; acl:accessTo <${root}>; acl:default <${root}>; acl:mode acl:Read, acl:Write, acl:Control.`;
/** The Community Solid Server's rules for a new pod: the public may read only the root itself. */
const acpRoot = (webId: string) =>
  `@prefix acl: <http://www.w3.org/ns/auth/acl#>. @prefix acp: <http://www.w3.org/ns/solid/acp#>.
  <#root> a acp:AccessControlResource; acp:resource <${root}>; acp:accessControl <#owner>, <#public>; acp:memberAccessControl <#owner>.
  <#owner> a acp:AccessControl; acp:apply [ a acp:Policy; acp:allow acl:Read, acl:Write, acl:Control; acp:anyOf [ a acp:Matcher; acp:agent <${webId}> ] ].
  <#public> a acp:AccessControl; acp:apply [ a acp:Policy; acp:allow acl:Read; acp:anyOf [ a acp:Matcher; acp:agent acp:PublicAgent ] ].`;
/** Actual storage-client ETags and RDF; only the access-document HEAD seam is synthetic. */
export async function podFixture(webId = owner, model: "wac" | "acp" = "wac") {
  const suffix = model === "wac" ? ".acl" : ".acr";
  const backing = createMemoryStorage({ root, protocol: "solid" });
  await backing.create(root, null, { name: "profile", kind: "container" });
  await backing.create(
    `${root}profile/`,
    `@prefix pim: <http://www.w3.org/ns/pim/space#>. <${owner}> pim:storage <${root}>.`,
    { name: "card", contentType: "text/turtle" },
  );
  await backing.create(root, model === "wac" ? wacRoot(webId) : acpRoot(webId), {
    name: suffix,
    contentType: "text/turtle",
  });
  const calls: { url: string; method: string; body: unknown }[] = [];
  let intercept: ((url: string, init: RequestInit) => Response | undefined) | undefined;
  const fetch: typeof globalThis.fetch = async (input, init = {}) => {
    const url = input instanceof Request ? input.url : String(input);
    const method = init.method ?? "GET";
    calls.push({ url, method, body: init.body });
    const overridden = intercept?.(url, init);
    if (overridden) return overridden;
    try {
      const headers = new Headers(init.headers);
      if (method === "PUT") {
        const existing = await backing.head(url).catch((error: unknown) => {
          if (error instanceof StorageError && error.code === "not-found") return null;
          throw error;
        });
        if (existing) {
          if (headers.get("if-match") !== existing.etag) return new Response(null, { status: 412 });
          await backing.write(url, String(init.body), {
            ifMatch: existing.etag as string,
            contentType: headers.get("content-type") ?? "text/turtle",
          });
        } else {
          if (headers.get("if-none-match") !== "*") return new Response(null, { status: 412 });
          const parent = new URL(url.endsWith("/") ? "../" : "./", url).href;
          await backing.create(parent, String(init.body), {
            name: url.slice(parent.length).replace(/\/$/, ""),
            kind: url.endsWith("/") ? "container" : "resource",
            contentType: headers.get("content-type") ?? "text/turtle",
          });
        }
        return new Response(null, { status: 204 });
      }
      const result = method === "HEAD" ? await backing.head(url) : await backing.read(url);
      const responseHeaders = new Headers({
        "content-type": result.contentType ?? "text/turtle",
        etag: result.etag as string,
        ...(model === "wac" ? { "wac-allow": 'user="read write append control",public=""' } : {}),
      });
      if (!url.endsWith(suffix))
        responseHeaders.set(
          "link",
          `<${url}${suffix}>; rel="acl"${url === root ? ', <http://www.w3.org/ns/pim/space#Storage>; rel="type"' : ""}`,
        );
      if (url === root) responseHeaders.set("updates-via", "wss://pod.example/");
      return new Response(
        method === "HEAD" ? null : ((await result.bytes()) as Uint8Array<ArrayBuffer>),
        {
          headers: responseHeaders,
        },
      );
    } catch (error) {
      if (error instanceof StorageError) return new Response(null, { status: error.status ?? 500 });
      throw error;
    }
  };
  const backend = createSolidBackend({ fetch, root });
  const storage = {
    ...backing,
    head: backend.head,
    read: backend.read,
    readRdf: backend.readRdf,
    features: {
      ...backing.features,
      accessControl: {
        state: "available" as const,
        evidence: "fixture",
        detail: { model },
      },
    },
  };
  return {
    storage,
    fetch,
    calls,
    intercept(fn: typeof intercept) {
      intercept = fn;
    },
    wrap(overrides: Partial<StorageClient>): StorageClient {
      return { ...storage, ...overrides };
    },
  };
}
export type Pod = Awaited<ReturnType<typeof podFixture>>;
/** The connection drops for good after this many changes to the pod. */
export function stopping(pod: Pod, changes: number) {
  let left = changes;
  const step = () => {
    if (left-- <= 0) throw new TypeError("Failed to fetch");
  };
  const alive = () => {
    if (left < 0) throw new TypeError("Failed to fetch");
  };
  const storage: StorageClient = {
    ...pod.storage,
    write: async (...rest) => {
      step();
      return pod.storage.write(...rest);
    },
    create: async (...rest) => {
      step();
      return pod.storage.create(...rest);
    },
    delete: async (...rest) => {
      step();
      return pod.storage.delete(...rest);
    },
    head: async (...rest) => {
      alive();
      return pod.storage.head(...rest);
    },
  };
  const fetch: typeof globalThis.fetch = async (input, init) => {
    if (init?.method === "PUT") step();
    else alive();
    return pod.fetch(input, init);
  };
  return { storage, fetch };
}
/** Every file in a folder and below it, with what it says. */
export async function filesUnder(pod: Pod, folder: string): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  try {
    for await (const entry of pod.storage.listAll(folder)) {
      if (entry.kind === "container")
        for (const [url, text] of await filesUnder(pod, entry.url)) found.set(url, text);
      else found.set(entry.url, await (await pod.storage.read(entry.url)).text());
    }
  } catch (error) {
    if (!(error instanceof StorageError && error.code === "not-found")) throw error;
  }
  return found;
}
