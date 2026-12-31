// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.1-Sol
// What a write's answer must show. The site model carries it as `Operation.writeResponse`.

import type { Operation } from "@jeswr/site-model";
import { type Extraction, responseIdentity, SCHEMA } from "@jeswr/site-model";
import { attribute, jsonPointer, parseHtml } from "./dom.js";
import { extract } from "./extract.js";
import {
  AUTHENTICATION_REFUSALS,
  addressesLoginRoute,
  type LivenessRead,
  loginRoute,
  ROUTED_REFUSALS,
} from "./liveness.js";
import { guardUrl } from "./origin.js";
import { renderedElements, renderedText } from "./rendered.js";
import {
  createdObjectType,
  landingItemValues,
  responsePageError,
  sentInputValue,
} from "./response-evidence.js";
import { BindingError, expandIri, ID_PROPERTIES } from "./values.js";
import type { WitnessedScopeConstant } from "./verification-context.js";

export interface EffectVerification {
  operation: string;
  bind: Record<string, { input: string } | { value: string }>;
  identityInput: string;
  identityPattern: string;
  identityAliases?: string[];
  /** Witnessed input-to-read-field pairings, or a demonstrated numeric delta (for example a vote count). */
  changes: {
    input: string;
    property: string;
    mode?: "delta";
    /** Exact numeric presentation witnessed after submitting this typed input. */
    format?: { prefix: string; suffix: string; scale: number };
  }[];
  /** A witnessed display slug immediately following the numeric resource identity. */
  displaySlug?: boolean;
  /** Missing-resource response fetched for this read and scope after a witnessed deletion. */
  notFound?: { status: 404 | 410; contentType: string; structure: string };
  /**
   * Session liveness proof for a not-found deletion: after the absence read, this learned read
   * must return its learned success signature in the same session, or the deletion is Uncertain.
   */
  liveness?: LivenessRead;
  /** Read-only constants whose post-write target and submitted values were witnessed. */
  scopeConstants?: WitnessedScopeConstant[];
  /** Demonstrated changes to literal form fields; unchanged carried fields are excluded. */
  constantChanges?: { name: string; value: string; property: string }[];
}

export function requiresEffectVerification(operation: Operation): boolean {
  return (
    operation.effect !== "read" &&
    ![
      "CreateAction",
      "AddAction",
      "AddToCartAction",
      "ReviewAction",
      "CommentAction",
      "BuyAction",
      "OrderAction",
      "PayAction",
      "RegisterAction",
    ].some((type) => operation.actionType === `${SCHEMA}${type}`) &&
    operation.actionType !== "https://jeswr.org/ns/site-action#LoginAction"
  );
}

export interface WriteResponsePolicy {
  /** On-origin URL/path with whole-segment {variables}, e.g. /products/id/{id}. */
  createdLocationPattern: string;
  errorLocationPatterns?: string[];
  /** Non-creating writes can complete at a collection without promoting its URL. */
  completionOnly?: boolean;
  /** Exact submitted input and main-item field used as positive creation evidence. */
  inputEvidence?: { input: string; property: string };
  /** Exact redirect count and final status witnessed by the profiler. */
  redirectCount?: number;
  finalStatus?: number;
  /** Learned read of the landing resource, checked before admitting its identity. */
  extraction?: Extraction;
  /** A learned GET returning exactly one item by the created identity. */
  readBack?: {
    operation: string;
    bind: Record<string, { identity: true } | { input: string } | { value: string }>;
    /** Exact witnessed resource route; only the new identity occupies {id}. */
    identityPattern: string;
    /** Additional resource routes witnessed as aliases of the same read item. */
    identityAliases?: string[];
  };
  /** Ignored legacy artifact. Reprofile to learn runtime effect verification. */
  successFlash?: string[];
  /** A witnessed read of the existing target, run before and after the approved write. */
  verification?: EffectVerification;
  success?:
    | { format: "json"; path: string; value: string }
    | { format: "html"; selector: string; attribute?: string; value?: string };
}

