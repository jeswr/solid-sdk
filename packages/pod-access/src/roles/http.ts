// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex
import { parseRdf } from "@jeswr/fetch-rdf";
import type { Store } from "n3";
import { DataFactory } from "n3";
import { ACL, ACP, RDF, safeIri } from "../rdf.js";
import { roleError } from "./errors.js";
import { type RolePolicy, readPolicy } from "./rdf.js";
import type { RolesOptions } from "./types.js";

export interface Document {
  url: string;
  resource: string;
  model: "wac" | "acp";
  dataset: Store;
  policy: RolePolicy;
  etag: string | null;
}
/** Internal raw access document: privacy proofs must not lose conditions through role projection. */
export type AccessDocument = Omit<Document, "policy">;
export interface Snapshot {
  resource: string;
  resourceEtag: string | null;
  ownUrl: string;
  own: Document | undefined;
  model: "wac" | "acp";
  documents: Document[];
  /** Every request the walk made, in order, for a second walk to make all at once. */
  asked: readonly Asked[];
}
interface Asked {
  method: "HEAD" | "GET";
  url: string;
}
/**
 * Refuses (`scope`) a URL outside `root` or not in canonical form. `query` admits a query string,
 * which only read-only model detection allows on an access document (ESS addresses its ACRs as
 * `?ext=acr`); every path that writes keeps refusing it.
 */
export function scoped(url: string, root: string, query = false): string {
  safeIri(url);
  const parsed = new URL(url);
  const base = new URL(root);
  if (
    !/^https?:$/.test(parsed.protocol) ||
    parsed.username ||
    parsed.password ||
    (parsed.search && !query) ||
    parsed.hash ||
    /%(?:2f|5c|2e|25|00)/i.test(parsed.pathname) ||
    parsed.href !== url ||
    parsed.origin !== base.origin ||
    !base.pathname.endsWith("/") ||
    !parsed.pathname.startsWith(base.pathname)
  )
    throw roleError("scope", url, "Access URL is outside the selected root or is not canonical");
  return url;
}
function links(headers: Headers, base: string, rel: string): string[] {
  const result: string[] = [];
  for (const part of (headers.get("link") ?? "").split(/,(?=\s*<)/)) {
    const target = /^\s*<([^<>]*)>/.exec(part)?.[1];
    if (target === undefined) continue;
    const params = new Map<string, string>();
    for (const match of part.matchAll(/;\s*([\w-]+)\s*=\s*(?:"([^"]*)"|([^;,\s]+))/g))
      params.set((match[1] as string).toLowerCase(), match[2] ?? (match[3] as string));
    if (params.has("anchor"))
      throw roleError("invalid-response", base, "Anchored access links are ambiguous");
    if ((params.get("rel") ?? "").split(/\s+/).includes(rel))
      result.push(new URL(target, base).href);
  }
  return [...new Set(result)];
}
export async function request(
  url: string,
  options: Pick<RolesOptions, "fetch">,
  init: RequestInit,
): Promise<Response> {
  const response = await options.fetch(url, { ...init, redirect: "error", cache: "no-store" });
  if (response.redirected || (response.url && response.url !== url))
    throw roleError("scope", url, "Access fetch redirected");
  return response;
}
export function requireOk(response: Response, url: string): void {
  if (response.status === 412) throw roleError("conflict", url, "Access document changed (412)");
  if (!response.ok)
    throw roleError("invalid-response", url, `Access request failed (${response.status})`);
}
const READ_POLICY = { accept: "text/turtle, application/ld+json;q=0.9" };
/**
 * Run `walk` with the requests it is expected to make already sent, all together. The walk still
 * takes each answer in its own order and through the same checks; a request that was not
 * expected, or is made twice, goes out as usual. Nothing is asked before `walk` begins, so its
 * answers are as fresh as those of a walk that asks one at a time.
 */
async function askedAhead<T, O extends Pick<RolesOptions, "fetch">>(
  expected: readonly Asked[],
  options: O,
  walk: (options: O) => Promise<T>,
): Promise<T> {
  const answers = new Map<string, Promise<Response>>();
  for (const { method, url } of expected) {
    const answer = options.fetch(url, {
      method,
      ...(method === "GET" && { headers: READ_POLICY }),
      redirect: "error",
      cache: "no-store",
    });
    // Reported by the walk, if it gets there.
    answer.catch(() => {});
    answers.set(`${method} ${url}`, answer);
  }
  const fetch: typeof globalThis.fetch = (input, init) => {
    const key = `${init?.method ?? "GET"} ${String(input)}`;
    const answer = answers.get(key);
    answers.delete(key);
    return answer ?? options.fetch(input, init);
  };
  try {
    return await walk({ ...options, fetch });
  } finally {
    for (const answer of answers.values())
      void answer.then((response) => response.body?.cancel()).catch(() => {});
  }
}
/** Decode a streamed access-document body, refusing more than 1 MiB of raw bytes or invalid UTF-8. */
export async function boundedBody(
  response: { body: ReadableStream<Uint8Array> | null },
  url: string,
): Promise<string> {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let length = 0;
  let text = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > 1_048_576) {
        await reader.cancel();
        throw roleError("invalid-response", url, "Access document exceeds 1 MiB");
      }
      text += decoder.decode(value, { stream: true });
    }
    return text + decoder.decode();
  } finally {
    reader.releaseLock();
  }
}
const mismatches = new WeakMap<object, "wac" | "acp">();
const mixed = new WeakSet<object>();
const unsupportedAcp = new WeakSet<object>();
/** Internal classification of policy projection refusals, preserving transport/parser failures. */
export function isUnsupportedAcpPolicy(error: unknown): boolean {
  return unsupportedAcp.has(error as object);
}
/**
 * Whether `error` is a refusal for access documents that mix models (both vocabularies in one
 * document, or ancestors of different models), so the resource's model cannot be decided.
 */
