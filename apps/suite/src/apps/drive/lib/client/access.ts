// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex
// AUTHORED-BY Codex GPT-6

import { fetchRdf, RdfFetchError } from "@jeswr/fetch-rdf";
import { assertWithinPodScope } from "@jeswr/guarded-fetch";
import { safeHttpIri, serialize } from "@jeswr/rdf-serialize";
import type { Term } from "@rdfjs/types";
import { NamedNodeAs, NamedNodeFrom, SetFrom } from "@rdfjs/wrapper";
import { AclResource, Authorization } from "@solid/object";
import { DataFactory, Store } from "n3";
import { isStrongEtag } from "../../../../lib/strong-etag";
import { accessCheck } from "../../../../lib/wac-view";
import { readSharing } from "../sharing/sharing";
import {
  type AccessLink,
  assertVersion,
  type CommitChecks,
  commitHttp,
  type PolicyIdentity,
  type ResourceAssertion,
  type ResourceIdentity,
} from "./commit";
import { isomorphicGraph, relocate, sameGraph } from "./rdf";
import { folderReceipt, isCheckedTag } from "./server-gaps";

const ACL = "http://www.w3.org/ns/auth/acl#";
const ACP_NS = "http://www.w3.org/ns/solid/acp#";
export class DriveAccessError extends Error {
  readonly kind = "private-access-unavailable";
  constructor(
    override readonly cause?: unknown,
    detail?: string,
  ) {
    super(
      "Private access could not be established or verified. Drive can't confirm who can access the item and stopped the transfer. Retry once its access can be verified." +
        (detail ? ` ${detail}` : ""),
    );
  }
}
/** The content's own address is where the server keeps access rules: writing it would replace them. */
export class DriveAccessDestinationError extends DriveAccessError {}
class WritableAuthorization extends Authorization {
  values(predicate: string) {
    return SetFrom.subjectPredicate(this, predicate, NamedNodeAs.string, NamedNodeFrom.string);
  }
}
function rejectAcp(headers: Headers): void {
  if ([...headers].some(([name, value]) => /^(acp|acr)(-|$)/i.test(name) || value.includes(ACP_NS)))
    throw new DriveAccessError("ACP privacy cannot be verified by this adapter");
}
export function privateAcl(resource: string, webId: string): Store {
  const owner = safeHttpIri(webId);
  if (!owner) throw new DriveAccessError();
  const dataset = new Store();
  const rule = new WritableAuthorization(DataFactory.blankNode(), dataset, DataFactory);
  rule.type.add(`${ACL}Authorization`);
  rule.accessTo = resource;
  if (resource.endsWith("/")) rule.default = resource;
  rule.agent.add(owner);
  rule.canRead = true;
  rule.canWrite = true;
  rule.canReadWriteAcl = true;
  return dataset;
}
/** Recover only under a captured controller's private policy. */
export function policyOwner(policy: OwnAccess): string | undefined {
  for (const rule of new AclResource(policy.dataset, DataFactory).authorizations)
    if (rule.mode.has(`${ACL}Control`) && rule.canRead) {
      const [agent] = rule.agent;
      if (agent) return agent;
    }
  return undefined;
}

export interface OwnAccess {
  url: string;
  dataset: Store;
  etag: string;
  readonly verifyHeaders?: NonNullable<CommitChecks["verifyHeaders"]>;
  /** Protected-resource discovery after verifying our own ACL commit. */
  readonly verifyResourceHeaders?: NonNullable<CommitChecks["verifyHeaders"]>;
  /** Only our verified ACL write may explain a WAC-Allow transition. */
  readonly verifyResourceTransition?: NonNullable<CommitChecks["verifyHeaders"]>;
}

/** A projection without a verified resource receipt retains the existing capture. */
export function resourceDiscoveryOptions(
  policy: Pick<OwnAccess, "verifyResourceHeaders">,
): Pick<OwnAccess, "verifyResourceHeaders"> {
  return policy.verifyResourceHeaders
    ? { verifyResourceHeaders: policy.verifyResourceHeaders }
    : {};
}

/** ACL mutations protect the captured representation, including after local hydration. */
export interface AccessWriteGuard {
  readonly identity: ResourceIdentity;
  readonly policyGuards?: readonly PolicyIdentity[];
  /** Recovery may remove grants, but must never undo a concurrent revocation. */
  readonly restrict?: boolean;
  /** Previously verified own endpoint, usable to secure recovery if Link disappears. */
  readonly knownAcl?: string | undefined;
  /** Own ACL approved before the operation; null means conditional creation only. */
  readonly expectedAcl?: OwnAccess | null;
}

/** Only a child's first ACL may use its conditional creation receipt for
 * hydration. Repairs, replacements and restrictions still discover it. */
export type InstallGuard = AccessWriteGuard &
  (
    | { readonly placeholder?: never }
    | {
        readonly placeholder: {
          readonly created: Response;
          readonly documents: readonly OwnAccess[];
          readonly parents: readonly ResourceAssertion[];
        };
        readonly knownAcl: string;
        readonly expectedAcl: null;
        readonly restrict?: never;
        readonly identity: ResourceAssertion;
        readonly policyGuards: readonly PolicyIdentity[];
      }
  );

/** Captured own-ACL ownership, including absence, for the final HTTP commit boundary. */
export function ownAccessGuards(own: AccessState["own"]): readonly PolicyIdentity[] {
  return own
    ? [
        {
          url: own.url,
          etag: own.policy?.etag ?? null,
          ...(own.policy?.verifyHeaders ? { verifyHeaders: own.policy.verifyHeaders } : {}),
        },
      ]
    : [];
}

/** A missing intermediate folder can still advertise an ACL on its 404. */
type InheritedStep = AccessLink & { readonly acl?: string; readonly absent: boolean };

/** None means a discovered own ACL's 404 (inheritance unresolved), or an explicit demo pod. */
export type AccessState = (
  | { readonly status: "known"; readonly policy: OwnAccess }
  | { readonly status: "none"; readonly demo: boolean }
  | { readonly status: "unknown"; readonly cause: unknown }
) & {
  /** The complete document used for the projection, including inherited grants. */
  readonly governing?: OwnAccess;
  /** The chain of folders ending at the one with the governing defaults. */
  readonly inheritedThrough?: readonly InheritedStep[];
  readonly own?: {
    readonly url: string;
    readonly policy: OwnAccess | null;
    readonly verifyResourceHeaders?: NonNullable<CommitChecks["verifyHeaders"]>;
  };
};

