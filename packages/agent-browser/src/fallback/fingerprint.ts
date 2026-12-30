// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
import {
  type CompiledRequest,
  compileOperation,
  INNER_PLACEHOLDER,
  requestFingerprint,
} from "@jeswr/site-executor";
import { type CsrfRule, type Operation, SCHEMA } from "@jeswr/site-model";
import {
  type EndpointCandidate,
  type FormInfo,
  matchRequest,
  type RecordedRequest,
  type SessionTokens,
} from "@jeswr/site-profiler";
import { decoded, escaped } from "./known.js";
import { buildWireOperation, wireCandidates } from "./wire.js";

export interface WireWrite {
  candidate: EndpointCandidate;
  /** What is sent, without its verified session and CSRF tokens. */
  fingerprint: string;
  /**
   * How operations would send the same: one learned from it, without a cache-buster for example,
   * and each known one that it can be, which has its own names for the places of tokens.
   */
  others: string[];
}

/** Read the request as the executor compiles one, before it adds tokens. Nothing else is left out. */
function wireFingerprint(
  request: RecordedRequest,
  { urlTemplate, targets }: { urlTemplate: string; targets: readonly CsrfRule["target"][] },
): string {
  // The executor fills a slot in the name of a field with a number.
  const named = (names: readonly string[]) => {
    const patterns = names.map((name) => {
      const parts = name.replace(INNER_PLACEHOLDER, "\0").split("\0").map(escaped);
      return new RegExp(`^${parts.join("\\d+")}$`);
    });
    return (name: string) => patterns.some((pattern) => pattern.test(name));
  };
  const url = new URL(request.url);
  const template = new URL(urlTemplate.replace(/\{[?&#][^}]*\}/g, ""), url.origin).pathname;
  const slots = decoded(template).split("/");
  for (const target of targets)
    if (target.kind === "query") {
      const at = slots.indexOf(`{${target.name}}`);
      if (at < 0) url.searchParams.delete(decoded(target.name));
      else {
        // As the executor names a slot whose token is still to come.
        const path = url.pathname.split("/");
        path[at] = `sab-pending-token-${target.name}`;
        url.pathname = path.join("/");
      }
    }
  const isToken = named(
    targets.flatMap((t) => (t.kind === "form" ? [t.name, decoded(t.name)] : [])),
  );
  const contentType = request.requestHeaders["content-type"] ?? "";
  let body: CompiledRequest["body"];
  if (request.method !== "GET" && request.postData) {
    if (/application\/json/i.test(contentType)) {
      const value = JSON.parse(request.postData) as Record<string, unknown>;
      body = {
        kind: "json",
        value: Object.fromEntries(Object.entries(value).filter(([name]) => !isToken(name))),
      };
    } else
      body = {
        kind: "form",
        fields: [...new URLSearchParams(request.postData)].filter(([name]) => !isToken(name)),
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
    fingerprint: wireFingerprint(request, {
      urlTemplate: candidate.urlTemplate,
      targets: candidate.csrf.map((rule) => rule.target),
    }),
    others: [
      requestFingerprint(compileOperation(operation, values, origin)),
      ...known.map((op) =>
        wireFingerprint(request, {
          urlTemplate: op.request.urlTemplate,
          targets: (op.csrf ?? []).map((rule) => rule.target),
        }),
      ),
    ],
  };
}
