// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
import { type CompiledRequest, compileOperation, requestFingerprint } from "@jeswr/site-executor";
import { type Operation, SCHEMA } from "@jeswr/site-model";
import {
  type EndpointCandidate,
  type FormInfo,
  matchRequest,
  type RecordedRequest,
  type SessionTokens,
} from "@jeswr/site-profiler";
import { buildWireOperation, wireCandidates } from "./wire.js";

export interface WireWrite {
  candidate: EndpointCandidate;
  /** What is sent, without its verified session and CSRF tokens. */
  fingerprint: string;
  /** What an operation learned from it would send: without a cache-buster, for example. */
  learned: string;
}

/** Read the request as the executor compiles one, before it adds tokens. Nothing else is left out. */
function wireFingerprint(
  request: RecordedRequest,
  candidate: EndpointCandidate,
  known: readonly Operation[],
): string {
  const url = new URL(request.url);
  const targets = [...candidate.csrf, ...known.flatMap((op) => op.csrf ?? [])].map((r) => r.target);
  const template = new URL(candidate.urlTemplate.replace(/\{[?&][^}]*\}/g, "")).pathname;
  const slots = decodeURIComponent(template).split("/");
  for (const target of targets)
    if (target.kind === "query") {
      const at = slots.indexOf(`{${target.name}}`);
      if (at < 0) url.searchParams.delete(decodeURIComponent(target.name));
      else {
        // As the executor names a slot whose token is still to come.
        const path = url.pathname.split("/");
        path[at] = `sab-pending-token-${target.name}`;
        url.pathname = path.join("/");
      }
    }
  const tokens = new Set(
    targets.flatMap((t) => (t.kind === "form" ? [t.name, decodeURIComponent(t.name)] : [])),
  );
  const contentType = request.requestHeaders["content-type"] ?? "";
  let body: CompiledRequest["body"];
  if (request.method !== "GET" && request.postData) {
    if (/application\/json/i.test(contentType)) {
      const value = JSON.parse(request.postData) as Record<string, unknown>;
      body = {
        kind: "json",
        value: Object.fromEntries(Object.entries(value).filter(([name]) => !tokens.has(name))),
      };
    } else
      body = {
        kind: "form",
        fields: [...new URLSearchParams(request.postData)].filter(([name]) => !tokens.has(name)),
      };
  }
  return requestFingerprint({
    operation: "urn:sab:fallback",
    method: request.method as CompiledRequest["method"],
    url,
    headers: {},
    csrf: [],
    modelHeaders: [],
    ...(body ? { body } : {}),
  });
}

/** Compile without sending, for the same comparison that the executor makes before its writes. */
export function browserWrite(
  request: RecordedRequest,
  origin: string,
  forms: FormInfo[],
  tokens: SessionTokens,
  known: readonly Operation[] = [],
): WireWrite {
  const candidate = wireCandidates([request], origin, forms, tokens)[0];
  if (!candidate) throw new Error("Unsupported browser write.");
  const operation = buildWireOperation(
    candidate,
    {
      actionType: `${SCHEMA}UpdateAction`,
      label: "Browser write",
      effect: "irreversible-write",
      confidence: 0.3,
    },
    {
      modelId: "urn:sab:fallback",
      learnedAt: "2026-11-13T00:00:00.000Z",
      derivedFrom: [],
      method: "fallback",
      usedIds: new Set(),
      sessionCookies: [],
    },
  );
  const values = matchRequest(candidate, request);
  if (!values) throw new Error("Unsupported browser write.");
  return {
    candidate,
    fingerprint: wireFingerprint(request, candidate, known),
    learned: requestFingerprint(compileOperation(operation, values, origin)),
  };
}