/** Require a governing policy before preserving or comparing access; demo needs no ACL. */
export function requireAccess(state: AccessState, resource: string): OwnAccess {
  if (state.status === "unknown") throw new DriveAccessError(state.cause);
  if (state.status === "none" && !state.demo)
    throw new DriveAccessError("Governing ACL unavailable");
  return state.status === "known"
    ? state.policy
    : { url: `${resource}.acl`, dataset: new Store(), etag: "" };
}

export function accessLabel(state: AccessState, resource: string, webId: string): string {
  if (state.status === "unknown") return "Access unknown";
  if (state.status === "none") return state.demo ? "Only you (demo pod)" : "Access unknown";
  try {
    const sharing = readSharing({
      access: {
        resource,
        documents: [
          {
            model: "wac",
            dataset: state.policy.dataset,
            source: state.policy.url,
            governingResource: resource,
            inherited: false,
          },
        ],
      },
    });
    if (sharing.link !== "none") return "Anyone with the link";
    const others = sharing.people.filter((person) => person.webId !== webId);
    if (others.length) return `People you've shared with: ${others.length}`;
    return sharing.people.length ? "Only you" : "No one";
  } catch {
    // Conditions, groups and other unrepresentable policies cannot imply exclusivity.
    return "Access unknown";
  }
}

/** Access discovery captured with a resource, kept as JSON (sst-8xm.74.1 replay). */
export interface EndpointCapture {
  readonly endpoint: string | null;
  readonly wacHeaders: readonly string[];
  readonly mode: string;
}

/** Validate a capture read back from storage the app does not control. */
export function isEndpointCapture(value: unknown): value is EndpointCapture {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const capture = value as Record<string, unknown>;
  return (
    Object.keys(capture).length === 3 &&
    (capture.endpoint === null || typeof capture.endpoint === "string") &&
    Array.isArray(capture.wacHeaders) &&
    capture.wacHeaders.every((name) => typeof name === "string" && /^wac(-|$)/i.test(name)) &&
    typeof capture.mode === "string"
  );
}

// A server may list the same WAC-Allow modes in a different order after a policy PUT.
// Compare each principal's modes independently. Keep the wire format of saved checks.
function orderedModes(mode: string): string {
  try {
    const captured: [string, string][] = JSON.parse(mode);
    for (const header of captured)
      if (header[0] === "wac-allow")
        header[1] = header[1].replace(
          /((?:^|,)\s*(?:user|public)=)"((?:read|append|write|control)(?: (?:read|append|write|control))+)"(?=,|$)/g,
          (_, who: string, modes: string) => `${who}"${modes.split(" ").sort().join(" ")}"`,
        );
    return JSON.stringify(captured);
  } catch {
    // A malformed saved capture must still fail the original exact comparison.
    return mode;
  }
}

function accessMode(headers: Headers, wacHeaders: ReadonlySet<string>): string {
  return JSON.stringify(
    [...headers].filter(
      ([name, value]) =>
        name === "x-solid-demo-access-control" ||
        /^(acp|acr)(-|$)/i.test(name) ||
        wacHeaders.has(name) ||
        value.includes(ACP_NS),
    ),
  );
}

/**
 * What one look at the access of several items has read so far. Items in the same folder share
 * the folders above them, so one look reads each address once. The last checks before a write
 * always start a new look (`AccessLooks.fresh`): nothing read earlier may stand in for them.
 */
export type AccessLook = Map<string, Promise<unknown>>;

/** Check access again, as part of this look. */
export type VerifyAccess = (look: AccessLook) => Promise<void>;

/** How long checks that are not the last before a write may share what one look read. */
const LOOK_MS = 5_000;
/**
 * One operation checks access many times, often twice with nothing written in between. Those
 * checks share the last look, which ends with any write of this client's own, with a new
 * operation, and after a few seconds. A change they miss is still found before the next write.
 */
function accessLooks() {
  let look: AccessLook = new Map();
  let until = 0;
  const fresh = (): AccessLook => {
    look = new Map();
    until = Date.now() + LOOK_MS;
    return look;
  };
  return {
    /** For the checks immediately before a write. */
    fresh,
    /** For captures, which are checked again before a write, and for checks after one. */
    recent: (): AccessLook => (Date.now() < until ? look : fresh()),
    forget: (): void => {
      until = 0;
    },
  };
}
function once<T>(look: AccessLook | undefined, key: string, read: () => Promise<T>): Promise<T> {
  if (!look) return read();
  let pending = look.get(key) as Promise<T> | undefined;
  if (!pending) {
    pending = read();
    look.set(key, pending);
    // Only an answer may be shared: a failed read is tried again by the next check.
    const drop = () => look.get(key) === pending && look.delete(key);
    pending.then((value) => {
      const { ok, status } = value as { ok?: boolean; status?: unknown };
      if (status === "unknown" || (ok === false && status !== 404)) drop();
    }, drop);
  }
  return pending;
}