export function isMixedModel(error: unknown): boolean {
  // WeakSet lookups of non-objects are simply misses.
  return mixed.has(error as object);
}
function mixedModels(url: string, message: string) {
  const error = roleError("invalid-response", url, message);
  mixed.add(error);
  return error;
}
/** The model a resource really uses when `load` refused it for differing from a pinned model. */
export function mismatchedModel(error: unknown): "wac" | "acp" | undefined {
  // WeakMap lookups of non-objects are simply misses.
  return mismatches.get(error as object);
}
/**
 * Own ACL or nearest WAC ancestor; ACP collects member controls through the root. With a pinned
 * `options.model`, a resource that uses the other model is refused (`unsupported`), so nothing
 * planned from this snapshot can write that model's documents. `expected` names requests to send
 * together at the start, such as the ones an earlier walk of the same resource `asked`.
 */
export async function load(
  resource: string,
  options: RolesOptions,
  expected: readonly Asked[] = [],
): Promise<Snapshot> {
  // Outside detection the resource's own advertised document always sets the model.
  const snapshot = await askedAhead(
    expected,
    options,
    async (ahead) => (await discover(resource, ahead, false)) as Snapshot,
  );
  if (options.model !== undefined && snapshot.model !== options.model) {
    const error = roleError(
      "unsupported",
      resource,
      `Resource uses the ${snapshot.model} access model, not the required ${options.model} model`,
    );
    mismatches.set(error, snapshot.model);
    throw error;
  }
  return snapshot;
}
/**
 * Read-only model detection through the same discovery walk as `load`. It builds no policies (so
 * a policy this layer cannot map still reports its model) and admits a query on an access
 * document's URL, as ESS uses for its ACRs. It fails closed: only an existing, non-empty access
 * document decides the model, so a missing or empty one never counts as WAC, and a walk that
 * finds no deciding document reports "unknown". Refuses `unsupported` when the resource advertises
 * no access document; every other failure (including mixed models, see `isMixedModel`) is thrown.
 */
export async function detectModel(
  resource: string,
  options: Pick<RolesOptions, "fetch" | "root">,
): Promise<{ model: "wac" | "acp" | "unknown"; ownUrl: string }> {
  const { model, ownUrl } = await discover(resource, options, true);
  return { model: model ?? "unknown", ownUrl };
}
/**
 * Read ACRs without projecting conditional/deny policies into roles. Privacy proofs opt into
 * requireAncestorAccess: every existing walked resource must advertise readable access rules.
 */
export async function readAccessDocuments(
  resource: string,
  options: Pick<RolesOptions, "fetch" | "root"> & { requireAncestorAccess?: boolean },
) {
  const snapshot = await discover(resource, options, true);
  return { model: snapshot.model ?? "unknown", ownUrl: snapshot.ownUrl, documents: snapshot.raw };
}
/**
 * Bounded HEAD walk shared with records-folder discovery. Only strict privacy proofs may skip
 * not-yet-created folders at the start; a missing parent of an existing resource is never skipped.
 */
export async function* walkResources(
  resource: string,
  options: Pick<RolesOptions, "fetch" | "root"> & { requireAncestorAccess?: boolean },
) {
  const root = options.root ?? `${new URL(resource).origin}/`;
  scoped(root, root);
  scoped(resource, root);
  let current = resource;
  let found = false;
  for (let depth = 0; ; depth++) {
    if (depth === 64)
      throw roleError("invalid-response", resource, "Ancestor walk exceeds 64 documents");
    const head = await request(current, options, { method: "HEAD" });
    if (
      !(
        options.requireAncestorAccess &&
        !found &&
        head.status === 404 &&
        current.endsWith("/") &&
        current !== root
      )
    ) {
      found = true;
      yield { resource: current, head };
    }
    if (current === root) break;
    current = scoped(new URL(current.endsWith("/") ? ".." : ".", current).href, root);
  }
}
async function discover(
  resource: string,
  options: Pick<RolesOptions, "fetch" | "root" | "implementation"> & {
    requireAncestorAccess?: boolean;
  },
  detecting: boolean,
): Promise<
  Omit<Snapshot, "model"> & { model: Snapshot["model"] | undefined; raw: AccessDocument[] }
