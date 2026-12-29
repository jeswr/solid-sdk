// AUTHORED-BY Codex GPT-6.3-Astra
// AUTHORED-BY Codex GPT-6
import { type OdrlConstraint, policyFromRdf, policyInstantMilliseconds } from "@jeswr/solid-odrl";
import { canonicalize } from "@jeswr/suite-vocab";
import type { DatasetCore, Term } from "@rdfjs/types";
import { Container } from "@solid/object";
import { DataFactory } from "n3";
import type { RecordedChoices } from "./approval.js";
import { accmTerm } from "./canonical-vocab.js";
import {
  agentUrl,
  httpUrl,
  MAX_LISTING_BYTES,
  MAX_MEMBERS,
  publicTransport,
  read,
  readProfile,
  scoped,
  transport,
} from "./http.js";
import { values } from "./rdf.js";
import { requestedResources } from "./resources.js";
import { ACCM, DCT, DPV, FOAF, LDP, ODRL, RDF, XSD } from "./vocab.js";

export type RequestMode = "read" | "write" | "append";
export type RequestStatus = "pending" | "approving" | "approved" | "denied";
export type AccessRequestEntry =
  | { id: string; status: "unreadable" }
  | {
      id: string;
      status: RequestStatus;
      requester: string;
      /** Notification-local name only; listing never dereferences the requester. */
      requesterName?: string;
      purpose?: string;
      /** The requester's note to the owner (dct:description), notification-local text. */
      message?: string;
      /** Existing approval candidates: declared classes, falling back to ODRL targets. */
      dataTypes: string[];
      /** Explicit accm:dataClass values only. Present on all new listings. */
      declaredDataTypes?: string[];
      /** Original ODRL targets other than declared classes. Never resolved by listing. */
      targets?: string[];
      /**
       * The files and folders this request asks for exactly: data types that are inside the owner's
       * storage, when no class is declared. Approving one shares that resource, never what a Type
       * Index says. Present only on listings, and only when there is one.
       */
      resources?: string[];
      /** Recognised modes per original ODRL target, including class IRIs, before projection. */
      modesByTarget?: Record<string, RequestMode[]>;
      /** All requested modes, including those on explicit resources. */
      modes: RequestMode[];
      /** Only rules targeting this type (including known aliases) authorize its registrations. */
      modesByType: Record<string, RequestMode[]>;
      requestedDuration?: string;
      expiresAt?: string;
      created?: string;
      decidedAt?: string;
      /**
       * The choices of an approval the owner's own records hold for this pending or Approving
       * request (pinned, possibly by another tab, and not finished yet). Absent when there is none.
       */
      recorded?: RecordedChoices;
    };

/** A readable request, as decide() projects it. */
export type RequestEntry = Exclude<AccessRequestEntry, { status: "unreadable" }>;

export interface ListRequestsOptions {
  fetch: typeof fetch;
  webId: string;
  storage: string;
  inbox?: string;
  profile?: DatasetCore;
  /**
   * Unauthenticated transport used only to read an owner profile hosted outside storage
   * (forced to `credentials: "omit"` and `redirect: "error"`). Without it, such a profile is
   * not read and the inbox must be supplied.
   */
  publicFetch?: typeof fetch;
  signal?: AbortSignal;
  /** How many of the newest items to read, each a request of its own. MAX_MEMBERS when absent. */
  limit?: number;
  /** Called when the inbox holds more than was read: the newest `read` of `listed` items. */
  onTruncated?: (listed: number, read: number) => void;
}

const ACTIONS: Readonly<Record<string, RequestMode>> = Object.freeze({
  read: "read",
  use: "read",
  index: "read",
  aggregate: "read",
  write: "write",
  modify: "write",
  delete: "write",
  append: "append",
});
const STATUSES: Readonly<Record<string, RequestStatus>> = Object.freeze({
  [ACCM.Pending]: "pending",
  [ACCM.Approving]: "approving",
  [ACCM.Approved]: "approved",
  [ACCM.Denied]: "denied",
});

export interface ParsedRequest {
  entry: AccessRequestEntry;
  dataset: DatasetCore;
  etag: string | null;
  targets: string[];
  /**
   * `modesByType` as releases before sst-03f1 projected it, where a rule on any target other than
   * a declared class applied to every declared class. Only the approval audit reads it, to find
   * decision records pinned under that rule; never use it to grant.
   */
  legacyModesByType: Record<string, RequestMode[]>;
}

// The ODRL reader picks the first policy, action and target. Reject ambiguous documents
// before projection so RDF iteration order can never hide a target or select a mode.
function ambiguousOffer(dataset: DatasetCore): boolean {
  const iri = DataFactory.namedNode;
  let subject: Term | undefined;
  for (const type of ["Policy", "Set", "Offer", "Agreement"]) {
    for (const q of dataset.match(null, iri(RDF.type), iri(ODRL.ns + type))) {
      if (subject && !subject.equals(q.subject)) return true;
      subject = q.subject;
    }
  }
  for (const permission of dataset.match(subject, iri(`${ODRL.ns}permission`))) {
    for (const field of ["target", "action"]) {
      const terms = dataset.match(permission.object, iri(ODRL.ns + field));
      if (terms.size > 1) return true;
      for (const q of terms) if (q.object.termType !== "NamedNode") return true;
    }
  }
  return false;
}

