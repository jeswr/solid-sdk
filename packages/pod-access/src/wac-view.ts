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
type Refusal = "inherited" | "unsupported" | "unavailable" | "stale";

const refusals = new WeakMap<object, Refusal>();
const MESSAGES: Record<Refusal, string> = {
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
}

const EVERY_MODE: readonly Mode[] = ["read", "append", "write", "control"];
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
 *   of its own, as in WAC. A public grant from above the pod is included.
 * - Writing it (conditionally, after reading it) replaces the resource's own rules. A document
 *   that takes away what a folder above gives is refused: ACP could not honour it.
 *
 * Rules WAC cannot state exactly (clients, issuers, credentials, exclusions, denials), groups and
 * application origins are refused in both directions, never approximated.
 */
export function createWacView({
  fetch,
  root,
  publicFetch = globalThis.fetch,
}: WacViewOptions): Fetch {
  /** Access documents by the resource they govern, and the reverse by the address shown. */
  const documents = new Map<string, string>();
  const shown = new Map<string, string>();
  /** Validators of documents that could be shown in full: only those may be replaced. */
  const readable = new Set<string>();
  let wac = false;

  /** Learn a resource's access document from its answer, and show the address it is viewed at. */
  function translateLinks(resource: string, response: Response, bodiless = false): Response {
    const link = response.headers.get("link");
    if (!link) return response;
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
    return answer(response, bodiless ? null : response.body, headers, response.url);
  }

  function answer(
    { status, statusText }: Response,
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
      const head = await fetch(resource, { ...init, method: "HEAD", cache: "no-store" });
      if (!head.ok && head.status !== 404) throw refuse("unavailable", head.status);
      translateLinks(resource, head, true);
      if (head.ok && !documents.has(resource) && !wac) throw refuse("unavailable");
    }
    return documents.get(resource);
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

  /** What every folder above `resource` passes down to it, the public's from above the pod too. */
  async function inherited(
    resource: string,
    signal: AbortSignal | undefined,
  ): Promise<AccessByPrincipal> {
    const init = signal ? { signal } : {};
    const folders: string[] = [];
    for (let at = parent(resource, root); at; at = parent(at, root)) folders.push(at);
    const [above, ...rules] = await Promise.all([
      publicFromAbove(root, publicFetch, signal),
      ...folders.map(async (folder) => {
        const document = await documentOf(folder, init);
        if (!document) return [];
        const response = await fetch(document, {
          ...init,
          headers: { accept: "text/turtle" },
          cache: "no-store",
        });
        if (response.status === 404) return [];
        if (!response.ok) throw refuse("unavailable", response.status);
        const { grants, denials } = await parse(folder, document, response);
        // A denial or a condition on the folder alone does not reach what is inside it.
        const reaches = ({ appliesTo }: Grant) => appliesTo !== "resource";
        return [{ grants: grants.filter(reaches), denials: denials.filter(reaches) }];
      }),
    ]);
    if (above === "unknown") throw refuse("unavailable");
    const passed = rules.flat();
    if (above === "public")
      passed.push(
        toPolicy([{ who: { kind: "public" }, own: new Set(), members: new Set(EVERY_MODE) }], root),
      );
    const access = byPrincipal(passed);
    for (const entry of access.values()) {
      entry.own = new Set(entry.members);
      if (!resource.endsWith("/")) entry.members = new Set();
    }
    return access;
  }

  async function read(resource: string, address: string, init: RequestInit): Promise<Response> {
    const document = (await documentOf(resource, init)) as string;
    const signal = init.signal ?? undefined;
    const [response, passed] = await Promise.all([
      fetch(document, init),
      inherited(resource, signal),
    ]);
    const headers = new Headers(response.headers);
    headers.delete("link");
    if (!response.ok) return answer(response, response.body, headers, address);
    const access = byPrincipal([
      await parse(resource, document, response),
      toPolicy(passed.values(), document),
    ]);
    const etag = headers.get("etag");
    if (etag) readable.add(`${document} ${etag}`);
    headers.set("content-type", "text/turtle");
    headers.delete("content-length");
    const body = await unnamed(
      await writeWac(toPolicy(access.values(), address), resource, address),
    );
    return answer(response, body, headers, address);
  }

  async function write(resource: string, address: string, init: RequestInit): Promise<Response> {
    const document = (await documentOf(resource)) as string;
    const headers = new Headers(init.headers);
    const match = headers.get("if-match");
    if (match ? !readable.has(`${document} ${match}`) : headers.get("if-none-match") !== "*")
      throw refuse("stale");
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
    for (const [who, { own, members }] of await inherited(resource, init.signal ?? undefined)) {
      const kept = wanted.get(who);
      if (!within(own, kept?.own) || !within(members, kept?.members)) throw refuse("inherited");
      // Leave out what the folder gives anyway, so taking it away there takes it away here. The
      // people who can manage access keep their own rule.
      if (kept && within(kept.own, own) && within(kept.members, members) && !own.has("control"))
        wanted.delete(who);
    }
    const body = await writeAcp(toPolicy(wanted.values(), document), resource, document, "css");
    headers.set("content-type", "text/turtle");
    const response = await fetch(document, { ...init, headers, body });
    const answered = new Headers(response.headers);
    answered.delete("link");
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
      if (!shown.has(address)) await documentOf(address.slice(0, -".acl".length));
      const resource = shown.get(address);
      if (resource) {
        if (method === "GET")
          return read(resource, address, { ...init, ...(request && { headers: request.headers }) });
        if (method === "PUT" && typeof init?.body === "string")
          return write(resource, address, init);
        const document = documents.get(resource) as string;
        const match = new Headers(init?.headers).get("if-match");
        if (method === "DELETE" && !readable.has(`${document} ${match}`)) throw refuse("stale");
        if (method !== "HEAD" && method !== "DELETE") throw refuse("unsupported");
        const response = await fetch(document, { ...init, method });
        const headers = new Headers(response.headers);
        headers.delete("link");
        return answer(response, null, headers, address);
      }
    }
    const response = await fetch(input, init);
    return wac ? response : translateLinks(address, response, method === "HEAD");
  };
}