function patternPath(pattern: string, origin: string): RegExp {
  const marked = pattern.replace(/\{[A-Za-z][\w]*\}/g, "sab_pattern_slot");
  const url = guardUrl(marked, origin);
  if (url.search || url.hash || /[{}]/.test(marked))
    throw new BindingError("invalid created-location pattern");
  const parts = url.pathname.split("/").map((part) => {
    if (part === "sab_pattern_slot") return "[^/]+";
    if (part.includes("sab_pattern_slot"))
      throw new BindingError("created-location slots must occupy whole segments");
    return part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  });
  return new RegExp(`^${parts.join("/")}$`);
}

function hasCreationEvidence(policy: WriteResponsePolicy): boolean {
  return !!(policy.inputEvidence || policy.extraction || policy.readBack);
}

export function validateWriteResponsePolicy(
  policy: WriteResponsePolicy,
  origin: string,
  operation?: Operation,
): void {
  const verification = policy.verification;
  if (operation) {
    const verifiesEffect = requiresEffectVerification(operation);
    if (verification && !verifiesEffect)
      throw new BindingError("this action cannot use effect verification");
    if ((verifiesEffect || policy.completionOnly) && hasCreationEvidence(policy))
      throw new BindingError("this policy cannot use created-item evidence");
    if (verification) {
      if (operation.actionType === `${SCHEMA}DeleteAction`) {
        if (verification.changes?.length || verification.constantChanges?.length)
          throw new BindingError("deletion verification cannot check value changes");
      } else if (verification.notFound || verification.liveness) {
        throw new BindingError("only deletion verification can use absence or liveness evidence");
      }
    }
  }
  if (verification?.changes?.some((change) => change.mode === "delta" && change.format))
    throw new BindingError("delta verification cannot use a number format");
  if (policy.readBack && policy.extraction)
    throw new BindingError("created-item evidence needs either read-back or landing extraction");
  const extraction = policy.extraction;
  if (
    extraction?.format === "json" &&
    extraction.fields.some((field) => field.attribute !== undefined)
  )
    throw new BindingError("JSON extraction cannot use an HTML attribute");
  if (
    extraction?.idField !== undefined &&
    !extraction.fields.some(
      (field) =>
        expandIri(field.property) === expandIri(extraction.idField ?? "") ||
        field.path === extraction.idField,
    )
  )
    throw new BindingError("created-item id field needs an extraction rule");
  patternPath(policy.createdLocationPattern, origin);
  if (
    policy.redirectCount !== undefined &&
    (!Number.isSafeInteger(policy.redirectCount) || policy.redirectCount < 1)
  )
    throw new BindingError("invalid write-response redirect count");
  if (
    policy.finalStatus !== undefined &&
    (!Number.isSafeInteger(policy.finalStatus) ||
      policy.finalStatus < 200 ||
      policy.finalStatus >= 300)
  )
    throw new BindingError("invalid write-response final status");
  if (policy.readBack) {
    const declaration = policy.readBack;
    for (const pattern of [declaration.identityPattern, ...(declaration.identityAliases ?? [])])
      readBackIdentityUrl(pattern, "1", origin);
  }
  if (policy.verification?.notFound) {
    const signature = policy.verification.notFound;
    if (
      ![404, 410].includes(signature.status) ||
      typeof signature.contentType !== "string" ||
      !/^[a-f0-9]{64}$/.test(signature.structure)
    )
      throw new BindingError("invalid not-found signature");
  }
  if (policy.verification?.liveness) {
    const liveness = policy.verification.liveness;
    if (
      typeof liveness.operation !== "string" ||
      !liveness.bind ||
      typeof liveness.bind !== "object" ||
      Object.values(liveness.bind).some(
        (binding) =>
          !binding ||
          typeof binding !== "object" ||
          Object.keys(binding).join() !== "value" ||
          typeof binding.value !== "string",
      ) ||
      !Number.isSafeInteger(liveness.signature?.status) ||
      liveness.signature.status < 200 ||
      liveness.signature.status >= 300 ||
      typeof liveness.signature.contentType !== "string" ||
      !/^[a-f0-9]{64}$/.test(liveness.signature.structure)
    )
      throw new BindingError("invalid liveness read");
    // A legacy liveness read without anonymous evidence is accepted but never completes a
    // deletion (Uncertain at runtime); a present declaration must be well formed.
    const anonymous = (liveness as Partial<LivenessRead>).anonymous;
    if (anonymous !== undefined) {
      if (
        !anonymous ||
        typeof anonymous !== "object" ||
        !AUTHENTICATION_REFUSALS.includes(anonymous.refusal) ||
        !Array.isArray(anonymous.loginRoutes) ||
        anonymous.loginRoutes.length > 16 ||
        (ROUTED_REFUSALS.includes(anonymous.refusal) && !anonymous.loginRoutes.length) ||
        // The pinned route is one of the learned login routes, and only routed kinds carry
        // one. A legacy routed declaration without it is accepted but never completes.
        (anonymous.route !== undefined &&
          (!ROUTED_REFUSALS.includes(anonymous.refusal) ||
            typeof anonymous.route !== "string" ||
            !anonymous.loginRoutes.includes(anonymous.route)))
      )
        throw new BindingError("invalid liveness read");
      for (const route of anonymous.loginRoutes) {
        let url: URL;
        try {
          if (typeof route !== "string") throw new BindingError("invalid liveness read");
          url = guardUrl(route, origin);
        } catch {
          throw new BindingError("invalid liveness read");
        }
        if (loginRoute(url) !== route) throw new BindingError("invalid liveness read");
      }
      // Verified routes: each is a learned route, never the site root, whose evidence URL has
      // addresses it; a hop leads to another learned route.
      const verified = anonymous.verifiedRoutes;
      if (verified !== undefined) {
        if (!Array.isArray(verified) || verified.length > 16)
          throw new BindingError("invalid liveness read");
        for (const entry of verified) {
          try {
            if (
              !entry ||
              typeof entry !== "object" ||
              typeof entry.route !== "string" ||
              typeof entry.url !== "string" ||
              !anonymous.loginRoutes.includes(entry.route)
            )
              throw new BindingError("invalid liveness read");
            const url = guardUrl(entry.url, origin);
            // A verified redirect target is never the site root (round 21, decision 2).
            if (
              (entry.requested !== undefined && typeof entry.requested !== "string") ||
              !addressesLoginRoute(entry.route, url, entry.requested) ||
              url.pathname === "/"
            )
              throw new BindingError("invalid liveness read");
            if (entry.via !== undefined) {
              if (typeof entry.via !== "string") throw new BindingError("invalid liveness read");
              const via = guardUrl(entry.via, origin);
              const hop = anonymous.loginRoutes.find((r) => addressesLoginRoute(r, via, url.href));
              if (hop === undefined || hop === entry.route)
                throw new BindingError("invalid liveness read");
            }
          } catch {
            throw new BindingError("invalid liveness read");
          }
        }
      }
    }
  }
  if (policy.verification) {
    for (const pattern of [
      policy.verification.identityPattern,
      ...(policy.verification.identityAliases ?? []),
    ]) {
      patternPath(pattern, origin);
      if (pattern.split("{id}").length !== 2)
        throw new BindingError("verification needs an identity slot");
    }
  }
  for (const error of policy.errorLocationPatterns ?? []) patternPath(error, origin);
}