export function accessControl(
  http: typeof globalThis.fetch,
  storageUrl: string,
  /** The folders whose version writing an access document may change. */
  folders?: {
    readonly prepare: (
      url: string,
      parents?: readonly ResourceAssertion[],
    ) => Promise<readonly ResourceAssertion[]>;
    readonly committed: (parents: readonly ResourceAssertion[], response: Response) => void;
  },
) {
  const auxiliaryResources = new Set<string>();
  const looks = accessLooks();
  /** Ordinary content must never create, replace or remove an access-control document,
   * including encoded names, implicit ancestors and custom discovered endpoints.
   * ACL installation uses its separate conditional policy-write seam.
   */
  function assertContentDestination(resource: string): void {
    const url = new URL(resource);
    const decoded = decodeURIComponent(url.href).replace(/\/$/, "");
    // The namespace walk can discover one endpoint per file. Look up
    // the few prefixes of this path instead of rescanning that entire set.
    let reserved = auxiliaryResources.has(decoded);
    for (
      let slash = decoded.indexOf("/");
      !reserved && slash >= 0;
      slash = decoded.indexOf("/", slash + 1)
    )
      reserved = auxiliaryResources.has(decoded.slice(0, slash));
    if (
      decodeURIComponent(url.pathname)
        .split("/")
        .some((part) => /\.(acl|acr)$/i.test(part)) ||
      reserved
    )
      throw new DriveAccessDestinationError(
        "Access-control destination",
        "This destination identifies an access-control resource. Choose a different file or folder name.",
      );
  }
  // Only conditional creation receipts can establish previously undiscoverable
  // endpoints. Existing bindings retain their captured endpoint, even if absent.
  const creations = new Map<string, Headers>();
  function discover(
    resource: string,
    headers: Headers,
    allowUnsupported = false,
  ): string | undefined {
    if (!allowUnsupported) rejectAcp(headers);
    // This explicit fixture capability never substitutes for discovery on a real pod.
    if (headers.get("x-solid-demo-access-control") === "none") return undefined;
    const links = headers.get("link") ?? "";
    let acl: string | undefined;
    for (const match of links.matchAll(/<([^>]*)>\s*((?:;\s*[^,]*)*)/g)) {
      const params = match[2] as string;
      if (/;\s*anchor\s*=/i.test(params)) continue;
      const rel = /;\s*rel\s*=\s*(?:"([^"]*)"|([^;\s]+))/i.exec(params);
      const relations = (rel?.[1] ?? rel?.[2] ?? "").split(/\s+/);
      if (
        relations.includes("acl") ||
        (allowUnsupported && relations.includes(`${ACP_NS}accessControl`))
      ) {
        if (acl) throw new DriveAccessError("Ambiguous ACL discovery");
        const endpoint = new URL(match[1] as string, resource).href;
        // A read-only identity capture may describe a shared resource outside
        // this pod. Only policy reads/writes may resolve a scoped ACL target.
        acl = allowUnsupported ? endpoint : assertWithinPodScope(storageUrl, endpoint);
        if (!allowUnsupported && /\.acr\/?$/i.test(new URL(acl).pathname))
          throw new DriveAccessError("ACP privacy cannot be verified by this adapter");
      }
    }
    if (acl) auxiliaryResources.add(decodeURIComponent(acl).replace(/\/$/, ""));
    return acl;
  }
  /** Capture endpoint, access model and mode discovery as one immutable assertion. */
  /** The discovery a later write must still see, as plain JSON an offline queue can keep. */
  function endpointCapture(resource: string, captured: Headers): EndpointCapture {
    const wacHeaders = [...captured.keys()].filter((name) => /^wac(-|$)/i.test(name));
    return {
      endpoint: discover(resource, captured, true) ?? null,
      wacHeaders,
      mode: accessMode(captured, new Set(wacHeaders)),
    };
  }
  function verifyCapture(
    resource: string,
    capture: EndpointCapture,
  ): NonNullable<CommitChecks["verifyHeaders"]> {
    const wacHeaders = new Set(capture.wacHeaders);
    return (headers) => {
      const mode = accessMode(headers, wacHeaders);
      if (
        (discover(resource, headers, true) ?? null) !== capture.endpoint ||
        (mode !== capture.mode &&
          (!wacHeaders.has("wac-allow") || orderedModes(mode) !== orderedModes(capture.mode)))
      )
        throw new DriveAccessChangedError(["The item's ACL endpoint or access discovery changed"]);
    };
  }
  function captureEndpoint(
    resource: string,
    captured: Headers,
  ): NonNullable<CommitChecks["verifyHeaders"]> {
    return verifyCapture(resource, endpointCapture(resource, captured));
  }
  /** A representation validator cannot identify its associated ACL endpoint. */
  function verifyEndpoint(
    resource: string,
    headers: Headers,
    own: Pick<NonNullable<AccessState["own"]>, "url" | "verifyResourceHeaders"> | undefined,
  ): undefined {
    own?.verifyResourceHeaders?.(headers);
    if (
      discover(resource, headers) !== own?.url ||
      (!own && headers.get("x-solid-demo-access-control") !== "none")
    )
      throw new DriveAccessChangedError(["The item's own ACL endpoint changed"]);
  }
  const read = async (
    url: string,
    expected?: OwnAccess,
    look?: AccessLook,
    received?: Response,
  ): Promise<AccessState> => {
    try {
      const result = await fetchRdf(url, {
        fetch: async (input, init) => {
          const headers = new Headers(init?.headers);
          if (expected) headers.set("if-match", expected.etag);
          const request = { ...init, headers, cache: "no-store", [accessCheck]: look } as const;
          const response = received ?? (await http(input, request));
          rejectAcp(response.headers);
          return response;
        },
      });
      if (!result.etag || !isStrongEtag(result.etag))
        throw new DriveAccessError("Missing policy validator");
      if (expected) {
        if (result.etag !== expected.etag)
          throw new DriveAccessChangedError(["The item's own ACL changed"]);
        expected.verifyHeaders?.(result.response.headers);
      }
      // Some ACP deployments advertise their ACR using the legacy rel="acl".
      // Never PUT a WAC document to an ACP endpoint just because it echoes RDF.
      if (
        [...result.dataset].some((quad) =>
          [quad.subject, quad.predicate, quad.object, quad.graph].some(
            (term) => term.termType === "NamedNode" && term.value.startsWith(ACP_NS),
          ),
        )
      )
        throw new DriveAccessError("ACP privacy cannot be verified by this adapter");
      // Validate the known authorization model through its typed reader.
      const rules = [...new AclResource(result.dataset, DataFactory).authorizations];
      if (!rules.length) throw new DriveAccessError("WAC model could not be identified");
      for (const rule of rules) {
        const typed = new WritableAuthorization(rule as Term, result.dataset, DataFactory);
        for (const predicate of [
          "accessTo",
          "default",
          "defaultForNew",
          "agent",
          "agentClass",
          "agentGroup",
          "mode",
          "origin",
        ])
          typed.values(`${ACL}${predicate}`);
      }
      return {
        status: "known",
        policy: {
          url,
          dataset: result.dataset,
          etag: result.etag,
          verifyHeaders: captureEndpoint(url, result.response.headers),
        },
      };
    } catch (error) {
      if (error instanceof DriveAccessChangedError) throw error;
      if (error instanceof RdfFetchError && error.status === 404)
        return { status: "none", demo: false };
      return { status: "unknown", cause: error };
    }
  };
  /** Check every captured projection's complete governing document with
   * one conditional GET. A weak ETag may survive a change of grants. */
  function policyBodies(policies: readonly OwnAccess[]) {
    const byUrl = new Map<string, Set<OwnAccess>>();
    for (const policy of policies) {
      const checks = byUrl.get(policy.url) ?? new Set();
      checks.add(policy);
      byUrl.set(policy.url, checks);
    }
    return new Map(
      [...byUrl].map(([url, checks]) => [
        url,
        async (response: Response) => {
          const state = await read(url, undefined, undefined, response);
          if (state.status !== "known") throw new DriveAccessError(state);
          // Both documents came from this server. Unlike installing a new
          // policy, there is no regrouping of clauses to account for.
          for (const policy of checks)
            if (!isomorphicGraph(policy.dataset, state.policy.dataset))
              throw new DriveAccessChangedError([]);
        },
      ]),
    );
  }
  const store = async (
    url: string,
    dataset: Store,
    resource?: string,
    guard?: InstallGuard,
    onWritten?: (policy: OwnAccess, resourceEtag?: string) => Promise<void>,
    /** This document, when the caller has just asked for it. */
    asked?: ReturnType<typeof read>,
  ): Promise<OwnAccess> => {
    // On a new child the conditional create is guarded by both the
    // placeholder's receipt and the *complete* access path, including the
    // absence at this very URL. Verify it once, after all bookkeeping.
    const state = guard?.placeholder ? undefined : await (asked ?? read(url));
    if (state?.status === "unknown") throw new DriveAccessError(state.cause);
    const current = state?.status === "known" ? state.policy : undefined;
    const expected = guard?.expectedAcl;
    if ((guard?.knownAcl && guard.knownAcl !== url) || (expected && expected.url !== url))
      throw new DriveAccessChangedError(["The item's own ACL endpoint changed"]);
    if (current && expected !== undefined && current.etag !== expected?.etag)
      throw new DriveAccessChangedError(["The item's own ACL changed"]);
    if (!current && expected) throw new DriveAccessChangedError(["The item's own ACL was removed"]);
    let effectivePolicy = current;
    if (!current && !guard?.placeholder) {
      if (!resource) throw new DriveAccessError("WAC model could not be identified");
      effectivePolicy = requireAccess(await effective(resource, !!guard?.knownAcl), resource);
    }
    if (guard?.restrict)
      dataset = intersectAccess(dataset, effectivePolicy as OwnAccess, guard.identity.url);
    const body = await serialize([...dataset]);
    const verifyHeaders =
      expected?.verifyHeaders ?? current?.verifyHeaders ?? captureEndpoint(url, new Headers());
    const parents = ((await folders?.prepare(url, guard?.placeholder?.parents)) ?? []).filter(
      (parent) => parent.url !== guard?.identity.url,
    );
    const error = (status: number) => new DriveAccessError(status);
    const response = await commitHttp({
      http,
      url,
      // An absent ACL has no representation to assert; its creation uses
      // If-None-Match. Existing ACLs retain their captured discovery assertion.
      verifyHeaders,
      resourceGuards: guard
        ? [
            {
              ...guard.identity,
              verifyHeaders: (headers) => {
                guard.identity.verifyHeaders?.(headers);
                verifyEndpoint(guard.identity.url, headers, { url });
              },
            },
            ...(guard.placeholder ? [] : parents),
          ]
        : parents,
      policyGuards: guard?.policyGuards ?? [],
      // A new child's parents are also the links on its inheritance
      // path. Check the link and the pinned version with the same HEAD.
      ...(guard?.placeholder
        ? {
            policyBodies: policyBodies(guard.placeholder.documents),
            finalIdentities: parents.map((parent) => ({ ...parent, http, error })),
          }
        : {}),
      error,
      init: {
        method: "PUT",
        headers: {
          "content-type": "text/turtle",
          ...(current ? { "if-match": expected?.etag ?? current.etag } : { "if-none-match": "*" }),
        },
        body,
      },
      response: async (response) => response,
    });
    if (!response.ok) throw new DriveAccessError(response.status);
    folders?.committed(parents, response);
    rejectAcp(response.headers);
    const receipt = response.headers.get("etag");
    if (!isStrongEtag(receipt)) throw new DriveAccessError("Missing policy PUT validator");
    // Persist only this conditional PUT's receipt, before a verification read
    // can fail. A later GET must never invent the installed ACL's identity.
    const written: OwnAccess = {
      url,
      dataset,
      etag: receipt,
      verifyHeaders: current ? verifyHeaders : captureEndpoint(url, response.headers),
    };
    await onWritten?.(written, guard && folderReceipt(response.headers, guard.identity.url));
    const saved = await read(url, written);
    if (saved.status !== "known" || !samePolicy(dataset, saved.policy.dataset))
      throw new DriveAccessError("Policy verification failed");
    // The next walk should begin with the ACL we just confirmed. As with any
    // other hint, it still checks the actual Link and walks upward on absence.
    if (resource) walked.set(resource, { acl: url, own: true });
    return saved.policy;
  };
  const snapshot = async (
    resource: string,
    headers: Headers,
    look?: AccessLook,
    ahead?: AccessLook,
  ): Promise<AccessState> => {
    try {
      rejectAcp(headers);
      if (headers.get("x-solid-demo-access-control") === "none")
        return { status: "none", demo: true };
      const url = discover(resource, headers);
      if (!url) return { status: "unknown", cause: "ACL Link unavailable" };
      const state = await ((ahead?.get(`policy ${url}`) as ReturnType<typeof read> | undefined) ??
        once(look, `policy ${url}`, () => read(url, undefined, look)));
      return {
        ...state,
        own: {
          url,
          policy: state.status === "known" ? state.policy : null,
          verifyResourceHeaders: captureEndpoint(resource, headers),
        },
      };
    } catch (cause) {
      return { status: "unknown", cause };
    }
  };
  const checkAddress = async (look: AccessLook | undefined, address: string) =>
    once(look, `item ${address}`, () => {
      const init = {
        method: "HEAD",
        cache: "no-store",
        redirect: "manual",
        [accessCheck]: look,
      } as const;
      return http(address, init);
    });
  /**
   * What the last walk over each address found: where its access document is, and whether it had
   * one. It only says which reads to begin together, never what they answer: a walk that finds
   * something else goes on from there one read at a time.
   */
  const walked = new Map<string, { acl?: string; own: boolean }>();
  /** Start a bounded prefix of this walk. Longer paths continue in discovery order. */
  const readAhead = (start: string | undefined, look: AccessLook | undefined): AccessLook => {
    const ahead: AccessLook = new Map();
    let address = start;
    while (address?.startsWith(storageUrl)) {
      const step = walked.get(address);
      // Only the item itself may be new here. Nothing is guessed about folders not walked yet.
      if (!step && address !== start) break;
      const acl = step?.acl;
      if (ahead.size + (acl ? 2 : 1) > 8) break;
      ahead.set(`item ${address}`, checkAddress(look, address));
      // More than one resource can advertise the same absent ACL. Replacing
      // its promise here would let the first read escape the final drain.
      if (acl && !ahead.has(`policy ${acl}`))
        ahead.set(
          `policy ${acl}`,
          once(look, `policy ${acl}`, () => read(acl, undefined, look)),
        );
      if (step?.own) break;
      address = parent(address);
    }
    // The walk takes them in order, and meets a failure only when it gets there.
    for (const pending of ahead.values()) pending.catch(() => undefined);
    return ahead;
  };
  const effective = async (
    resource: string,
    inherit = false,
    allowAbsent = false,
    look?: AccessLook,
  ): Promise<AccessState> => {
    const ahead = readAhead(inherit ? parent(resource) : resource, look);
    try {
      let current: string | undefined = inherit ? parent(resource) : resource;
      let endpoint: AccessState["own"];
      const inheritedThrough: InheritedStep[] = [];
      while (current?.startsWith(storageUrl)) {
        const address = current;
        const response = await ((ahead.get(`item ${address}`) as Promise<Response> | undefined) ??
          checkAddress(look, address));
        if (!response.ok && !(allowAbsent && response.status === 404))
          throw new DriveAccessError(response.status);
        if (
          response.status === 404 &&
          response.headers.get("x-solid-demo-access-control") !== "none" &&
          !discover(current, response.headers)
        ) {
          walked.set(current, { own: false });
          if (current !== resource)
            inheritedThrough.push({
              url: current,
              absent: true,
              verifyHeaders: captureEndpoint(current, response.headers),
            });
          current = parent(current);
          inherit = true;
          continue;
        }
        const own = await snapshot(current, response.headers, look, ahead);
        if (own.own) walked.set(current, { acl: own.own.url, own: own.status === "known" });
        if (current === resource) endpoint = own.own;
        if (own.status === "unknown" || (own.status === "none" && own.demo)) return own;
        if (current !== resource && own.own)
          inheritedThrough.push({
            url: current,
            acl: own.own.url,
            absent: !response.ok,
            verifyHeaders: captureEndpoint(current, response.headers),
          });
        if (own.status === "known") {
          const policy = projectAccess(own.policy, current, resource, inherit);
          // ACL existence ends WAC inheritance. An empty default projection
          // denies access; it never authorizes consulting a farther ancestor.
          return {
            status: "known",
            policy,
            governing: own.policy,
            inheritedThrough,
            ...(endpoint ? { own: endpoint } : {}),
          };
        }
        current = parent(current);
        inherit = true;
      }
      // Skipped discovery or an exhausted walk never proves a governing deny-all policy.
      return { status: "unknown", cause: "Governing ACL unavailable" };
    } catch (cause) {
      return { status: "unknown", cause };
    } finally {
      // No read is left behind for a write, or a rollback, to race.
      await Promise.allSettled(ahead.values());
    }
  };
  return {
    looks,
    /** A file read for its bytes or validator also supplies its discovery
     * for this walk. Keep only the headers, never a body or a later check. */
    observe(look: AccessLook, resource: string, headers: Headers, status = 200) {
      look.set(`item ${resource}`, Promise.resolve(new Response(null, { headers, status })));
    },
    /** A planning hint only. The provisioning lock still requires its own HEAD. */
    async sawFolder(url: string): Promise<boolean> {
      const seen = await (looks.recent().get(`item ${url}`) as Promise<Response> | undefined);
      return !!seen?.ok && seen.headers.get("x-solid-demo-access-control") !== "none";
    },
    assertContentDestination,
    recordCreation(resource: string, headers: Headers): void {
      creations.set(resource, new Headers(headers));
    },
    creationReceipt: (resource: string) => creations.get(resource),
    discover,
    verifyEndpoint,
    /** Capture discovery without reading grants. Deletion also supports pods
     * whose access model cannot be read; pinning their endpoint never permits
     * installing a policy or adopting a later endpoint.
     */
    captureEndpoint,
    endpointCapture,
    verifyCapture,
    async checkOwn(
      own: { readonly url: string; readonly policy: OwnAccess | null } | undefined,
    ): Promise<void> {
      if (!own) return;
      const state = await read(own.url, own.policy ?? undefined);
      if (state.status === "unknown") throw new DriveAccessError(state.cause);
      if (
        state.status === "known"
          ? state.policy.etag !== own.policy?.etag ||
            !samePolicy(own.policy.dataset, state.policy.dataset)
          : own.policy !== null
      )
        throw new DriveAccessChangedError(["The item's own ACL changed"]);
    },
    policyBodies,
    effective,
    forResource: (own: OwnAccess, resource: string): OwnAccess =>
      projectAccess(own, resource, resource, false),
    materialize: materializeAccess,
    retarget: retargetAccess,
    defaults: (own: OwnAccess, resource: string): OwnAccess =>
      projectAccess(own, resource, resource, true),
    read,
    store,
    snapshot,
    async install(
      source: OwnAccess,
      from: string,
      to: string,
      guard?: InstallGuard,
      onWritten?: (policy: OwnAccess, resourceEtag?: string) => Promise<void>,
    ): Promise<
      OwnAccess & { readonly verifyResourceTransition: NonNullable<CommitChecks["verifyHeaders"]> }
    > {
      // The document is where it was found before. If it no longer is, this answer isn't used.
      const known =
        guard?.knownAcl === undefined
          ? undefined
          : assertWithinPodScope(storageUrl, guard.knownAcl);
      const asked = known === undefined || guard?.placeholder ? undefined : read(known);
      // Some servers return the new version without a Link on PUT. In
      // that case check the endpoint on the resource itself, still bound
      // to the version we created and the discovery captured beforehand.
      const created = guard?.placeholder?.created;
      const [answer] = await Promise.allSettled([
        created && discover(to, created.headers) ? created : checkAddress(undefined, to),
        asked,
      ]);
      if (answer.status === "rejected") throw answer.reason;
      const response = answer.value;
      if (!response.ok) throw new DriveAccessError(response.status);
      if (guard) {
        assertVersion(
          guard.identity,
          response.headers.get("etag"),
          (status) => new DriveAccessError(status),
        );
        guard.identity.verifyHeaders?.(response.headers);
      }
      const url = discover(to, response.headers) ?? guard?.knownAcl;
      if (!url) throw new DriveAccessError("Destination has no ACL support");
      const etag = guard?.identity.etag ?? response.headers.get("etag");
      if (!isStrongEtag(etag)) throw new DriveAccessError("Missing resource validator");
      const saved = await store(
        url,
        retargetAccess(source, from, to, url).dataset,
        to,
        guard?.placeholder
          ? guard
          : {
              expectedAcl: source.url === url && source.etag ? source : null,
              ...guard,
              knownAcl: guard?.knownAcl ?? url,
              identity: {
                url: to,
                etag,
                verifyHeaders:
                  guard?.identity.verifyHeaders ?? captureEndpoint(to, response.headers),
              },
            },
        onWritten,
        url === known ? asked : undefined,
      );
      // The conditional ACL PUT may change effective permissions, but cannot
      // explain a different endpoint or access model. Retirement verifies its
      // policy receipt and captures the resulting full resource discovery.
      const transition = new Headers(response.headers);
      transition.delete("wac-allow");
      return { ...saved, verifyResourceTransition: captureEndpoint(to, transition) };
    },
    async privateFolder(url: string, webId?: string): Promise<void> {
      try {
        const response = await http(url, { method: "HEAD", cache: "no-store" });
        if (!response.ok) throw new DriveAccessError(response.status);
        rejectAcp(response.headers);
        if (response.headers.get("x-solid-demo-access-control") === "none") return;
        const acl = discover(url, response.headers);
        const etag = response.headers.get("etag");
        if (!acl || !webId || !isStrongEtag(etag)) throw new DriveAccessError();
        await store(acl, privateAcl(url, webId), url, {
          identity: { url, etag, verifyHeaders: captureEndpoint(url, response.headers) },
        });
      } catch (error) {
        throw new DriveAccessError(error);
      }
    },
  };
}

