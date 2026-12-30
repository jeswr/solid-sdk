// AUTHORED-BY GPT-6.3 Astra
// An HTTP fixture for exercising the real readers and writers, including preconditions,
// changed listings, auxiliary lifetimes, and failure before or after the server commits.
import { parseRdfSync } from "@jeswr/fetch-rdf";
import { buildListingDataset } from "@jeswr/ldp-container";
import {
  type EffectivePolicy,
  ownerPolicy,
  serialize,
  writeAcp,
  writeWac,
} from "@jeswr/pod-access";
import {
  createHostingAccess,
  type EventsRepositoryOptions,
  type HostingWrite,
  hostingPaths,
} from "../src/index.js";

export const storageRoot = "https://host.example/";
export const host = `${storageRoot}profile/card#me`;
export const helperOne = "https://one.example/card#me";
export const helperTwo = "https://two.example/card#me";
export const guest = "https://guest.example/card#me";
export const stranger = "https://one.example/card#other";
export const id = "9eeed969-2b30-4e66-95cd-1f80e5957f8a";
export const idA = "5448651f-54a9-4896-b19b-8a49a92262df";
export const idB = "558833fe-8a4a-482c-9bed-45375a3a4f1b";
export const guestId = "77b7fef5-a7de-4f98-8895-5848ffe2f092";

type Model = "wac" | "acp";
export interface Call {
  url: string;
  method: string;
  headers: Headers;
  init: RequestInit;
}
type Intercept = (
  request: Call,
  response?: Response,
) => Promise<Response | undefined> | Response | undefined;
interface File {
  body: string;
  etag: string;
  type: string;
}

export function rights(
  webId: string | "public" | "authenticated",
  modes: ("read" | "write" | "control" | "append")[],
  scope: "resource" | "both" | "members" = "resource",
): EffectivePolicy["grants"][number] {
  return {
    who: [
      [
        webId === "public" || webId === "authenticated"
          ? { kind: webId }
          : { kind: "agent", webId },
      ],
    ],
    except: [],
    modes: new Set(modes),
    appliesTo: scope,
    source: { url: storageRoot, node: storageRoot },
  };
}

export async function hostingPod(model: Model, options: Partial<EventsRepositoryOptions> = {}) {
  const files = new Map<string, File>();
  const reads: Call[] = [];
  const writes: Call[] = [];
  const steps: HostingWrite[] = [];
  const guard = (write: HostingWrite) => {
    steps.push(structuredClone(write));
  };
  const hooks: { before?: Intercept; after?: Intercept } = {};
  const suffix = model === "wac" ? ".acl" : ".acr";
  const paths = hostingPaths(storageRoot, id);
  let seq = 0;
  const version = () => `"v${++seq}"`;
  const parent = (url: string) => new URL(url.endsWith("/") ? ".." : ".", url).href;
  function touch(url: string) {
    const record = files.get(url);
    if (record) record.etag = version();
  }
  const put = (url: string, body = "", type = "text/turtle") => {
    if (url !== storageRoot && !url.endsWith(suffix) && !files.has(url)) touch(parent(url));
    const next = { body, etag: version(), type };
    files.set(url, next);
    return next.etag;
  };
  const get = (url: string) => {
    const file = files.get(url);
    if (!file) throw new Error(`Missing fixture ${url}`);
    return file;
  };
  function remove(url: string) {
    files.delete(url);
    files.delete(url + suffix);
    touch(parent(url));
  }
  const children = (url: string) =>
    [...files.keys()].filter(
      (key) =>
        url !== key &&
        parent(key) === url &&
        !(key.endsWith(suffix) && files.has(key.slice(0, -suffix.length))),
    );
  async function listing(url: string) {
    const store = parseRdfSync("");
    store.addQuads(
      buildListingDataset(
        url,
        children(url).map((url) => ({
          url,
          title: "",
          modified: null,
          size: null,
          contentType: null,
          types: [],
        })),
      ),
    );
    return serialize(store);
  }
  const policy = async (url: string, ...rows: EffectivePolicy["grants"]) => {
    const graph = ownerPolicy(host, url.endsWith("/"));
    graph.grants.push(...rows);
    const control = url + suffix;
    return put(control, await (model === "wac" ? writeWac : writeAcp)(graph, url, control));
  };
  put(storageRoot);
  await policy(storageRoot, rights("public", ["read"]));
  put(`${storageRoot}profile/`);
  put(`${storageRoot}profile/card`);
  async function handle({ url, method, init, headers }: Call) {
    const file = files.get(url);
    const responseHeaders = new Headers({
      "content-type": file?.type ?? "text/turtle",
      link: [
        `<${url + suffix}>; rel="acl"`,
        ...(url.endsWith("/")
          ? [
              '<http://www.w3.org/ns/ldp#BasicContainer>; rel="type"',
              '<http://www.w3.org/ns/ldp#Container>; rel="type"',
            ]
          : []),
        ...(url === storageRoot ? ['<http://www.w3.org/ns/pim/space#Storage>; rel="type"'] : []),
      ].join(", "),
    });
    if (file) responseHeaders.set("etag", file.etag);
    if (model === "wac")
      responseHeaders.set("wac-allow", 'user="read write append control",public=""');
    if (method === "GET" || method === "HEAD") {
      if (!file) return new Response(null, { status: 404 });
      const data = method === "HEAD" ? null : url.endsWith("/") ? await listing(url) : file.body;
      return new Response(data, { headers: responseHeaders });
    }
    if (method !== "PUT" && method !== "DELETE") return new Response(null, { status: 405 });
    const matches = headers.get("if-match");
    if (matches !== null ? matches !== file?.etag : headers.get("if-none-match") !== "*" || file)
      return new Response(null, { status: 412 });
    if (method === "DELETE") {
      if (!file) return new Response(null, { status: 404 });
      if (url.endsWith("/") && children(url).length) return new Response(null, { status: 409 });
      remove(url);
      return new Response(null, { status: 204 });
    }
    if (!files.has(parent(url))) return new Response(null, { status: 409 });
    const body = await new Response(init.body).text();
    const etag = put(url, body, headers.get("content-type") ?? "text/turtle");
    return new Response(null, { status: file ? 205 : 201, headers: { etag, location: url } });
  }
  const fetch: typeof globalThis.fetch = async (input, init = {}) => {
    const url = String(input);
    const method = init.method ?? "GET";
    const call = { url, method, init, headers: new Headers(init.headers) };
    (method === "HEAD" || method === "GET" ? reads : writes).push(call);
    const response = (await hooks.before?.(call)) ?? (await handle(call));
    return (await hooks.after?.(call, response)) ?? response;
  };
  const config = { fetch, storageRoot, owner: host, acpDialect: "css" as const, ...options };
  const access = createHostingAccess(config, paths.eventUrl);
  const reset = () => {
    reads.length = writes.length = steps.length = 0;
  };
  return {
    access,
    config,
    paths,
    fetch,
    reads,
    writes,
    steps,
    guard,
    hooks,
    files,
    restore(snapshot: ReadonlyMap<string, File>) {
      files.clear();
      for (const [url, value] of snapshot) files.set(url, { ...value });
      seq = Math.max(
        seq,
        ...[...snapshot.values()].map((value) => Number(value.etag.slice(2, -1))),
      );
    },
    get,
    put,
    touch,
    remove,
    children,
    policy,
    suffix,
    reset,
  };
}
export type HostingPod = Awaited<ReturnType<typeof hostingPod>>;