// Check every boundary before the permission contributes a mode, target or assignee.
function invalidTime({ leftOperand, datatype, rightOperand }: OdrlConstraint): boolean {
  if (
    leftOperand !== "dateTime" &&
    datatype !== XSD.dateTime &&
    datatype !== "http://www.w3.org/2001/XMLSchema#date"
  )
    return false;
  const values = Array.isArray(rightOperand) ? rightOperand : [rightOperand];
  return values.some((value) => !Number.isFinite(policyInstantMilliseconds(value)));
}

/** The lenient foreign-RDF projection from access-manager, with explicit work limits. */
export function project(id: string, dataset: DatasetCore, etag: string | null): ParsedRequest {
  const unreadable: ParsedRequest = {
    entry: { id, status: "unreadable" },
    dataset,
    etag,
    targets: [],
    legacyModesByType: {},
  };
  try {
    if (ambiguousOffer(dataset)) return unreadable;
    const policy = policyFromRdf(dataset);
    if (policy === undefined) return unreadable;
    const modes = new Set<RequestMode>();
    const rules: { mode: RequestMode; target: string }[] = [];
    const targets = new Map<string, Set<RequestMode>>();
    const assignees = new Set<string>();
    let purpose: string | undefined;
    let expiresAt: string | undefined;
    let requestedDuration: string | undefined;
    for (const rule of policy.permissions ?? []) {
      if (
        rule.constraints?.some(invalidTime) ||
        rule.duties?.some((duty) => duty.constraints?.some(invalidTime))
      )
        continue;
      const assignee = rule.assignee ?? policy.assignee;
      if (assignee !== undefined) assignees.add(assignee);
      const mode = ACTIONS[rule.action];
      if (rule.target !== undefined) {
        const target = httpUrl(rule.target);
        const requested = targets.get(target) ?? new Set<RequestMode>();
        if (mode !== undefined) {
          requested.add(mode);
          rules.push({ mode, target: canonicalize(target) });
        }
        targets.set(target, requested);
      }
      if (mode !== undefined) modes.add(mode);
      for (const constraint of rule.constraints ?? []) {
        if (constraint.leftOperand === "purpose" && typeof constraint.rightOperand === "string") {
          purpose = constraint.rightOperand;
        }
        if (
          constraint.leftOperand === "elapsedTime" &&
          typeof constraint.rightOperand === "string"
        ) {
          requestedDuration = constraint.rightOperand;
        }
        if (
          constraint.leftOperand === "dateTime" &&
          (constraint.operator === "lt" || constraint.operator === "lteq")
        ) {
          if (
            typeof constraint.rightOperand !== "string" ||
            !Number.isFinite(policyInstantMilliseconds(constraint.rightOperand))
          )
            return unreadable;
          expiresAt = constraint.rightOperand;
        }
      }
    }
    // One request, one recipient: rules naming different assignees cannot be merged into one grant.
    if (assignees.size !== 1 || modes.size === 0 || targets.size === 0) return unreadable;
    const requester = [...assignees][0] as string;
    agentUrl(requester);
    const statusValues = values(dataset, id, ACCM.status);
    const status =
      statusValues.length === 0 ? "pending" : STATUSES[accmTerm(statusValues[0] as string)];
    if (status === undefined || statusValues.length > 1) return unreadable;
    const explicit = values(dataset, id, ACCM.dataClass).map((iri) => accmTerm(httpUrl(iri)));
    const requesterName =
      values(dataset, requester, FOAF.name)[0] ??
      values(dataset, requester, "http://www.w3.org/2006/vcard/ns#fn")[0];
    purpose ??= values(dataset, id, DPV.hasPurpose)[0];
    expiresAt ??= values(dataset, id, DPV.hasExpiryTime)[0];
    const message = values(dataset, id, DCT.description)[0];
    const declaredDataTypes = [...new Set(explicit)];
    const allTargets = [...targets.keys()];
    const declared = new Set(declaredDataTypes.map(canonicalize));
    const dataTypes = declaredDataTypes.length ? [...declaredDataTypes] : [...allTargets];
    const modesByType: Record<string, RequestMode[]> = {};
    const legacyModesByType: Record<string, RequestMode[]> = {};
    for (const type of dataTypes) {
      const canonical = canonicalize(type);
      const own = new Set<RequestMode>();
      const legacy = new Set<RequestMode>();
      for (const rule of rules) {
        // Resource permissions are display-only. Never spread them across a class's instances.
        if (canonical === rule.target) own.add(rule.mode);
        // The old rule (audit only): with declared classes, any other target's rule spread.
        if (canonical === rule.target || (declared.size > 0 && !declared.has(rule.target)))
          legacy.add(rule.mode);
      }
      if (own.size > 0) modesByType[type] = [...own];
      if (legacy.size > 0) legacyModesByType[type] = [...legacy];
    }
    const entry: AccessRequestEntry = {
      id,
      status,
      requester,
      dataTypes,
      declaredDataTypes,
      targets: allTargets.filter((target) => !declared.has(canonicalize(target))),
      modesByTarget: Object.fromEntries([...targets].map(([target, own]) => [target, [...own]])),
      modes: [...modes],
      modesByType,
      ...(requesterName !== undefined && { requesterName }),
      ...(purpose !== undefined && { purpose }),
      ...(message !== undefined && { message }),
      ...(expiresAt !== undefined && { expiresAt }),
      ...(requestedDuration !== undefined && { requestedDuration }),
      ...(values(dataset, id, DCT.created)[0] !== undefined && {
        created: values(dataset, id, DCT.created)[0],
      }),
      ...(values(dataset, id, `${ACCM.ns}decidedAt`)[0] !== undefined && {
        decidedAt: values(dataset, id, `${ACCM.ns}decidedAt`)[0],
      }),
    };
    return { entry, dataset, etag, targets: allTargets, legacyModesByType };
  } catch {
    return unreadable;
  }
}