/** A conservative intersection: retain only clauses covered by the current policy.
 * Uncertain origin/group relationships drop a grant instead of widening recovery.
 */
function intersectAccess(desired: Store, current: OwnAccess, resource: string): Store {
  const result = new Store();
  const deny = new WritableAuthorization(DataFactory.blankNode(), result, DataFactory);
  deny.type.add(`${ACL}Authorization`);
  deny.accessTo = resource;
  for (const authorization of new AclResource(desired, DataFactory).authorizations) {
    const rule = new WritableAuthorization(authorization as Term, desired, DataFactory);
    for (const target of ["accessTo", "default"] as const) {
      const targets = [
        ...rule.values(`${ACL}${target}`),
        ...(target === "default" ? rule.values(`${ACL}defaultForNew`) : []),
      ];
      if (!targets.includes(resource)) continue;
      const ceiling = projectAccess(current, resource, resource, target === "default");
      for (const selector of [...SELECTORS, "origin"] as const) {
        for (const agent of rule.values(`${ACL}${selector}`)) {
          for (const mode of rule.values(`${ACL}mode`)) {
            const candidate = new Store();
            const grant = new WritableAuthorization(
              DataFactory.blankNode(),
              candidate,
              DataFactory,
            );
            grant.type.add(`${ACL}Authorization`);
            grant.accessTo = resource;
            grant.values(`${ACL}${selector}`).add(agent);
            grant.values(`${ACL}mode`).add(mode);
            for (const origin of rule.values(`${ACL}origin`))
              grant.values(`${ACL}origin`).add(origin);
            if (accessGains(ceiling, { url: current.url, etag: "", dataset: candidate }).length)
              continue;
            // Compare resource and default grants independently: a public listing
            // must never imply public access to previously private descendants.
            grant.accessTo = undefined;
            grant.values(`${ACL}${target}`).add(resource);
            result.addQuads([...candidate]);
          }
        }
      }
    }
  }
  return result;
}