> {
  const root = options.root ?? `${new URL(resource).origin}/`;
  const documents: Document[] = [];
  const raw: AccessDocument[] = [];
  const asked: Asked[] = [];
  let ownUrl = "";
  let resourceEtag: string | null = null;
  let own: Document | undefined;
  let model: "wac" | "acp" | undefined;
  for await (const { resource: current, head } of walkResources(resource, options)) {
    asked.push({ method: "HEAD", url: current });
    const strictAncestor = options.requireAncestorAccess;
    const parentRefusal = ({ status } = { status: 0 }) =>
      roleError(
        "invalid-response",
        current,
        (current === root
          ? `The server's root access rules are unreadable at ${current}`
          : `The server's parent access rules can't be checked at ${current}`) +
          // A server that is down or busy may answer next time: callers can tell it apart.
          (status >= 500 || status === 429 ? ` (${status}, try again)` : ""),
      );
    if (strictAncestor && !head.ok) throw parentRefusal(head);
    requireOk(head, current);
    if (current === resource) resourceEtag = head.headers.get("etag");
    const endpoints = [
      ...new Set([
        ...links(head.headers, current, "acl"),
        ...links(head.headers, current, `${ACP}accessControl`),
      ]),
    ];
    if (endpoints.length > 1)
      throw roleError("invalid-response", current, "Multiple access endpoints");
    const endpoint = endpoints[0];
    if (strictAncestor && endpoint === undefined) throw parentRefusal();
    if (current === resource && endpoint === undefined)
      throw roleError("unsupported", resource, "Resource advertises no access document");
    if (endpoint !== undefined) {
      scoped(endpoint, root, detecting);
      asked.push({ method: "GET", url: endpoint });
      const response = await request(endpoint, options, { headers: READ_POLICY });
      const exists = response.status !== 404;
      if (strictAncestor && exists && !response.ok) throw parentRefusal(response);
      if (exists) {
        requireOk(response, endpoint);
        if (response.status !== 200)
          throw roleError(
            "invalid-response",
            endpoint,
            "A complete access representation is required",
          );
      }
      const dataset = await parseRdf(
        exists ? await boundedBody(response, endpoint) : "",
        exists ? response.headers.get("content-type") : null,
        { baseIRI: endpoint },
      );
      if (dataset.size > 10_000)
        throw roleError("invalid-response", endpoint, "Access document exceeds 10000 quads");
      for (const q of dataset)
        for (const term of [q.subject, q.predicate, q.object, q.graph])
          if (term.termType === "NamedNode") safeIri(term.value);
      const acp =
        [...dataset].some(
          (q) =>
            q.predicate.value.startsWith(ACP) ||
            (q.object.termType === "NamedNode" && q.object.value.startsWith(ACP)),
        ) ||
        links(head.headers, current, "type").includes(`${ACP}AccessControlResource`) ||
        links(response.headers, endpoint, "type").includes(`${ACP}AccessControlResource`) ||
        links(head.headers, current, `${ACP}accessControl`).length > 0 ||
        (!exists && endpoint.endsWith(".acr"));
      const wac =
        dataset.match(
          null,
          DataFactory.namedNode(`${RDF}type`),
          DataFactory.namedNode(`${ACL}Authorization`),
        ).size > 0;
      if (acp && wac) throw mixedModels(endpoint, "Mixed access-control vocabularies");
      const detected = acp ? "acp" : "wac";
      if (current === resource) ownUrl = endpoint;
      // Detection decides only from an existing, non-empty document; a missing or empty one says
      // nothing about the model, so the walk goes on to the nearest ancestor that does. A
      // non-empty document with neither ACP terms nor a WAC authorization is not evidence of
      // either model: detection stops there and reports unknown (fail closed).
      if (detecting && exists && dataset.size > 0 && !acp && !wac)
        return { resource, resourceEtag, ownUrl, own, model: undefined, documents, asked, raw };
      const decides = !detecting || (exists && dataset.size > 0);
      if (decides) {
        if (model && exists && detected !== model)
          throw mixedModels(endpoint, "Mixed ancestor access models");
        model ??= detected;
      }
      if (exists)
        raw.push({
          url: endpoint,
          resource: current,
          model: detected,
          dataset,
          etag: response.headers.get("etag"),
        });
      if (exists && !detecting) {
        // Outside detection every document decides, so the model is set.
        const settled = model as "wac" | "acp";
        let policy: RolePolicy;
        try {
          policy = readPolicy(
            dataset,
            current,
            endpoint,
            settled,
            options.implementation ?? "css",
            resource,
          );
        } catch (error) {
          if (settled === "acp") unsupportedAcp.add(error as object);
          throw error;
        }
        const document: Document = {
          url: endpoint,
          resource: current,
          model: settled,
          dataset,
          policy,
          etag: response.headers.get("etag"),
        };
        documents.push(document);
        if (current === resource) own = document;
      }
      if (exists && decides && model === "wac") break;
    }
  }
  return { resource, resourceEtag, ownUrl, own, model, documents, asked, raw };
}
