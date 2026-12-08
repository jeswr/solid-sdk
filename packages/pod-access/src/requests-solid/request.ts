// AUTHORED-BY Claude Opus 5.5
// SDK-APP-06 request(): post an ODRL access request (an as:Offer) to the owner's LDN inbox, in
// the shape `listRequests` reads back. The inbox is the owner's; nothing here uses the session.

import { isWithinPodScope } from "@jeswr/guarded-fetch";
import { isHttpIri } from "@jeswr/rdf-serialize";
import { policyToRdf } from "@jeswr/solid-odrl";
import { NamedNodeAs, NamedNodeFrom, SetFrom, TermWrapper } from "@rdfjs/wrapper";
import { DataFactory, Store } from "n3";
import { agentUrl, httpUrl, publicHttpsUrl, publicTransport, read } from "./http.js";
import type { RequestMode } from "./inbox.js";
import { set, turtle, values } from "./rdf.js";
import { ACCM, DCT, DPV, FOAF, LDP, RDF } from "./vocab.js";

/** Longest free-text purpose or requester name a request may carry. */
export const MAX_PURPOSE_LENGTH = 500;
/** Most data types plus targets one request may name. */
export const MAX_REQUEST_TARGETS = 100;

const AS_OFFER = "https://www.w3.org/ns/activitystreams#Offer";
const AS_ACTOR = "https://www.w3.org/ns/activitystreams#actor";
/** The new document's own IRI while it is built; serialised as `<>`. Never accepted as input. */
const SELF = "https://pod-access.invalid/request/self";
const MODES: readonly RequestMode[] = ["read", "write", "append"];

export interface SolidAccessRequest {
  /** The owner whose inbox receives the request (their WebID). */
  owner: string;
  /** The requesting agent's WebID: the ODRL assignee. */
  requester: string;
  /** Requester's display name, kept in the notification only. */
  requesterName?: string;
  /** Data classes (resolved by the owner's Type Index) and/or exact resource URLs. */
  dataTypes?: string[];
  targets?: string[];
  modes: RequestMode[];
  /** A purpose IRI (an ODRL constraint) or short text (DPV hasPurpose), at most 500 characters. */
  purpose?: string;
  /** Requested end of access; must be in the future. */
  expiresAt?: Date;
}
export interface RequestOptions {
  /**
   * Unauthenticated transport for the owner's profile and inbox (forced to `credentials: "omit"`
   * and `redirect: "error"`). The inbox must accept public Append, as Solid inboxes do.
   */
  publicFetch: typeof fetch;
  /** The owner's inbox, when already known; otherwise discovered from the owner's profile. */
  inbox?: string;
  now?: () => Date;
  signal?: AbortSignal;
}
export interface RequestResult {
  inbox: string;
  /** The created notification, only when the server's Location is inside the inbox. */
  url?: string;
}

function text(value: string, what: string): string {
  if (typeof value !== "string" || value.trim() === "" || value.length > MAX_PURPOSE_LENGTH)
    throw new RangeError(`${what} must be 1-${MAX_PURPOSE_LENGTH} characters`);
  return value;
}
function iri(value: string): string {
  httpUrl(value);
  if (value.startsWith("https://pod-access.invalid/")) throw new TypeError("Reserved IRI");
  return value;
}