export class DriveAccessChangedError extends DriveAccessError {
  constructor(readonly gains: readonly string[]) {
    super(
      "Bound access changed",
      "The item's access policy changed during this operation. Refresh its sharing before retrying.",
    );
  }
}

/** A policy decision captures BOTH endpoints and their validators. Copied policy
 * snapshots must agree with that capture before it can authorize a write.
 * Every check rediscovers access to verify, never replace, the captured identity.
 * Only an explicitly selected, verified policy installation may change the destination baseline.
 */
export async function bindAccess(
  access: ReturnType<typeof accessControl>,
  from: string,
  to: string,
  destinationOnly = false,
  capturedSource?: AccessState,
) {
  const look = access.looks.recent();
  const resolve = async (url: string, look: AccessLook) => {
    const creation = access.creationReceipt(url);
    const [state, defaults] = await Promise.all([
      access.effective(url, false, true, look),
      url.endsWith("/") ? access.effective(`${url}.access-binding`, true, true, look) : undefined,
    ]);
    const resolved = {
      resource: requireAccess(state, url),
      governing: state.governing,
      own: state.own,
      inheritedThrough: state.inheritedThrough ?? [],
      creation,
      defaults: defaults && requireAccess(defaults, url),
    };
    // Own, effective and default policy reads form one capture. A repeated
    // endpoint must carry the same validator throughout that capture.
    const validators = new Map<string, string | null>();
    for (const identity of [
      ...ownAccessGuards(resolved.own),
      ...[resolved.resource, resolved.defaults].flatMap((policy) =>
        policy?.etag
          ? [
              {
                url: policy.url,
                etag: policy.etag,
                ...(policy.verifyHeaders ? { verifyHeaders: policy.verifyHeaders } : {}),
              },
            ]
          : [],
      ),
    ]) {
      if (validators.has(identity.url) && validators.get(identity.url) !== identity.etag)
        throw new DriveAccessChangedError(["The captured ACL changed"]);
      validators.set(identity.url, identity.etag);
    }
    return resolved;
  };
  const ends = from === to ? [resolve(from, look)] : [resolve(from, look), resolve(to, look)];
  await Promise.allSettled(ends);
  let source = await (ends[0] as (typeof ends)[number]);
  if (capturedSource) {
    if (capturedSource.status === "unknown") throw new DriveAccessError(capturedSource.cause);
    if (
      capturedSource.own?.url !== source.own?.url ||
      capturedSource.own?.policy?.etag !== source.own?.policy?.etag ||
      (capturedSource.status === "known" &&
        (capturedSource.policy.url !== source.resource.url ||
          capturedSource.policy.etag !== source.resource.etag))
    )
      throw new DriveAccessChangedError(["The copied ACL differs from its access binding"]);
  }
  let destination = from === to ? source : await (ends[1] as (typeof ends)[number]);
  let destinationOwn = destination.own;
  const retired = new Set<string>();
  const acceptCreation = (url: string, baseline: typeof source) => {
    const receipt = access.creationReceipt(url);
    if (!receipt || receipt === baseline.creation) return;
    const etag = receipt.get("etag");
    const endpoint = access.discover(url, receipt);
    if (!isStrongEtag(etag) || !endpoint) return;
    if (baseline.own && baseline.own.url !== endpoint)
      throw new DriveAccessChangedError(["The item's own ACL endpoint changed"]);
    baseline.own = {
      url: endpoint,
      policy: baseline.own?.policy ?? null,
      verifyResourceHeaders: access.captureEndpoint(url, receipt),
    };
    baseline.creation = receipt;
    if (url === to) destinationOwn = baseline.own;
  };
  const binding = {
    /** Synchronous endpoint assertions survive all final identity HEADs. */
    verifyEndpoint(resource: string, headers: Headers): void {
      if (resource === from) access.verifyEndpoint(resource, headers, source.own);
      if (resource === to) access.verifyEndpoint(resource, headers, destinationOwn);
    },
    get identities(): readonly PolicyIdentity[] {
      return (
        [
          [from, source],
          [to, destination],
        ] as const
      ).flatMap(([resource, baseline]) => {
        if (retired.has(resource)) return [];
        // Hydrate our conditional creation receipt before callers freeze the
        // final guard inputs. A later recheck must not discover an own endpoint
        // whose absence guard was omitted from that already-collected batch.
        acceptCreation(resource, baseline);
        // Existing ancestors must keep their access links. For a missing parent
        // check both its absence and the discovery on that response, alongside
        // the absent ACLs, after checking the governing policy.
        const present = baseline.inheritedThrough.filter((step) => !step.absent);
        return [
          ...ownAccessGuards(baseline.own),
          ...baseline.inheritedThrough.flatMap(({ url, absent, verifyHeaders }) =>
            absent ? [{ url, etag: null, verifyHeaders }] : [],
          ),
          ...baseline.inheritedThrough
            .slice(0, -1)
            .flatMap(({ acl }) => (acl ? [{ url: acl, etag: null }] : [])),
          ...[baseline.resource, baseline.defaults].flatMap((policy) =>
            policy?.etag
              ? [
                  {
                    url: policy.url,
                    etag: policy.etag,
                    inheritedFrom: present,
                    ...(policy.verifyHeaders ? { verifyHeaders: policy.verifyHeaders } : {}),
                  },
                ]
              : [],
          ),
        ];
      });
    },
    get destinationOwn() {
      return destinationOwn;
    },
    /** A leaf's full access proof consists of these documents, every
     * nearer absence in identities, and the links on the two endpoints
     * and their ancestors. No sibling is part of that proof. */
    get documents() {
      return [source.governing, destination.governing].filter(
        (policy): policy is OwnAccess => !!policy,
      );
    },
    source: source.resource,
    destination: destination.resource,
    /** Resource projections are only for access comparisons. Compensation must
     * retain the complete captured own ACL, including independent child defaults.
     */
    get destinationPolicy() {
      return destinationOwn?.policy ?? destination.resource;
    },
    retire: (url: string): void => {
      retired.add(url);
    },
    /** Re-resolve before removing our unchecked write, even if verification fails.
     * The caller must supply a conditional rollback of its captured PUT identity;
     * an access failure must not strand confidential bytes in a widened copy.
     */
    async rollback<T>(work: () => Promise<T>): Promise<T> {
      await binding.recheck().catch(() => undefined);
      return work();
    },
    installed(policy: OwnAccess, inherited = false) {
      if (!inherited)
        destinationOwn = {
          ...destinationOwn,
          url: policy.url,
          policy,
          ...resourceDiscoveryOptions(policy),
        };
      const defaults = access.defaults(policy, to);
      destination = {
        creation: access.creationReceipt(to),
        own: destinationOwn,
        governing: inherited ? destination.governing : policy,
        inheritedThrough: inherited ? destination.inheritedThrough : [],
        resource: access.forResource(policy, to),
        defaults: to.endsWith("/") ? defaults : undefined,
      };
      if (from === to) source = destination;
    },
    async recheck(look: AccessLook = access.looks.fresh()): Promise<void> {
      acceptCreation(from, source);
      acceptCreation(to, destination);
      // `resolve` reads both ends afresh; one resource at both ends is read once. A failure
      // waits for the other end, so no read is left behind for a rollback to race.
      const reads = [...new Set([from, to])]
        .filter((url) => !retired.has(url))
        .map(async (url) => [url, await resolve(url, look)] as const);
      await Promise.allSettled(reads);
      const current = new Map(await Promise.all(reads));
      const currentSource = current.get(from);
      const currentDestination = current.get(to);
      const gains = new Set<string>();
      let changed = false;
      for (const [before, current, isSource] of [
        [source, currentSource, !destinationOnly],
        [destination, currentDestination, false],
      ] as const) {
        if (!current) continue;
        if (
          before.own?.url !== current.own?.url ||
          before.own?.policy?.etag !== current.own?.policy?.etag ||
          // A rewritten rule can keep its weak validator and grant the
          // same modes. Compare the complete document, including defaults.
          (before.governing &&
            current.governing &&
            isCheckedTag(before.governing.etag) &&
            !isomorphicGraph(before.governing.dataset, current.governing.dataset)) ||
          before.inheritedThrough.length !== current.inheritedThrough.length ||
          before.inheritedThrough.some(
            ({ acl, absent }, i) =>
              acl !== current.inheritedThrough[i]?.acl ||
              absent !== current.inheritedThrough[i]?.absent,
          )
        )
          changed = true;
        for (const key of ["resource", "defaults"] as const) {
          const previous = before[key];
          const next = current[key];
          if (!previous || !next) continue;
          const wider = accessGains(previous, next);
          const narrower = accessGains(next, previous);
          if (
            previous.url !== next.url ||
            previous.etag !== next.etag ||
            wider.length ||
            narrower.length
          )
            changed = true;
          for (const agent of wider) gains.add(agent);
          if (isSource) for (const agent of narrower) gains.add(agent);
          // Narrowing the source can make a previously safe destination wider.
          if (isSource && narrower.length && currentDestination)
            for (const agent of accessGains(next, currentDestination.resource)) gains.add(agent);
        }
      }
      if (changed) throw new DriveAccessChangedError([...gains]);
    },
  };
  return binding;
}