function readBackIdentityUrl(pattern: string, identity: string, origin: string): string {
  if (
    typeof pattern !== "string" ||
    pattern.split("{id}").length !== 2 ||
    /[{}]/.test(pattern.replace("{id}", ""))
  )
    throw new BindingError("read-back needs a witnessed identity pattern");
  patternPath(pattern, origin);
  const url = guardUrl(pattern.replace("{id}", encodeURIComponent(identity)), origin);
  if (url.search || url.hash) throw new BindingError("invalid read-back identity pattern");
  return url.href;
}

const IDENTITY_PROPERTIES = new Set([
  ...ID_PROPERTIES,
  `${SCHEMA}orderNumber`,
  `${SCHEMA}url`,
  "@id",
]);
/**
 * Whether a submitted value can show that a new item was created. An identity cannot: a site
 * that declines a duplicate leads to the existing item, which has the submitted identity too.
 */
export function provesCreation(
  operation: Operation,
  evidence: { input: string; property: string },
  submitted: string,
  identity: string,
): boolean {
  const input = operation.inputs.find((p) => p.name === evidence.input);
  return (
    !!input &&
    submitted !== identity &&
    !IDENTITY_PROPERTIES.has(expandIri(evidence.property)) &&
    !IDENTITY_PROPERTIES.has(expandIri(input.path.at(-1) ?? ""))
  );
}