/** Every child a listing names; hostile sibling subjects carry no authority. */
export function childrenOf(dataset: DatasetCore, container: string): string[] {
  const node = new Container(container, dataset, DataFactory);
  const out: string[] = [];
  // The upstream all-or-nothing getter can throw on a malformed sibling: filter each term first.
  for (const q of dataset.match(
    DataFactory.namedNode(node.value),
    DataFactory.namedNode(LDP.contains),
  )) {
    if (q.object.termType !== "NamedNode") continue;
    out.push(q.object.value);
  }
  return [...new Set(out)];
}

/** At most MAX_MEMBERS children, in the server's order: callers refuse a listing that reaches it. */
export function members(dataset: DatasetCore, container: string): string[] {
  return childrenOf(dataset, container).slice(0, MAX_MEMBERS);
}

/** Newest first by the dates the listing itself gives, then what it doesn't date, in its order. */
function newestFirst(dataset: DatasetCore, urls: readonly string[]): string[] {
  const dated = urls.map((url) => {
    const time = Date.parse(values(dataset, url, DCT.modified)[0] ?? "");
    return { url, time: Number.isNaN(time) ? Number.NEGATIVE_INFINITY : time };
  });
  // Two without dates give NaN: like equal dates, they keep the listing's order.
  return dated.sort((a, b) => b.time - a.time || 0).map(({ url }) => url);
}

/** The owner's storage-scoped ldp:inbox (supplied, or from the profile), if there is one. */
export async function discoverInbox(
  options: ListRequestsOptions,
  fetchFn: typeof fetch,
): Promise<string | undefined> {
  let inbox = options.inbox;
  if (inbox === undefined) {
    const publicFetch = options.publicFetch && publicTransport(options.publicFetch, options.signal);
    const profile =
      options.profile ??
      (await readProfile(options.webId, options.storage, fetchFn, publicFetch))?.dataset;
    if (!profile) return undefined;
    inbox = values(profile, options.webId, LDP.inbox)[0];
  }
  return inbox === undefined ? undefined : scoped(options.storage, inbox);
}

/** Inbox members a listing visits: never nested containers or access documents. */
export function isListedMember(member: string): boolean {
  return !member.endsWith("/") && !member.endsWith(".acl");
}

/** Discover ldp:inbox and list its newest `limit`, each bounded to MAX_NOTIFICATION_BYTES. */
export async function listInbox(options: ListRequestsOptions): Promise<AccessRequestEntry[]> {
  const fetchFn = transport(options.fetch, options.signal);
  const inbox = await discoverInbox(options, fetchFn);
  if (inbox === undefined) return [];
  const listing = await read(inbox, transport(options.fetch, options.signal, MAX_LISTING_BYTES));
  if (!listing) return [];
  const all = childrenOf(listing.dataset, inbox).filter(isListedMember);
  const newest = newestFirst(listing.dataset, all).slice(
    0,
    Math.max(1, options.limit ?? MAX_MEMBERS),
  );
  if (newest.length < all.length) options.onTruncated?.(all.length, newest.length);
  const out: AccessRequestEntry[] = [];
  for (const member of newest) {
    options.signal?.throwIfAborted();
    try {
      const id = scoped(options.storage, member);
      const notification = await read(id, fetchFn);
      const entry: AccessRequestEntry = notification
        ? project(id, notification.dataset, notification.etag).entry
        : { id, status: "unreadable" };
      if (entry.status !== "unreadable") {
        const resources = requestedResources(entry, options.storage);
        if (resources.length > 0) entry.resources = resources;
      }
      out.push(entry);
    } catch {
      options.signal?.throwIfAborted();
      out.push({ id: member, status: "unreadable" });
    }
  }
  return out;
}