/**
 * Begin the reads these bindings will need for this look while `work` makes its own. It decides
 * nothing: `work` still checks every binding, in its own order, against what the look has read.
 */
export async function readingAhead<T>(
  bindings: readonly { recheck(look: AccessLook): Promise<void> }[],
  look: AccessLook,
  work: () => Promise<T>,
): Promise<T> {
  const ahead = Promise.allSettled(bindings.slice(0, 8).map((binding) => binding.recheck(look)));
  try {
    return await work();
  } finally {
    await ahead;
  }
}

export type AccessBinding = Awaited<ReturnType<typeof bindAccess>>;

function parent(resource: string): string | undefined {
  if (new URL(resource).pathname === "/") return undefined;
  return new URL(resource.endsWith("/") ? ".." : ".", resource).href;
}

const SELECTORS = ["agent", "agentClass", "agentGroup"] as const;
/** Materialize only the effective grants, through typed ACL readers/writers. */
function projectAccess(
  own: OwnAccess,
  governed: string,
  resource: string,
  inherited: boolean,
): OwnAccess {
  const dataset = new Store();
  for (const authorization of new AclResource(own.dataset, DataFactory).authorizations) {
    const rule = new WritableAuthorization(authorization as Term, own.dataset, DataFactory);
    const targets = inherited
      ? [...rule.values(`${ACL}default`), ...rule.values(`${ACL}defaultForNew`)]
      : [...rule.values(`${ACL}accessTo`)];
    if (!targets.includes(governed)) continue;
    const target = new WritableAuthorization(DataFactory.blankNode(), dataset, DataFactory);
    target.type.add(`${ACL}Authorization`);
    target.accessTo = resource;
    if (resource.endsWith("/")) target.default = resource;
    for (const predicate of [...SELECTORS, "origin", "mode"])
      for (const value of rule.values(`${ACL}${predicate}`))
        target.values(`${ACL}${predicate}`).add(value);
  }
  return { ...own, dataset };
}