/** A permalink alias must retain the learned resource route and its on-origin identity. */
export function matchesCreatedIdentity(
  pattern: string,
  location: string,
  candidate: string,
  origin: string,
): boolean {
  try {
    const created = guardUrl(location, origin);
    const item = guardUrl(candidate, origin);
    const identity = responseIdentity(created.href);
    if (item.search || !identity || responseIdentity(item.href)?.identifier !== identity.identifier)
      return false;
    return (
      patternPath(pattern, origin).test(item.pathname) ||
      created.pathname.slice(0, created.pathname.lastIndexOf("/")) === item.pathname
    );
  } catch {
    return false;
  }
}

export function matchesWriteResponse(
  policy: WriteResponsePolicy,
  hops: readonly string[],
  status: number,
  body: string,
  origin: string,
): boolean {
  if (
    (policy.redirectCount !== undefined && hops.length !== policy.redirectCount) ||
    (policy.finalStatus !== undefined && status !== policy.finalStatus) ||
    (!hops.length && hasCreationEvidence(policy))
  )
    return false;
  if (hops.length) {
    const location = policy.createdLocationPattern;
    const expected =
      location === "/" || location === `${origin}/` ? undefined : patternPath(location, origin);
    const errors = (policy.errorLocationPatterns ?? []).map((p) => patternPath(p, origin));
    for (const hop of hops) {
      const { pathname } = new URL(hop);
      if ((expected && !expected.test(pathname)) || errors.some((p) => p.test(pathname)))
        return false;
    }
  }
  const success = policy.success;
  if (!success) return true;
  try {
    if (success.format === "json") {
      const value = jsonPointer(JSON.parse(body), success.path);
      return (
        ["string", "number", "boolean"].includes(typeof value) && String(value) === success.value
      );
    }
    const [el] = renderedElements(success.selector, parseHtml(body));
    if (!el) return false;
    const value =
      success.attribute === undefined ? renderedText(el) : attribute(el, success.attribute);
    return value !== undefined && (success.value === undefined || value === success.value);
  } catch {
    return false;
  }
}

