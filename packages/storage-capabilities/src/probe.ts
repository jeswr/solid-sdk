// AUTHORED-BY GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
import { discardBody, httpUrl, request } from "./http.js";
import { parseLinkHeaders } from "./link.js";
import { parseProbeHeaders } from "./probe-headers.js";
import type { ProbeResult, ResolveOptions } from "./types.js";
import { ACP } from "./vocab.js";

type Transport = Pick<ResolveOptions, "fetch" | "signal">;

/** Parse one response's capability headers and release its body. */
async function observe(url: string, response: Response, now: () => number) {
  const result = observeHeaders(url, response.headers, now);
  await discardBody(response);
  return result;
}

function observeHeaders(url: string, received: Headers, now: () => number) {
  const headers: [string, string][] = [];
  received.forEach((value, name) => {
    headers.push([name, value]);
  });
  return parseProbeHeaders(url, headers, now());
}

const hasAccessLink = (result: ProbeResult) =>
  result.aclLink !== undefined || result.acpLink !== undefined;

/**
 * Classify a `rel="acl"` target by its own HEAD response (sst-2c9b). CSS 7 links an ACP ACR with
 * `rel="acl"`, as WAC servers link an ACL; the ACR answers (even 401) with
 * `Link: <acp:AccessControlResource>; rel="type"`. Fails closed: a target on another origin is
 * never requested, and a redirect, transport failure or unexpected status leaves it unverified.
 */
async function classifyAclTarget(
  probed: string,
  target: string,
  transport: Transport,
): Promise<NonNullable<ProbeResult["aclLinkType"]>> {
  let url: URL;
  try {
    url = httpUrl(target);
  } catch {
    return "unverified";
  }
  if (url.origin !== new URL(probed).origin) return "unverified";
  let response: Response;
  try {
    response = await request(url.href, transport, { method: "HEAD" });
  } catch (error) {
    if (transport.signal?.aborted) throw error;
    return "unverified";
  }
  await discardBody(response);
  const typed = parseLinkHeaders(response.headers.get("link"), url.href).some(
    (link) =>
      link.context === url.href &&
      link.rel.includes("type") &&
      link.target === ACP.AccessControlResource,
  );
  if (typed) return "acr";
  const { status } = response;
  return (status >= 200 && status < 300) || status === 401 || status === 403 ? "acl" : "unverified";
}

/**
 * Probe a Solid root with OPTIONS, falling back to HEAD if OPTIONS is unsupported or its
 * transport fails. When a successful OPTIONS carries no access-control link (CSS 7.2 sends Link
 * headers on HEAD/GET only), a HEAD's unambiguous `rel="acl"` / `acp:accessControl` links (and
 * their Link evidence) are added to the OPTIONS observation; nothing else from HEAD replaces it.
 * Reads permission headers even on a denied HEAD response. A single `rel="acl"` link without an
 * ACP `acp:accessControl` link is classified by requesting its target (see `aclLinkType`). A
 * `rel="acl"` link that only that supplementary HEAD supplied (OPTIONS had no WAC-Allow either)
 * and whose target is `unverified` is dropped again: the OPTIONS observation alone decides.
 * LWS descriptions are authoritative; callers must only invoke this for Solid.
 *
 * `head` is the caller's own, just received HEAD response for `root`. It stands in for the
 * supplementary HEAD, and its `rel="acl"` target is requested beside OPTIONS; the result is the
 * one the same answers give one after another.
 */
export async function probe(
  root: string,
  fetch: typeof globalThis.fetch,
  options: Pick<ResolveOptions, "signal" | "now"> & { head?: Headers | undefined } = {},
): Promise<ProbeResult> {
  const url = httpUrl(root).href;
  const transport = { fetch, signal: options.signal };
  const now = options.now ?? Date.now;
  const asking = request(url, transport, { method: "OPTIONS" });
  const seen = options.head && observeHeaders(url, options.head, now);
  const rootHead = async () =>
    seen ?? observe(url, await request(url, transport, { method: "HEAD" }), now);
  let ahead: { target: string; type: ReturnType<typeof classifyAclTarget> } | undefined;
  if (seen?.aclLink !== undefined && seen.acpLink === undefined && !seen.aclLinkType) {
    ahead = { target: seen.aclLink, type: classifyAclTarget(url, seen.aclLink, transport) };
    // Only an abort rejects it; the walk below reports that.
    ahead.type.catch(() => {});
  }
  let response: Response | undefined;
  try {
    response = await asking;
  } catch (error) {
    if (options.signal?.aborted) throw error;
  }
  let result: ProbeResult;
  // The OPTIONS observation, kept while a link that only HEAD supplied is still unclassified.
  let fallback: ProbeResult | undefined;
  if (response?.ok) {
    result = await observe(url, response, now);
    if (!hasAccessLink(result)) {
      try {
        const head = await rootHead();
        // HEAD may only add certainty: the OPTIONS observation stands, and only HEAD's
        // access-control links (with their Link evidence) join it. Several distinct rel="acl"
        // targets without an acp:accessControl link add nothing.
        if (
          head.acpLink !== undefined ||
          (head.aclLink !== undefined && head.aclLinkType !== "ambiguous")
        ) {
          if (result.wacAllow === undefined) fallback = result;
          result = {
            ...result,
            ...(head.aclLink !== undefined && { aclLink: head.aclLink }),
            ...(head.aclLinkType !== undefined && { aclLinkType: head.aclLinkType }),
            ...(head.acpLink !== undefined && { acpLink: head.acpLink }),
            evidence: [
              ...result.evidence,
              ...head.evidence.filter((entry) => entry.header.toLowerCase() === "link"),
            ],
          };
        }
      } catch (error) {
        // The OPTIONS observation stands; only an abort ends the probe.
        if (options.signal?.aborted) throw error;
      }
    }
  } else {
    if (response) await discardBody(response);
    result = await rootHead();
  }
  if (result.aclLink !== undefined && result.acpLink === undefined && !result.aclLinkType) {
    result = {
      ...result,
      aclLinkType: await (ahead?.target === result.aclLink
        ? ahead.type
        : classifyAclTarget(url, result.aclLink, transport)),
    };
    // A link only HEAD supplied, after an OPTIONS with no access link and no WAC-Allow, adds
    // certainty only when its target was checked: unverified, the OPTIONS observation decides
    // (dec16 delta N2), so a CSS 7.2 ACP pod whose ACR check failed is not read as WAC.
    if (fallback !== undefined && result.aclLinkType === "unverified") return fallback;
  }
  return result;
}