/** Install only grants applicable at the source; unrelated targets must never activate. */
function materializeAccess(own: OwnAccess, resource: string): OwnAccess {
  const dataset = new Store();
  for (const authorization of new AclResource(own.dataset, DataFactory).authorizations) {
    const rule = new WritableAuthorization(authorization as Term, own.dataset, DataFactory);
    const targets = [
      "accessTo",
      ...(resource.endsWith("/") ? ["default", "defaultForNew"] : []),
    ].filter((predicate) => rule.values(`${ACL}${predicate}`).has(resource));
    if (!targets.length) continue;
    // Rule names are local implementation details, not principals. Fresh subjects
    // make transplantation injective even if another rule already uses the name
    // a source subject would acquire at the destination.
    const target = new WritableAuthorization(DataFactory.blankNode(), dataset, DataFactory);
    target.type.add(`${ACL}Authorization`);
    for (const predicate of targets) target.values(`${ACL}${predicate}`).add(resource);
    for (const predicate of [...SELECTORS, "origin", "mode"])
      for (const value of rule.values(`${ACL}${predicate}`))
        target.values(`${ACL}${predicate}`).add(value);
  }
  // Preserve a known empty projection as an identifiable WAC deny-all ACL.
  // Omitting its own ACL would reactivate destination inheritance; an empty
  // document cannot be verified by the typed WAC reader.
  if (!dataset.size) {
    const deny = new WritableAuthorization(DataFactory.blankNode(), dataset, DataFactory);
    deny.type.add(`${ACL}Authorization`);
    deny.accessTo = resource;
  }
  return { ...own, dataset };
}