export async function verifiedCreatedLocation(
  policy: WriteResponsePolicy | undefined,
  hops: string[],
  finalUrl: URL,
  body: string,
  origin: string,
  operation?: Operation,
  inputs: Record<string, string> = {},
  readBack?: (identity: string) => Promise<boolean>,
): Promise<string | undefined> {
  if (!policy || !hops.length) return undefined;
  const first = guardUrl(hops[0] as string, origin);
  if (
    finalUrl.pathname !== first.pathname ||
    hops.some((hop) => guardUrl(hop, origin).pathname !== first.pathname)
  )
    return undefined;
  const ex = policy.extraction;
  const contentType =
    ex?.format === "json" || /^\s*[[{]/.test(body) ? "application/json" : "text/html";
  // Existing-item writes can complete only through runtime before/after reads.
  // Neither a learned flash nor a completion-only route is success evidence.
  if (policy.completionOnly || (operation && requiresEffectVerification(operation)))
    return undefined;
  if (responsePageError(body, contentType)) return undefined;
  const identity = responseIdentity(first.href);
  const templateParts = new URL(
    policy.createdLocationPattern.replaceAll("{", "%7B").replaceAll("}", "%7D"),
    origin,
  ).pathname.split("/");
  const identitySlot = templateParts.indexOf("%7Bid%7D");
  const slotValue =
    identitySlot >= 0
      ? decodeURIComponent(first.pathname.split("/")[identitySlot] ?? "")
      : undefined;
  const evidence = policy.inputEvidence;
  if (
    !operation ||
    !identity ||
    identity.identifier !== slotValue ||
    (!policy.readBack && (!ex || ex.itemType !== createdObjectType(operation))) ||
    !evidence
  )
    return undefined;
  const submitted = sentInputValue(operation, inputs, evidence.input, origin);
  if (!submitted || !provesCreation(operation, evidence, submitted, identity.identifier))
    return undefined;
  if (policy.readBack) return (await readBack?.(identity.identifier)) ? first.href : undefined;
  if (!ex) return undefined;
  const main = landingItemValues(ex, body);
  // Equality is allowed for untrusted prose only as this narrow success check; it
  // does not make that field trusted or available for later flow bindings.
  if (main?.get(evidence.property)?.length !== 1 || main.get(evidence.property)?.[0] !== submitted)
    return undefined;
  try {
    const out = await extract(ex, body, {
      baseUrl: finalUrl.href,
      redact: (value) => value,
      rendered: true,
    });
    const item = out.items[0];
    if (out.truncation.items || out.truncation.values || out.items.length !== 1 || !item)
      return undefined;
    const ids = item.values.get(`${SCHEMA}identifier`) ?? [];
    const urls = [...(item.values.get(`${SCHEMA}url`) ?? []), ...(item.iri ? [item.iri] : [])];
    if (
      !(ids.length || urls.length) ||
      !ids.every((id) => id === identity.identifier) ||
      !urls.every((url) =>
        matchesCreatedIdentity(policy.createdLocationPattern, first.href, url, origin),
      )
    )
      return undefined;
  } catch {
    return undefined;
  }
  return first.href;
}

/** Trusted identity claims from a detail or filtered-list read must agree. */
export function readBackIdentityMatches(
  ids: readonly string[],
  urls: readonly string[],
  identity: string,
  origin: string,
  patterns: readonly string[],
): boolean {
  if (!urls.length || !patterns.length || !ids.every((id) => id === identity)) return false;
  return urls.every((value) => {
    try {
      const url = guardUrl(value, origin);
      return (
        !url.search &&
        !url.hash &&
        patterns.some((pattern) => readBackIdentityUrl(pattern, identity, origin) === url.href)
      );
    } catch {
      return false;
    }
  });
}

/** Creation read-back equality is bounded and never upgrades untrusted fields into flow facts. */
export async function verifiedReadBackItem(
  extraction: Extraction,
  body: string,
  baseUrl: string,
  identity: string,
  property: string,
  submitted: string,
  redact: (value: string) => string,
  resource: Pick<
    NonNullable<WriteResponsePolicy["readBack"]>,
    "identityPattern" | "identityAliases"
  >,
): Promise<boolean> {
  if (responsePageError(body, extraction.format === "json" ? "application/json" : "text/html"))
    return false;
  try {
    const out = await extract(extraction, body, { baseUrl, redact, rendered: true });
    const item = out.items[0];
    if (out.truncation.items || out.truncation.values || out.items.length !== 1 || !item)
      return false;
    const ids = item.values.get(`${SCHEMA}identifier`) ?? [];
    const urls = [...(item.values.get(`${SCHEMA}url`) ?? []), ...(item.iri ? [item.iri] : [])];
    if (
      !readBackIdentityMatches(ids, urls, identity, new URL(baseUrl).origin, [
        resource.identityPattern,
        ...(resource.identityAliases ?? []),
      ]) ||
      redact(identity) !== identity
    )
      return false;
    const equality = await extract(
      {
        ...extraction,
        fields: extraction.fields
          .filter((f) => f.property === property)
          .map((f) => ({ ...f, untrusted: false })),
      },
      body,
      { baseUrl, redact, rendered: true },
    );
    const values = equality.items[0]?.values.get(property);
    return (
      !equality.truncation.items &&
      !equality.truncation.values &&
      equality.items.length === 1 &&
      values?.length === 1 &&
      values[0] === submitted &&
      redact(submitted) === submitted
    );
  } catch {
    return false;
  }
}
