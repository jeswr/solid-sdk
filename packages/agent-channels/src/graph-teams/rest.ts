// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5 (sst-688 watermark cursor)
import { DEFAULT_LIMITS, parseBoundedJson } from "@jeswr/agent-model";
import { accountId, assertGrant } from "../direct/shared.js";
import { ChannelParseError, ResponseSizeRefusedError } from "../errors.js";
import { record } from "../graph-mail/rest.js";
import { createOriginScopedFetch, type OriginFetchOptions } from "../origins.js";
import { TEAMS_CARD } from "../profiles.js";
import type { AccountRef, TokenProvider } from "../types.js";

const GRAPH = "https://graph.microsoft.com";
export const BASE = `${GRAPH}/v1.0`;
export const graphTeamsOrigins = () => new Set([GRAPH]);
export const JSON_LIMITS = { ...DEFAULT_LIMITS, maxStringLength: TEAMS_CARD.maxBytes };
export const PAGE_LIMITS = { ...JSON_LIMITS, maxEnvelopeBytes: 1024 * 1024 };
export const CURSOR_LIMITS = { ...PAGE_LIMITS, maxStringLength: PAGE_LIMITS.maxEnvelopeBytes };
/**
 * Message pages: channel pages expand reply chains (up to 1,000 replies per root), so the node
 * and array bounds follow the 1 MiB byte bound rather than the envelope defaults.
 */
export const MESSAGE_PAGE_LIMITS = {
  ...CURSOR_LIMITS,
  maxJsonNodes: 131_072,
  maxArrayLength: 1024,
};
export interface GraphTeamsTiming {
  readonly sleep?: (milliseconds: number) => Promise<void>;
  readonly now?: () => number;
}
/** Graph IDs are opaque single path components, including Teams' ':' and '@'. */
export function id(value: unknown): string {
  if (
    typeof value !== "string" ||
    !/^[A-Za-z0-9_:@.+/=-]{1,2048}$/.test(value) ||
    value === "." ||
    value === ".."
  )
    throw new ChannelParseError("invalid Teams id");
  return value;
}
const WATERMARK = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
/** A saved watermark: a millisecond UTC ISO instant in canonical `toISOString()` form. */
export function watermark(value: unknown): string {
  if (
    typeof value !== "string" ||
    !WATERMARK.test(value) ||
    !Number.isFinite(Date.parse(value)) ||
    new Date(Date.parse(value)).toISOString() !== value
  )
    throw new ChannelParseError("invalid Teams watermark");
  return value;
}
/** Provider `lastModifiedDateTime` in milliseconds, or undefined when absent or not ISO UTC. */
export function modified(value: unknown): number | undefined {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,7})?Z$/.test(value)
  )
    return undefined;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : undefined;
}
/** Chat messages, as requested (`/me/chats/…`) or as Graph's documented continuations (`/chats/…`). */
const CHAT_MESSAGES = /^\/v1\.0\/(?:me\/)?chats\/([^/]+)\/messages$/;
const CHANNEL_MESSAGES = /^\/v1\.0\/teams\/[^/]+\/channels\/[^/]+\/messages$/;
/** One chat's message collection has two documented paths; compare them as one. */
export function canonicalPath(pathname: string): string {
  const chat = CHAT_MESSAGES.exec(pathname);
  return chat ? `/v1.0/me/chats/${chat[1]}/messages` : pathname;
}
/**
 * `$orderby`/`$filter` exist only on chat messages and `$expand` only on channel messages,
 * each only in these exact forms.
 */