const SCOPES = ["accessTo", "default", "defaultForNew"] as const;
/**
 * Every single permission a WAC document states: scope, target, principal, conditions, mode.
 * Nothing when the document states anything else, which cannot be compared this way.
 */
function permissions(dataset: Store): Set<string> | undefined {
  const stated = new Set<string>();
  let understood = 0;
  for (const authorization of new AclResource(dataset, DataFactory).authorizations) {
    const rule = new WritableAuthorization(authorization as Term, dataset, DataFactory);
    const terms = (names: readonly string[]) =>
      names.flatMap((name) =>
        [...rule.values(`${ACL}${name}`)].map((value) => [name, value] as const),
      );
    const [scopes, agents, origins, modes] = [
      terms(SCOPES),
      terms(SELECTORS),
      terms(["origin"]),
      terms(["mode"]),
    ];
    understood += 1 + scopes.length + agents.length + origins.length + modes.length;
    const conditions = origins.map(([, origin]) => origin).sort();
    const allowed = new Set(modes.map(([, mode]) => mode));
    if (allowed.has(`${ACL}Write`)) allowed.add(`${ACL}Append`);
    for (const scope of scopes)
      for (const agent of [...agents, ...origins])
        for (const mode of allowed) stated.add(JSON.stringify([scope, agent, conditions, mode]));
  }
  return understood === dataset.size ? stated : undefined;
}

/**
 * Whether two WAC documents say the same. A pod with ACP hands back its rules regrouped, so equal
 * graphs are not required: each document must state exactly the other's permissions.
 */
export function samePolicy(expected: Store, actual: Store): boolean {
  if (sameGraph(expected, actual)) return true;
  const [left, right] = [permissions(expected), permissions(actual)];
  return (
    left !== undefined &&
    left.size === right?.size &&
    [...left].every((permission) => right.has(permission))
  );
}

/** Rebase ACL targets with distinct rule identities, preserving principals and conditions. */
function retargetAccess(source: OwnAccess, from: string, to: string, url = source.url): OwnAccess {
  return {
    ...source,
    url,
    dataset: relocate(
      materializeAccess(source, from).dataset,
      [
        [source.url, url],
        [from, to],
      ],
      new Set([`${ACL}accessTo`, `${ACL}default`, `${ACL}defaultForNew`]),
    ),
  };
}

export type AccessChoice = "move" | "keep" | "cancel";
export interface AccessChange {
  readonly from: string;
  readonly to: string;
  readonly gains: readonly string[];
  readonly canKeep: boolean;
}
export type ConfirmAccess = (change: AccessChange) => Promise<AccessChoice>;

const PUBLIC = "http://xmlns.com/foaf/0.1/Agent";
const AUTHENTICATED = `${ACL}AuthenticatedAgent`;
/** Conservative clause comparison: uncertain group/class/origin relationships prompt. */
export function accessGains(source: OwnAccess, destination: OwnAccess): string[] {
  const clauses = (policy: OwnAccess) =>
    [...new AclResource(policy.dataset, DataFactory).authorizations].flatMap((authorization) => {
      const rule = new WritableAuthorization(authorization as Term, policy.dataset, DataFactory);
      const origins = [...rule.values(`${ACL}origin`)];
      const modes = [...rule.values(`${ACL}mode`)];
      if (modes.includes(`${ACL}Write`)) modes.push(`${ACL}Append`);
      return [...SELECTORS, "origin" as const].flatMap((predicate) =>
        [...rule.values(`${ACL}${predicate}`)].map((agent) => ({
          predicate,
          agent,
          // WAC authorizes the principal and application independently. An
          // origin-only authorization must survive comparison and intersection.
          origins: predicate === "origin" ? [] : origins,
          modes,
        })),
      );
    });
  const before = clauses(source);
  const gains = new Set<string>();
  for (const grant of clauses(destination)) {
    if (!grant.modes.length) continue;
    const covered = grant.modes.every((mode) =>
      before.some(
        (existing) =>
          existing.modes.includes(mode) &&
          (!existing.origins.length ||
            (grant.origins.length > 0 &&
              grant.origins.every((origin) => existing.origins.includes(origin)))) &&
          ((existing.predicate === grant.predicate && existing.agent === grant.agent) ||
            (grant.predicate !== "origin" &&
              existing.predicate === "agentClass" &&
              (existing.agent === PUBLIC ||
                (existing.agent === AUTHENTICATED && grant.predicate === "agent")))),
      ),
    );
    if (covered) continue;
    const name =
      grant.predicate === "origin"
        ? `Application ${grant.agent}`
        : grant.agent === PUBLIC
          ? "Everyone (public)"
          : grant.agent === AUTHENTICATED
            ? "Authenticated agents"
            : grant.predicate === "agentGroup"
              ? `Group ${grant.agent}`
              : grant.agent;
    gains.add(grant.origins.length ? `${name} from ${grant.origins.join(", ")}` : name);
  }
  return [...gains];
}
