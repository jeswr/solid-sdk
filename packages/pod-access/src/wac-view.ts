// AUTHORED-BY Claude Opus 5.6
import { parseRdf } from "@jeswr/fetch-rdf";
import { DataFactory, Store } from "n3";
import { publicFromAbove } from "./above.js";
import { ACL, ACP, parent, serialize } from "./rdf.js";
import { boundedBody } from "./roles/http.js";
import { readAcp, writeAcp } from "./systems/acp.js";
import { readWac, writeWac } from "./systems/wac.js";
import type { EffectivePolicy, Grant, Mode, Subject } from "./types.js";

type Fetch = typeof globalThis.fetch;
type Refusal = "open" | "inherited" | "unsupported" | "unavailable" | "stale";

const refusals = new WeakMap<object, Refusal>();
const MESSAGES: Record<Refusal, string> = {
  open: "This server lets everyone read what is in this pod, so access can't be managed here.",
  inherited: "A folder above gives this access. Change it on that folder.",
  unsupported: "These access rules can't be shown or changed here.",
  unavailable: "The access rules that apply here could not be read.",
  stale: "Read the current access rules before changing them.",
};
function refuse(kind: Refusal, cause?: unknown): Error {
  const error = new Error(MESSAGES[kind], { cause });
  error.name = "WacViewRefusal";
  refusals.set(error, kind);
  return error;
}
/** Why a {@link createWacView} transport refused, or undefined for any other error. */
export function wacViewRefusal(error: unknown): Refusal | undefined {
  return typeof error === "object" && error !== null ? refusals.get(error) : undefined;
}

export interface WacViewOptions {
  /** The session's transport. */
  fetch: Fetch;
  /** The pod: rules are read from its folders only, and nothing outside it is translated. */
  root: string;
  /** Asks, without credentials, what the folders above the pod give everyone. */
  publicFetch?: Fetch | undefined;
  /**
   * A number that is another one after each write to the pod that did not go through this view, and
   * after each notice of a change. Folder rules read before it changed are not used again.
   */
  changes?: (() => number) | undefined;
}

/** The view's own reads: always from the server, and never at another address. */
const OWN_READ = { cache: "no-store", redirect: "manual" } as const;
/**
 * How long a reading may use what the folders above were just seen to give: one action checks many
 * resources in the same few folders, one after the other. Any write through the view ends this, so
 * a check made after a write always asks. Access documents are never written on the strength of it.
 */
const RECENT_MS = 2_000;
const NO_BODY = new Set([204, 205, 304]);
const PRINCIPALS = new Set<Subject["kind"]>(["agent", "public", "authenticated"]);
const viewed = (acr: string) => acr.replace(/\.acr$/, ".acl");

/** One principal's modes on the resource itself and on what is inside it. */
interface Access {
  who: Subject;
  own: Set<Mode>;
  members: Set<Mode>;
}
type AccessByPrincipal = Map<string, Access>;

/** Merge simple grants per principal; anything a WAC rule cannot say exactly is refused. */
function byPrincipal(policies: readonly EffectivePolicy[]): AccessByPrincipal {
  const result: AccessByPrincipal = new Map();
  for (const { grants, denials } of policies) {
    if (denials.length) throw refuse("unsupported");
    for (const grant of grants) {
      if (grant.except.length) throw refuse("unsupported");
      for (const clause of grant.who) {
        const who = clause[0];
        if (clause.length !== 1 || !who || !PRINCIPALS.has(who.kind)) throw refuse("unsupported");
        const key = JSON.stringify(who);
        const access = result.get(key) ?? { who, own: new Set(), members: new Set() };
        result.set(key, access);
        for (const mode of grant.modes) {
          if (grant.appliesTo !== "members") access.own.add(mode);
          if (grant.appliesTo !== "resource") access.members.add(mode);
        }
      }
    }
  }
  return result;
}

const within = (inner: ReadonlySet<Mode>, outer: ReadonlySet<Mode> | undefined) =>
  [...inner].every((mode) => outer?.has(mode));