function messageQuery(key: string, value: string, pathname: string): boolean {
  if (key === "$expand") return value === "replies" && CHANNEL_MESSAGES.test(pathname);
  if (!CHAT_MESSAGES.test(pathname)) return false;
  if (key === "$orderby") return value === "lastModifiedDateTime desc";
  const match = /^lastModifiedDateTime gt (.+)$/.exec(value);
  if (!match) return false;
  watermark(match[1]);
  return true;
}
/** Restrict both cursors and provider links to known Graph collection operations. */
export function collection(value: unknown): URL {
  try {
    if (typeof value !== "string" || value.length > 8192) throw new Error();
    const url = new URL(value);
    if (
      url.origin !== GRAPH ||
      url.username ||
      url.password ||
      url.hash ||
      url.href !== value ||
      !/^\/v1\.0\/(?:me\/(?:chats|joinedTeams)|(?:me\/)?chats\/[^/]+\/messages|teams\/[^/]+\/channels(?:\/[^/]+\/messages)?)$/.test(
        url.pathname,
      )
    )
      throw new Error();
    // Graph can emit raw ':'/'@' or percent-encoded Teams IDs. Compare collections
    // by their validated, encoded components so equivalent links keep the same pin.
    const parts = url.pathname.split("/");
    for (let index = 2; index < parts.length; index++)
      parts[index] = encodeURIComponent(id(decodeURIComponent(parts[index] as string)));
    url.pathname = parts.join("/");
    for (const key of url.searchParams.keys()) {
      const value = url.searchParams.get(key);
      if (
        !["$top", "$skip", "$skiptoken", "$orderby", "$filter", "$expand"].includes(key) ||
        url.searchParams.getAll(key).length !== 1 ||
        !value ||
        (["$orderby", "$filter", "$expand"].includes(key) &&
          !messageQuery(key, value, url.pathname))
      )
        throw new Error();
    }
    return url;
  } catch {
    throw new ChannelParseError("invalid Teams collection link");
  }
}
export function nextLink(value: unknown, current: URL): string {
  const url = collection(value);
  if (
    // Graph documents chat continuations on `/chats/{id}/messages`; the chat ID stays pinned.
    canonicalPath(url.pathname) !== canonicalPath(current.pathname) ||
    url.href === current.href ||
    // A continuation may drop the query into its opaque token, but never change it.
    ["$orderby", "$filter", "$expand"].some(
      (key) =>
        url.searchParams.has(key) && url.searchParams.get(key) !== current.searchParams.get(key),
    )
  )
    throw new ChannelParseError("invalid Teams continuation");
  return url.href;
}
/** Shared byte/depth/node limits for hostile provider JSON, cards and saved cursors. */
export function json(raw: string | Uint8Array, limits = JSON_LIMITS): Record<string, unknown> {
  try {
    if (Buffer.byteLength(raw) > limits.maxEnvelopeBytes) throw new Error();
    const text =
      typeof raw === "string" ? raw : new TextDecoder("utf-8", { fatal: true }).decode(raw);
    return record(parseBoundedJson(text, limits));
  } catch {
    throw new ChannelParseError("invalid Teams JSON");
  }
}
export async function responseJson(
  response: Response,
  limits = PAGE_LIMITS,
): Promise<Record<string, unknown>> {
  try {
    return json(await response.text(), limits);
  } catch {
    throw new ChannelParseError("invalid Teams JSON response");
  }
}
/** Bounded retries apply only to reads: POST has no provider idempotency guarantee. */
export function graphTeamsRest(transport?: OriginFetchOptions, timing: GraphTeamsTiming = {}) {
  const scoped = createOriginScopedFetch(graphTeamsOrigins(), transport);
  const sleep =
    timing.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const now = timing.now ?? Date.now;
  return async <Access extends "read" | "send">(
    target: string,
    account: AccountRef,
    tokens: Pick<TokenProvider, Access>,
    access: Access,
    body?: string,
    beforeRequest?: () => Promise<void>,
    beforeDispatch?: () => void,
  ): Promise<Response> => {
    const url = body === undefined ? collection(target).href : target;
    if (
      body !== undefined &&
      !/^https:\/\/graph\.microsoft\.com\/v1\.0\/chats\/[^/]+\/messages$/.test(url)
    )
      throw new ChannelParseError("invalid Teams send target");
    const ref = Object.freeze({ id: accountId(account) });
    const started = now();
    let waited = 0;
    for (let attempt = 0; ; attempt++) {
      const grant = await tokens[access](ref);
      assertGrant(grant, access);
      await beforeRequest?.();
      let response: Response;
      try {
        response = await scoped(url, {
          beforeDispatch,
          method: body === undefined ? "GET" : "POST",
          redirect: "manual",
          headers: {
            authorization: `Bearer ${grant.accessToken}`,
            ...(body === undefined ? {} : { "content-type": "application/json" }),
          },
          ...(body === undefined ? {} : { body }),
        });
      } catch (error) {
        // Guard errors can include the URL, whose opaque paging token is untrusted.
        // Send paths retain their request-local authority refusal identity.
        // A size refusal names no URL; the reader retries that page with fewer rows.
        if (access === "read") {
          if (error instanceof ResponseSizeRefusedError && error.responseOk) throw error;
          throw new Error("Graph Teams read transport failed");
        }
        throw error;
      }
      if (access !== "read" || ![429, 503].includes(response.status) || attempt >= 3)
        return response;
      const retry = response.headers.get("retry-after");
      const delay =
        retry === null
          ? NaN
          : /^\d+$/.test(retry)
            ? Number(retry) * 1000
            : Date.parse(retry) - now();
      if (
        !Number.isFinite(delay) ||
        delay < 0 ||
        waited + delay > 30_000 ||
        now() - started + delay > 30_000
      )
        return response;
      waited += delay;
      await Promise.allSettled([response.body?.cancel()]);
      await sleep(delay);
    }
  };
}