/** Build the request's Turtle; exported for tests and for apps that deliver it themselves. */
export async function requestTurtle(req: SolidAccessRequest, now: Date): Promise<string> {
  const requester = iri(agentUrl(req.requester));
  const dataTypes = [...new Set((req.dataTypes ?? []).map(iri))];
  const targets = [...new Set((req.targets ?? []).map(iri))];
  const all = [...dataTypes, ...targets];
  if (all.length === 0 || all.length > MAX_REQUEST_TARGETS)
    throw new RangeError(`A request names 1-${MAX_REQUEST_TARGETS} data types or targets`);
  const modes = [...new Set(req.modes)];
  if (modes.length === 0 || modes.some((m) => !MODES.includes(m)))
    throw new TypeError("A request needs read, write or append modes");
  if (req.expiresAt !== undefined) {
    if (!(req.expiresAt instanceof Date) || !Number.isFinite(req.expiresAt.getTime()))
      throw new TypeError("Expected a valid expiry date");
    if (req.expiresAt.getTime() <= now.getTime())
      throw new RangeError("The requested expiry is in the past");
  }
  const purposeIri =
    req.purpose !== undefined && isHttpIri(req.purpose) ? iri(req.purpose) : undefined;
  const purposeText =
    req.purpose !== undefined && purposeIri === undefined
      ? text(req.purpose, "Purpose")
      : undefined;
  const constraints = [
    ...(purposeIri
      ? [{ leftOperand: "purpose" as const, operator: "eq" as const, rightOperand: purposeIri }]
      : []),
    ...(req.expiresAt
      ? [
          {
            leftOperand: "dateTime" as const,
            operator: "lteq" as const,
            rightOperand: req.expiresAt.toISOString(),
          },
        ]
      : []),
  ];
  const dataset = new Store(
    policyToRdf({
      id: SELF,
      type: "Offer",
      assignee: requester,
      permissions: all.flatMap((target) =>
        modes.map((action) => ({
          type: "permission" as const,
          action,
          target,
          assignee: requester,
          ...(constraints.length && { constraints }),
        })),
      ),
    }),
  );
  const self = new TermWrapper(SELF, dataset, DataFactory);
  SetFrom.subjectPredicate(self, RDF.type, NamedNodeAs.string, NamedNodeFrom.string).add(AS_OFFER);
  const classes = SetFrom.subjectPredicate(
    self,
    ACCM.dataClass,
    NamedNodeAs.string,
    NamedNodeFrom.string,
  );
  for (const type of dataTypes) classes.add(type);
  set(dataset, SELF, AS_ACTOR, requester, true);
  set(dataset, SELF, ACCM.status, ACCM.Pending, true);
  set(dataset, SELF, DCT.created, now);
  if (purposeText !== undefined) set(dataset, SELF, DPV.hasPurpose, purposeText);
  if (req.requesterName !== undefined)
    set(dataset, requester, FOAF.name, text(req.requesterName, "Requester name"));
  return turtle(dataset, SELF);
}

/**
 * POST an access request to the owner's LDN inbox (`ldp:inbox` on the owner's WebID profile,
 * read without credentials). The result names the created notification only when the server's
 * Location is inside that inbox; any other Location is ignored, never followed.
 */
export async function request(
  req: SolidAccessRequest,
  options: RequestOptions,
): Promise<RequestResult> {
  const owner = publicHttpsUrl(req.owner);
  const body = await requestTurtle(req, (options.now ?? (() => new Date()))());
  const fetchFn = publicTransport(options.publicFetch, options.signal);
  let inbox = options.inbox;
  if (inbox === undefined) {
    const profile = await read(owner, fetchFn);
    const found = profile ? values(profile.dataset, owner, LDP.inbox) : [];
    if (found.length !== 1) throw new Error("The owner has no single inbox to request access at");
    inbox = found[0] as string;
  }
  inbox = publicHttpsUrl(inbox);
  if (new URL(inbox).hash || new URL(inbox).search) throw new TypeError("Invalid inbox");
  const response = await fetchFn(inbox, {
    method: "POST",
    headers: { "content-type": "text/turtle" },
    body,
  });
  if (!response.ok) throw new Error(`The owner's inbox refused the request (${response.status})`);
  const location = response.headers.get("location");
  if (location === null) return { inbox };
  let url: string;
  try {
    url = httpUrl(new URL(location, inbox).href);
  } catch {
    return { inbox };
  }
  const inside = url !== inbox && isWithinPodScope(inbox.endsWith("/") ? inbox : `${inbox}/`, url);
  return inside ? { inbox, url } : { inbox };
}