function toPolicy(access: Iterable<Access>, url: string): EffectivePolicy {
  const grants: Grant[] = [];
  for (const { who, own, members } of access) {
    const add = (modes: Set<Mode>, appliesTo: Grant["appliesTo"]) => {
      // Write includes Append on both sides; the shorter form is the one WAC documents use.
      const stated = new Set([...modes].filter((mode) => mode !== "append" || !modes.has("write")));
      if (stated.size)
        grants.push({
          modes: stated,
          who: [[who]],
          except: [],
          appliesTo,
          source: { url, node: url },
        });
    };
    if (within(own, members) && within(members, own)) add(own, "both");
    else {
      add(own, "resource");
      add(members, "members");
    }
  }
  return { grants, denials: [] };
}

/** `work`, or the signal's reason once that is aborted. */
function unlessAborted<T>(work: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  if (!signal) return work;
  return new Promise((resolve, reject) => {
    const stop = () => reject(signal.reason);
    signal.addEventListener("abort", stop, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener("abort", stop));
  });
}

/** A short name for what the folders pass down: another one when any of it changes. */
async function fingerprint(access: AccessByPrincipal): Promise<string> {
  const stated = [...access]
    .map(([who, { own, members }]) => JSON.stringify([who, [...own].sort(), [...members].sort()]))
    .sort();
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify(stated)),
  );
  return [...new Uint8Array(digest).subarray(0, 12)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

/** The same rules without names: they are made for this answer, so nothing may refer to them. */
async function unnamed(turtle: string): Promise<string> {
  const rules = await parseRdf(turtle, "text/turtle");
  return serialize(
    new Store(
      [...rules].map(({ subject, predicate, object }) =>
        DataFactory.quad(DataFactory.blankNode(subject.value.split("#").at(-1)), predicate, object),
      ),
    ),
  );
}

/**
 * A transport that shows the pod's ACP rules (Community Solid Server dialect) as WAC documents,
 * so code written for WAC reads and changes them unmodified. On any other server requests and
 * answers pass through untouched.
 *
 * `folder/.acr` appears as `folder/.acl`, in the `Link` header and as an address:
 * - Reading it gives the COMPLETE access to the resource: its own rules and, because ACP adds
 *   rules up, those every folder above passes down. It is 404 while the resource has no document
 *   of its own, as in WAC. Its ETag also changes when what the folders pass on does.
 * - Writing it (conditionally, after reading it) replaces the resource's own rules. A document
 *   that takes away what a folder above gives is refused: ACP could not honour it.
 * - A reading may use folder rules read up to two seconds before, so a change made elsewhere shows
 *   that much later, in the ETag too. Writing an access document always reads them again, and so
 *   does the first reading after any write through the view or announced by `changes`.
 * - Where folders above the pod let everyone in, both are refused. What those folders give to
 *   signed-in or named people cannot be seen from the pod and is not shown.
 *
 * Rules WAC cannot state exactly (clients, issuers, credentials, exclusions, denials), groups and
 * application origins are refused in both directions, never approximated.
 */
export function createWacView({
  fetch,
  root,
  publicFetch = globalThis.fetch,
  changes = () => 0,
}: WacViewOptions): Fetch {
  /** Access documents by the resource they govern, and the reverse by the address shown. */
  const documents = new Map<string, string>();
  const shown = new Map<string, string>();
  /** Documents shown in full, by address and the validator given: only those may be replaced. */
  const readable = new Map<string, { etag: string; passed: string }>();
  /** What the folders passed on when a resource was last seen without rules of its own. */
  const absent = new Map<string, string>();
  /** What was last asked about the folders above, by folder. */
  const recent = new Map<
    string,
    { since: number; at: number; before: number; answer: Promise<unknown> }
  >();
  if (!new URL(root).pathname.endsWith("/")) throw new TypeError("A pod's address ends in a slash");
  let wac = false;

  /** Learn a resource's access document from its answer, and show the address it is viewed at. */
  function translateLinks(asked: string, response: Response, bodiless = false): Response {
    const link = response.headers.get("link");
    if (!link) return response;
    // After a redirect the links are those of the resource that answered.
    const resource = response.redirected ? response.url : asked;
    let changed = false;
    const translated = link
      .split(/,(?=\s*<)/)
      .map((part) => {
        const [, target, params] = /^\s*<([^<>]*)>(.*)$/s.exec(part) ?? [];
        if (target === undefined || params === undefined || /;\s*anchor\s*=/i.test(params))
          return part;
        const rel = /;\s*rel\s*=\s*(?:"([^"]*)"|([^;\s]+))/i.exec(params);
        const relations = (rel?.[1] ?? rel?.[2] ?? "").split(/\s+/);
        if (!relations.some((name) => name === "acl" || name === `${ACP}accessControl`))
          return part;
        const document = new URL(target, resource).href;
        if (!document.startsWith(root)) return part;
        if (!document.endsWith(".acr")) {
          wac ||= document.endsWith(".acl");
          return part;
        }
        documents.set(resource, document);
        shown.set(viewed(document), resource);
        changed = true;
        return `<${viewed(document)}>; rel="acl"`;
      })
      .join(", ");
    if (!changed) return response;
    const headers = new Headers(response.headers);
    headers.set("link", translated);
    const { redirected } = response;
    return Object.defineProperty(
      answer(response, bodiless ? null : response.body, headers, response.url),
      "redirected",
      { value: redirected },
    );
  }

  function answer(
    { status, statusText }: Pick<Response, "status" | "statusText">,
    body: BodyInit | null,
    headers: Headers,
    url: string,
  ): Response {
    const response = new Response(NO_BODY.has(status) ? null : body, {
      status,
      statusText,
      headers,
    });
    return Object.defineProperty(response, "url", { value: url });
  }

  /** The access document of a resource, asked for once; undefined when the resource is missing. */
  async function documentOf(resource: string, init?: RequestInit): Promise<string | undefined> {
    if (!documents.has(resource)) {
      const head = await fetch(resource, { ...init, method: "HEAD", ...OWN_READ });
      translateLinks(resource, head, true);
      if (wac) return undefined;
      if (!head.ok && head.status !== 404) throw refuse("unavailable", head.status);
      if (head.ok && !documents.has(resource)) throw refuse("unavailable");
    }
    return documents.get(resource);
  }

  /** Learn which model the server has from the resource, or from the pod when that cannot tell. */
  async function learn(resource: string, init: RequestInit): Promise<void> {
    try {
      await documentOf(resource, init);
    } catch (cause) {
      if (!documents.size) await documentOf(root, init);
      if (!wac) throw cause;
    }
    if (!wac && !documents.size) await documentOf(root, init);
  }

  async function parse(resource: string, document: string, response: Response) {
    const body = await boundedBody(response, document);
    try {
      const dataset = await parseRdf(body, response.headers.get("content-type"), {
        baseIRI: document,
      });
      return readAcp(dataset, resource, document, "css", true);
    } catch (cause) {
      throw refuse("unsupported", cause);
    }
  }

  /**
   * The answer to `ask`, or the one a reading got just before. It belongs to every reading that
   * waits for it, so no caller's signal ends it, and a failure is not kept.
   */
  function shortly<T>(key: string, again: boolean, ask: () => Promise<T>): Promise<T> {
    const last = recent.get(key);
    // The time of day also passes while the device sleeps, but it can be set back.
    const [since, at] = [Date.now(), performance.now()];
    const before = changes();
    const isRecent = (age: number) => age >= 0 && age < RECENT_MS;
    if (!again && last?.before === before && isRecent(since - last.since) && isRecent(at - last.at))
      return last.answer as Promise<T>;
    const entry = { since, at, before, answer: ask() };
    recent.set(key, entry);
    entry.answer.catch(() => {
      if (recent.get(key) === entry) recent.delete(key);
    });
    return entry.answer;
  }

  /** Send a write: what was read before it ended says nothing about access after it. */
  async function changing(change: () => Promise<Response>): Promise<Response> {
    try {
      return await change();
    } finally {
      recent.clear();
    }
  }

  /** Refuse where the folders above the pod let everyone in: nothing in it can be kept private. */
  async function requireClosedAbove(): Promise<void> {
    const ask = (folder: string) =>
      publicFromAbove(root, publicFetch, undefined, folder).catch((cause) => {
        throw refuse("unavailable", cause);
      });
    let above = await ask(root);
    // The pod's own root may be what lets everyone read. Beside the pod only the folders above count.
    if (above === "public") above = await ask(new URL("../", root).href);
    if (above !== "closed") throw refuse(above === "public" ? "open" : "unavailable");
  }

  /** The rules a folder has for what is inside it. */
  async function passedDown(folder: string): Promise<EffectivePolicy[]> {
    const document = await documentOf(folder);
    if (!document) return [];
    const response = await fetch(document, { headers: { accept: "text/turtle" }, ...OWN_READ });
    if (response.status === 404) return [];
    if (!response.ok) throw refuse("unavailable", response.status);
    const { grants, denials } = await parse(folder, document, response);
    // A denial or a condition on the folder alone does not reach what is inside it.
    const reaches = ({ appliesTo }: Grant) => appliesTo !== "resource";
    return [{ grants: grants.filter(reaches), denials: denials.filter(reaches) }];
  }

  /** What every folder of the pod above `resource` passes down to it; `again` for a write. */
  async function inherited(
    resource: string,
    signal: AbortSignal | undefined,
    again = false,
  ): Promise<AccessByPrincipal> {
    signal?.throwIfAborted();
    const folders: string[] = [];
    for (let at = parent(resource, root); at; at = parent(at, root)) folders.push(at);
    const [, ...rules] = await unlessAborted(
      Promise.all([
        shortly("above", again, requireClosedAbove),
        ...folders.map((folder) => shortly(folder, again, () => passedDown(folder))),
      ]),
      signal,
    );
    const access = byPrincipal(rules.flat());
    for (const entry of access.values()) {
      entry.own = new Set(entry.members);
      if (!resource.endsWith("/")) entry.members = new Set();
    }
    return access;
  }

  async function read(
    resource: string,
    address: string,
    init: RequestInit,
    bodiless: boolean,
  ): Promise<Response> {
    const document = (await documentOf(resource, init)) as string;
    const signal = init.signal ?? undefined;
    // The caller's conditions are about the validator shown here, which the server does not know.
    const asked = new Headers(init.headers);
    const [match, noneMatch] = [asked.get("if-match"), asked.get("if-none-match")];
    asked.delete("if-match");
    asked.delete("if-none-match");
    const [response, passed] = await Promise.all([
      fetch(document, { ...init, method: "GET", headers: asked, redirect: "manual" }),
      inherited(resource, signal),
    ]);
    const headers = new Headers(response.headers);
    headers.delete("link");
    if (response.type === "opaqueredirect") throw refuse("unavailable");
    if (response.status === 404) absent.set(document, await fingerprint(passed));
    if (!response.ok) return answer(response, bodiless ? null : response.body, headers, address);
    const access = byPrincipal([
      await parse(resource, document, response),
      toPolicy(passed.values(), document),
    ]);
    showValidator(document, headers, await fingerprint(passed));
    const validator = headers.get("etag");
    if (match && match !== "*" && match !== validator) return failed(address);
    if (noneMatch && noneMatch === validator)
      return answer({ status: 304, statusText: "" }, null, headers, address);
    headers.set("content-type", "text/turtle");
    headers.delete("content-length");
    const body = await unnamed(
      await writeWac(toPolicy(access.values(), address), resource, address),
    );
    return answer(response, bodiless ? null : body, headers, address);
  }

  /** Put what the folders pass on into the validator, and remember which one the server knows. */
  function showValidator(document: string, headers: Headers, passed: string): void {
    const etag = headers.get("etag");
    const [, weak, own] = /^(W\/)?"([^"]*)"$/.exec(etag ?? "") ?? [];
    headers.delete("etag");
    if (!etag || own === undefined) return;
    const validator = `${weak ?? ""}"${own}.${passed}"`;
    readable.set(`${document} ${validator}`, { etag, passed });
    headers.set("etag", validator);
  }

  const failed = (address: string) =>
    answer({ status: 412, statusText: "Precondition Failed" }, null, new Headers(), address);

  async function write(resource: string, address: string, init: RequestInit): Promise<Response> {
    const document = documents.get(resource) as string;
    const headers = new Headers(init.headers);
    const match = headers.get("if-match");
    const seen = readable.get(`${document} ${match}`);
    if (match ? !seen : headers.get("if-none-match") !== "*") throw refuse("stale");
    let wanted: AccessByPrincipal;
    try {
      const dataset = await parseRdf(init.body as string, headers.get("content-type"), {
        baseIRI: address,
      });
      // No server here is known to enforce origins, so a rule with one must not become wider.
      if ([...dataset].some(({ predicate }) => predicate.value === `${ACL}origin`))
        throw refuse("unsupported");
      wanted = byPrincipal([readWac(dataset, resource, address, "css", true)]);
    } catch (cause) {
      throw refuse("unsupported", cause);
    }
    const passed = await inherited(resource, init.signal ?? undefined, true);
    const digest = await fingerprint(passed);
    // A folder that changed since would make its old access this resource's own.
    if (digest !== (seen ? seen.passed : (absent.get(document) ?? digest))) return failed(address);
    if (seen) headers.set("if-match", seen.etag);
    for (const [who, { own, members }] of passed) {
      const kept = wanted.get(who);
      if (!within(own, kept?.own) || !within(members, kept?.members)) throw refuse("inherited");
      // Leave out what the folder gives anyway, so taking it away there takes it away here. The
      // people who can manage access keep their own rule.
      if (kept && within(kept.own, own) && within(kept.members, members) && !own.has("control"))
        wanted.delete(who);
    }
    const body = await writeAcp(toPolicy(wanted.values(), document), resource, document, "css");
    headers.set("content-type", "text/turtle");
    const response = await changing(() =>
      fetch(document, { ...init, headers, body, redirect: "manual" }),
    );
    if (response.type === "opaqueredirect") throw refuse("unavailable");
    const answered = new Headers(response.headers);
    answered.delete("link");
    showValidator(document, answered, digest);
    return answer(response, response.body, answered, address);
  }

  return async (input, init) => {
    const request = input instanceof Request ? input : undefined;
    const url = new URL(request?.url ?? String(input));
    url.hash = "";
    const address = url.href;
    const method = (init?.method ?? request?.method ?? "GET").toUpperCase();
    if (!wac && address.startsWith(root) && url.pathname.endsWith(".acl")) {
      // A document asked for before its resource: learn the server's model from the resource.
      if (!shown.has(address)) {
        const signal = init?.signal ?? request?.signal;
        await learn(address.slice(0, -".acl".length), signal ? { signal } : {});
      }
      const resource = shown.get(address);
      // Nothing says where the rules of a missing resource go, and at this address the server
      // would store an ordinary file that protects nothing.
      if (!resource && !wac && method !== "GET" && method !== "HEAD") throw refuse("unavailable");
      if (resource) {
        if (method === "GET" || method === "HEAD") {
          const headers = init?.headers ?? request?.headers;
          return read(
            resource,
            address,
            { ...init, ...(headers && { headers }) },
            method === "HEAD",
          );
        }
        if (method === "PUT" && typeof init?.body === "string")
          return write(resource, address, init);
        const document = documents.get(resource) as string;
        if (method !== "DELETE") throw refuse("unsupported");
        const sent = new Headers(init?.headers);
        const seen = readable.get(`${document} ${sent.get("if-match")}`);
        if (!seen) throw refuse("stale");
        const passed = await inherited(resource, init?.signal ?? undefined, true);
        if ((await fingerprint(passed)) !== seen.passed) return failed(address);
        sent.set("if-match", seen.etag);
        const response = await changing(() =>
          fetch(document, { ...init, method, headers: sent, redirect: "manual" }),
        );
        if (response.type === "opaqueredirect") throw refuse("unavailable");
        const headers = new Headers(response.headers);
        headers.delete("link");
        return answer(response, null, headers, address);
      }
    }
    // A plain call stays one: the transport sees exactly what the caller sent.
    const send = () => (init === undefined ? fetch(input) : fetch(input, init));
    const reads = method === "GET" || method === "HEAD";
    const response = await (reads ? send() : changing(send));
    return wac ? response : translateLinks(address, response, method === "HEAD");
  };
}
