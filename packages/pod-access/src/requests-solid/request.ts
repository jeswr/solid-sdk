// AUTHORED-BY Claude Fable 5.2
// Ask a Solid data owner for access: an ODRL Offer, also typed as an ActivityStreams Offer,
// POSTed to the owner's LDN inbox (SDK-APP-06). `listRequests` reads it back as a pending request.
import { policyToRdf } from "@jeswr/solid-odrl";
import { NamedNodeAs, NamedNodeFrom, SetFrom, TermWrapper } from "@rdfjs/wrapper";
import { DataFactory, Store } from "n3";
import { type ClientTransportOptions, createInboxReader, createNotifyFetch } from "../notify.js";
import { agentUrl, httpUrl } from "./http.js";
import type { RequestMode } from "./inbox.js";
import { set, turtle } from "./rdf.js";
import { ACCM, DCT, RDF } from "./vocab.js";

const AS = "https://www.w3.org/ns/activitystreams#";
const MODES: readonly RequestMode[] = Object.freeze(["read", "write", "append"] as const);
/** The most data types one request may name. */
export const MAX_REQUEST_TYPES = 32;
/** The longest purpose (IRI or short text) one request may carry, in UTF-16 code units. */
export const MAX_REQUEST_PURPOSE_LENGTH = 1024;

/** What a requester asks of an owner. Every data type is asked for with the same modes. */
export interface SolidAccessRequest {
  /** The data owner's WebID; their `ldp:inbox` receives the request. */
  owner: string;
  /** Class IRIs (as registered in the owner's Type Index) the access is asked for. */
  dataTypes: readonly string[];
  modes: readonly RequestMode[];
  /** A purpose IRI (for example a DPV purpose) or a short text. */
  purpose?: string;
  /** Asked-for end of access. Solid servers do not enforce it; the owner's receipt records it. */
  expiresAt?: Date;
}

/** The requester's session transport, guarded as notification delivery is. */
export interface RequestOptions extends ClientTransportOptions {
  /** The requester's own WebID, written as the requesting agent. */
  webId: string;
  clock?: () => number;
}

/**
 * POST an access request to the owner's inbox, discovered from the owner's WebID profile with
 * the `./notify` inbox discovery (public HTTPS, no redirects, cached). The server assigns the
 * request's URL: the document describes itself as `<>`. Throws when the request is invalid, the
 * owner has no usable inbox or the inbox refuses the request; nothing is retried. `url` is the
 * `Location` the inbox returned when it names a resource inside that inbox, otherwise null.
 */
export async function request(
  req: SolidAccessRequest,
  options: RequestOptions,
): Promise<{ url: string | null; inbox: string }> {
  // Validate and copy everything before the first await.
  const requester = agentUrl(options.webId);
  const owner = agentUrl(req.owner);
  if (!Array.isArray(req.dataTypes) || !Array.isArray(req.modes))
    throw new TypeError("A request needs dataTypes and modes");
  const dataTypes = [...new Set(req.dataTypes.map((type) => httpUrl(type)))];
  const modes = [...new Set(req.modes)];
  if (dataTypes.length === 0 || dataTypes.length > MAX_REQUEST_TYPES)
    throw new RangeError(`A request names 1 to ${MAX_REQUEST_TYPES} data types`);
  if (modes.length === 0 || modes.some((mode) => !MODES.includes(mode)))
    throw new TypeError("A request needs read, write or append modes");
  const purpose = req.purpose;
  if (purpose !== undefined && (typeof purpose !== "string" || purpose.trim() === ""))
    throw new TypeError("A request purpose must be a non-empty string");
  if (purpose !== undefined && purpose.length > MAX_REQUEST_PURPOSE_LENGTH)
    throw new RangeError(
      `A request purpose is at most ${MAX_REQUEST_PURPOSE_LENGTH} characters long`,
    );
  const expiresAt = req.expiresAt;
  if (
    expiresAt !== undefined &&
    !(expiresAt instanceof Date && Number.isFinite(expiresAt.getTime()))
  )
    throw new TypeError("expiresAt must be a valid Date");
  const expiry = expiresAt?.toISOString();
  const created = new Date((options.clock ?? Date.now)());

  const inbox = await createInboxReader(options).inbox(owner);
  if (inbox === null) throw new Error("The owner has no usable inbox for access requests");

  // The inbox assigns the document URL; this placeholder is serialised as `<>`.
  const self = `urn:uuid:${crypto.randomUUID()}`;
  const constraints = [
    ...(purpose !== undefined
      ? [{ leftOperand: "purpose" as const, operator: "eq" as const, rightOperand: purpose }]
      : []),
    ...(expiry !== undefined
      ? [{ leftOperand: "dateTime" as const, operator: "lteq" as const, rightOperand: expiry }]
      : []),
  ];
  const dataset = new Store(
    policyToRdf({
      id: self,
      type: "Offer",
      assignee: requester,
      permissions: dataTypes.flatMap((target) =>
        modes.map((action) => ({
          type: "permission" as const,
          action,
          target,
          assignee: requester,
          constraints,
        })),
      ),
    }),
  );
  const node = new TermWrapper(self, dataset, DataFactory);
  SetFrom.subjectPredicate(node, RDF.type, NamedNodeAs.string, NamedNodeFrom.string).add(
    `${AS}Offer`,
  );
  const classes = SetFrom.subjectPredicate(
    node,
    ACCM.dataClass,
    NamedNodeAs.string,
    NamedNodeFrom.string,
  );
  for (const type of dataTypes) classes.add(type);
  set(dataset, self, `${AS}actor`, requester, true);
  set(dataset, self, DCT.created, created);
  const body = await turtle(dataset, self);

  const response = await createNotifyFetch(options)(inbox, {
    method: "POST",
    headers: { "content-type": "text/turtle" },
    body,
  });
  if (!response.ok) throw new Error(`The owner's inbox refused the request (${response.status})`);
  // The inbox chooses this header. Only a resource inside the inbox is reported: any other URL
  // (another origin, or elsewhere on this one) would steer a later read by the caller.
  let url: string | null = null;
  try {
    const location = httpUrl(new URL(response.headers.get("location") ?? "", inbox).href);
    const scope = inbox.endsWith("/") ? inbox : `${inbox}/`;
    // An inbox that names itself assigned no resource.
    if (location.startsWith(scope) && location !== scope) url = location;
  } catch {
    url = null;
  }
  return { url, inbox };
}
