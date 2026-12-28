// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5 (sst-688 watermark cursor)
import { digestBytes } from "@jeswr/agent-model";
import type { ChannelBinding, InboundRefusal } from "./binding.js";
import type { InboundRawMessage } from "./channel.js";
import { accountId } from "./direct/shared.js";
import { ChannelParseError, ResponseSizeRefusedError } from "./errors.js";
import { record } from "./graph-mail/rest.js";
import { envelopes } from "./graph-teams/card.js";
import {
  BASE,
  CURSOR_LIMITS,
  collection,
  type GraphTeamsTiming,
  graphTeamsOrigins,
  graphTeamsRest,
  id,
  json,
  MESSAGE_PAGE_LIMITS,
  modified,
  nextLink,
  PAGE_LIMITS,
  responseJson,
  watermark,
} from "./graph-teams/rest.js";
import { htmlToText } from "./html.js";
import type { OriginFetchOptions } from "./origins.js";
import { TEAMS_CARD } from "./profiles.js";
import type { TokenProvider } from "./types.js";

export const ORIGINS: ReadonlySet<string> = graphTeamsOrigins();
export interface GraphTeamsReaderOptions extends GraphTeamsTiming {
  readonly tokens: TokenProvider;
  readonly transport?: OriginFetchOptions;
}
/** Rows requested per chat message page: Graph's maximum. */
const MESSAGE_TOP = 50;
/**
 * Root posts requested per channel page: Graph's default. Channel pages expand each root's
 * reply chain, so they are larger per row; an over-size page is retried with fewer rows.
 */
const CHANNEL_TOP = 20;
/** Message pages read for one conversation in one scan before the rest is refused as a gap. */
export const CONVERSATION_PAGES = 64;
/** Conversations with a saved watermark; the least recently modified is evicted beyond this. */
export const WATERMARK_LIMIT = 512;
const MESSAGE_ROWS = 256;
interface Progress {
  pages: number;
  /** Rows read of a baseline whose one page was made smaller. */
  rows?: number;
  mark?: string;
}
interface State {
  account: string;
  jobs: string[];
  pending: (InboundRawMessage | InboundRefusal)[];
  /** Listing pages (chats, teams, channels) read in this scan. */
  pages: number;
  /** Committed per-conversation `lastModifiedDateTime` watermarks. */
  seen: Map<string, string>;
  /** Conversations traversed in this scan whose watermark is not yet committed. */
  scan: Map<string, Progress>;
}
const initial = (account: string, seen = new Map<string, string>()): State => ({
  account,
  jobs: [`${BASE}/me/chats`, `${BASE}/me/joinedTeams`],
  pending: [],
  pages: 0,
  seen,
  scan: new Map(),
});
function pendingMessage(id: string, raw: string): State["pending"][number] {
  if (Buffer.byteLength(raw) > TEAMS_CARD.maxBytes)
    return { id, digest: digestBytes(raw), reason: "bounds-exceeded" };
  return { id, raw };
}
function serialize(state: State): string {
  return JSON.stringify({
    account: state.account,
    jobs: state.jobs,
    pending: state.pending,
    pages: state.pages,
    seen: Object.fromEntries(state.seen),
    scan: Object.fromEntries(state.scan),
  });
}
function entries(value: unknown): [string, unknown][] {
  const map = Object.entries(record(value));
  if (map.length > WATERMARK_LIMIT) throw new ChannelParseError("invalid Teams account cursor");
  for (const [key] of map) conversationKey(key);
  return map;
}
function saved(cursor: string, account: string): State {
  const value = json(cursor, CURSOR_LIMITS);
  const keys = Object.keys(value).sort().join();
  // Cursors saved before watermarks existed resume with no watermark (a one-page baseline).
  const legacy = keys === "account,jobs,pages,pending";
  if (
    (!legacy && keys !== "account,jobs,pages,pending,scan,seen") ||
    value.account !== account ||
    !Array.isArray(value.jobs) ||
    value.jobs.length > 512 ||
    !Array.isArray(value.pending) ||
    value.pending.length > 512 ||
    !Number.isSafeInteger(value.pages) ||
    (value.pages as number) < 0 ||
    (value.pages as number) > 512
  )
    throw new ChannelParseError("invalid Teams account cursor");
  value.jobs.forEach(collection);
  const pending = value.pending.map((item) => {
    const row = record(item);
    if (typeof row.id === "string") {
      if (typeof row.raw === "string") {
        // The bounds of the page it came from: `parse` refuses a stricter excess, one row at a time.
        json(row.raw, MESSAGE_PAGE_LIMITS);
        return pendingMessage(row.id, row.raw);
      }
      if (
        row.reason === "bounds-exceeded" &&
        typeof row.digest === "string" &&
        /^sha-256:[a-f0-9]{64}$/.test(row.digest)
      )
        return { id: row.id, digest: row.digest, reason: row.reason } as InboundRefusal;
    }
    throw new ChannelParseError("invalid Teams pending item");
  });
  const seen = new Map<string, string>();
  const scan = new Map<string, Progress>();
  if (!legacy) {
    for (const [key, mark] of entries(value.seen)) seen.set(key, watermark(mark));
    for (const [key, item] of entries(value.scan)) {
      const progress = record(item);
      const { mark, pages: _, rows, ...unknown } = progress;
      if (
        Object.keys(unknown).length > 0 ||
        (rows !== undefined &&
          !(
            Number.isSafeInteger(rows) &&
            (rows as number) >= 0 &&
            (rows as number) < MESSAGE_TOP
          )) ||
        !Number.isSafeInteger(progress.pages) ||
        (progress.pages as number) < 1 ||
        (progress.pages as number) > CONVERSATION_PAGES
      )
        throw new ChannelParseError("invalid Teams account cursor");
      scan.set(key, {
        pages: progress.pages as number,
        ...(rows !== undefined ? { rows: rows as number } : {}),
        ...(mark !== undefined ? { mark: watermark(mark) } : {}),
      });
    }
  }
  return {
    account,
    jobs: value.jobs as string[],
    pending,
    pages: value.pages as number,
    seen,
    scan,
  };
}
/** A saved conversation key must be exactly what `conversation()` derives. */
function conversationKey(key: string): string {
  try {
    const part = (value: string) => {
      if (encodeURIComponent(id(decodeURIComponent(value))) !== value) throw new Error();
    };
    const chat = /^teams:chat:([^:]+)$/.exec(key);
    const channel = /^teams:channel:([^:]+):([^:]+)$/.exec(key);
    if (chat) part(chat[1] as string);
    else if (channel) {
      part(channel[1] as string);
      part(channel[2] as string);
    } else throw new Error();
    return key;
  } catch {
    throw new ChannelParseError("invalid Teams account cursor");
  }
}
/** The conversation a queued messages job reads, or undefined for a listing job. */
function jobConversation(job: string): string | undefined {
  const { pathname } = collection(job);
  return pathname.endsWith("/messages") ? conversation(pathname.slice("/v1.0".length)) : undefined;
}
const isChat = (pathname: string) => /^\/v1\.0\/(?:me\/)?chats(?:\/|$)/.test(pathname);
/**
 * Newest-first message job. Chats are ordered by each message's `lastModifiedDateTime` and
 * also filter server-side above the saved watermark. Channel roots are ordered by the last
 * modification of their whole reply chain, so channel jobs expand the replies that make up
 * that sort key.
 */
function messagesJob(pathname: string, mark: string | undefined): string {
  const query = isChat(pathname)
    ? `$top=${MESSAGE_TOP}&$orderby=lastModifiedDateTime%20desc${mark ? `&$filter=lastModifiedDateTime%20gt%20${mark}` : ""}`
    : `$top=${CHANNEL_TOP}&$expand=replies`;
  return collection(`https://graph.microsoft.com${pathname}?${query}`).href;
}
/** The same page with `$top` set (or replaced), or with `$expand` removed. */
function withQuery(url: URL, top: number | undefined): string {
  const href =
    top === undefined
      ? url.href.replace(/([?&])\$expand=replies(&|$)/, (_, lead, tail) => (tail ? lead : ""))
      : /[?&]\$top=[^&]*/.test(url.href)
        ? url.href.replace(/([?&])\$top=[^&]*/, `$1$top=${top}`)
        : `${url.href}${url.search ? "&" : "?"}$top=${top}`;
  return collection(href).href;
}
/**
 * The key a message page is sorted by, when it is fully visible: a chat row's own
 * `lastModifiedDateTime`, or the newest `lastModifiedDateTime` of a channel root and every
 * expanded reply. A chain whose replies are absent, truncated or untimed gives no key.
 */
function sortKey(row: Record<string, unknown>, chat: boolean): number | undefined {
  let key = modified(row.lastModifiedDateTime);
  if (chat || key === undefined) return key;
  if (!Array.isArray(row.replies) || row["replies@odata.nextLink"] !== undefined) return undefined;
  for (const reply of row.replies) {
    const at = modified(record(reply).lastModifiedDateTime);
    if (at === undefined) return undefined;
    if (at > key) key = at;
  }
  return key;
}
/** A delivered row never carries its expanded reply chain (replies are not delivered). */
function rootOnly(row: Record<string, unknown>): Record<string, unknown> {
  const copy: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row))
    if (key !== "replies" && !key.startsWith("replies@")) copy[key] = value;
  return copy;
}
/**
 * Commit a conversation's watermark only once no job and no pending item remain for it,
 * so a crash before the caller saves the cursor replays rather than skips.
 */
function commit(state: State): void {
  for (const [key, progress] of state.scan) {
    if (state.jobs.some((job) => jobConversation(job) === key)) continue;
    if (state.pending.some((item) => item.id.startsWith(`${key}:`))) continue;
    state.scan.delete(key);
    const current = state.seen.get(key);
    if (progress.mark && (!current || Date.parse(progress.mark) > Date.parse(current)))
      state.seen.set(key, progress.mark);
  }
  while (state.seen.size > WATERMARK_LIMIT) {
    let oldest: [string, string] | undefined;
    for (const entry of state.seen)
      if (!oldest || Date.parse(entry[1]) < Date.parse(oldest[1])) oldest = entry;
    state.seen.delete((oldest as [string, string])[0]);
  }
}
/** Refuse a conversation's unread remainder as one explicit `bounds-exceeded` gap. */
function gap(key: string, mark: string | undefined, next: string): InboundRefusal {
  const value = JSON.stringify({ conversation: key, watermark: mark ?? null, next });
  return {
    id: `${key}:gap:${mark ?? "baseline"}`,
    digest: digestBytes(value),
    reason: "bounds-exceeded",
  };
}
function conversation(path: string): string {
  const url = collection(`${BASE}${path}`);
  const chat = /^\/v1\.0\/(?:me\/)?chats\/([^/]+)\/messages$/.exec(url.pathname);
  const channel = /^\/v1\.0\/teams\/([^/]+)\/channels\/([^/]+)\/messages$/.exec(url.pathname);
  if (chat) return `teams:chat:${chat[1]}`;
  if (channel) return `teams:channel:${channel[1]}:${channel[2]}`;
  throw new ChannelParseError("invalid Teams conversation");
}
function plainText(value: string): string {
  return value.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, (c) => (c === "\n" || c === "\t" ? c : ""));
}
function parse(item: InboundRawMessage) {
  try {
    const wrapper = json(item.raw);
    if (typeof wrapper.path !== "string") throw new Error();
    const key = conversation(wrapper.path);
    const row = record(wrapper.message);
    const messageId = `${key}:${encodeURIComponent(id(row.id))}`;
    if (item.id !== messageId || row.messageType !== "message" || row.deletedDateTime != null)
      throw new Error();
    const body = record(row.body);
    const contentType = typeof body.contentType === "string" ? body.contentType.toLowerCase() : "";
    if (!["html", "text"].includes(contentType) || typeof body.content !== "string")
      throw new Error();
    const textBody = contentType === "html" ? htmlToText(body.content) : plainText(body.content);
    const user = record(record(row.from).user);
    const handle = id(user.id);
    if (
      typeof row.createdDateTime !== "string" ||
      !Number.isFinite(Date.parse(row.createdDateTime))
    )
      throw new Error();
    const reply = row.replyToId == null ? undefined : id(row.replyToId);
    const blocks = envelopes(row.attachments);
    return {
      channel: "teams",
      sender: {
        handle,
        ...(typeof user.displayName === "string"
          ? { displayName: plainText(user.displayName) }
          : {}),
      },
      textBody,
      date: new Date(row.createdDateTime).toISOString(),
      messageId,
      threadId: reply
        ? `${key}:${encodeURIComponent(reply)}`
        : key.startsWith("teams:channel:")
          ? messageId
          : key,
      signals: Object.freeze({ "teams-conversation": key }),
      rawSha256: digestBytes(item.raw).slice("sha-256:".length),
      rawByteLength: Buffer.byteLength(item.raw),
      rawMediaType: "application/json",
      warnings: ["identity-unverified", ...(blocks.length ? ["signature-unverified"] : [])],
      ...(blocks.length ? { jsonLdBlocks: blocks } : {}),
    };
  } catch (error) {
    throw new ChannelParseError(
      "invalid Teams inbound message",
      error instanceof ChannelParseError ? error.reason : undefined,
    );
  }
}
/** Read-only, bounded Graph traversal. Completed polls repeat stable IDs for deduplication. */
export function createGraphTeamsReader(options: GraphTeamsReaderOptions): ChannelBinding {
  const tokens = options.tokens;
  const rest = graphTeamsRest(options.transport, options);
  const now = options.now ?? Date.now;
  let channelsUnavailable = false;
  return {
    id: "graph-teams",
    carriage: TEAMS_CARD,
    origins: graphTeamsOrigins(),
    describe(state) {
      return {
        type: "channel-capability",
        id: "urn:agent:binding:graph-teams",
        channel: "teams",
        binding: "graph-teams",
        carriage: TEAMS_CARD.id,
        description: `Chats: read/send. Channels: ${channelsUnavailable ? "unavailable (HTTP 403; tenant consent required)" : "read; tenant consent may be required"}. Channel sending is unsupported.`,
        structuredPayload: true,
        endToEndEncrypted: false,
        deliveryReceipts: false,
        historyWindow: "PT0S",
        maxMessageBytes: TEAMS_CARD.maxBytes,
        sendSupported: true,
        costPerMessage: 0,
        rateLimit: { perRecipient: 0, perDay: 0 },
        credentialState: state,
      };
    },
    ingest: {
      async list(account, cursor, { maxItems, maxBytes }) {
        const ref = Object.freeze({ id: accountId(account) });
        if (
          !Number.isSafeInteger(maxItems) ||
          maxItems <= 0 ||
          !Number.isSafeInteger(maxBytes) ||
          maxBytes <= 0
        )
          throw new RangeError("list bounds must be positive safe integers");
        let state = cursor === undefined ? initial(ref.id) : saved(cursor, ref.id);
        // A new scan keeps the committed watermarks; nothing else carries over.
        if (!state.jobs.length && !state.pending.length) state = initial(ref.id, state.seen);
        const items: InboundRawMessage[] = [];
        const refusals: InboundRefusal[] = [];
        let bytes = 0;
        let requests = 0;
        while (items.length + refusals.length < maxItems) {
          const pending = state.pending[0];
          if (pending) {
            if ("digest" in pending) {
              refusals.push(pending);
              state.pending.shift();
              continue;
            }
            const size = Buffer.byteLength(pending.raw);
            if (bytes + size > maxBytes) {
              if (!items.length && !refusals.length)
                throw new RangeError("next item exceeds byte bound");
              break;
            }
            items.push(pending);
            bytes += size;
            state.pending.shift();
            continue;
          }
          // Yield, with the remaining jobs in the cursor, after a bounded number of requests.
          if (!state.jobs.length || requests >= 32) break;
          const url = collection(state.jobs[0]);
          const messages = url.pathname.endsWith("/messages");
          // Message paging is bounded per conversation; only listing pages count to the scan
          // bound, which a listing cycle reaches without progress, so it refuses.
          if (!messages && state.pages >= 512)
            throw new ChannelParseError("Teams scan exceeds page bound");
          state.jobs.shift();
          requests++;
          if (!messages) state.pages++;
          const path = url.pathname.slice("/v1.0".length);
          const key = messages ? conversation(path) : "";
          const mark = state.seen.get(key);
          // A message page too large for the 1 MiB bound is retried with half the rows, then
          // (channels) without reply expansion; a single row still too large is refused as an
          // explicit gap so one conversation can never stall the account.
          const fullTop = isChat(url.pathname) ? MESSAGE_TOP : CHANNEL_TOP;
          const top = Number(url.searchParams.get("$top") ?? fullTop);
          const oversize = () => {
            if (top > 1) state.jobs.unshift(withQuery(url, Math.floor(top / 2)));
            else if (url.searchParams.has("$expand")) state.jobs.unshift(withQuery(url, undefined));
            else state.pending.push(gap(key, mark, url.href));
          };
          let response: Response;
          try {
            response = await rest(url.href, ref, tokens, "read");
          } catch (error) {
            if (!messages || !(error instanceof ResponseSizeRefusedError)) throw error;
            oversize();
            continue;
          }
          if (response.status === 403 && !isChat(url.pathname)) {
            channelsUnavailable = true;
            // Never commit a watermark past pages a refused continuation left unread.
            if (messages) state.scan.delete(key);
            continue;
          }
          if (!response.ok) throw new Error(`Graph Teams read failed: HTTP ${response.status}`);
          // Take the per-row decision after reading a bounded page, even for one long field.
          let page: Record<string, unknown>;
          try {
            page = await responseJson(response, messages ? MESSAGE_PAGE_LIMITS : PAGE_LIMITS);
          } catch (error) {
            if (!messages) throw error;
            oversize();
            continue;
          }
          if (!Array.isArray(page.value) || page.value.length > (messages ? MESSAGE_ROWS : 512))
            throw new ChannelParseError("invalid Teams page");
          if (messages) {
            const chat = isChat(url.pathname);
            const floor = mark === undefined ? undefined : Date.parse(mark);
            const ceiling = now();
            const progress: Progress = { pages: 0, ...state.scan.get(key) };
            progress.pages++;
            let caughtUp = false;
            let values = page.value;
            // No watermark: a baseline of one page (historyWindow PT0S). Made smaller, that page
            // is read in parts until they have its number of rows, whatever their own size.
            if (floor === undefined) {
              if (progress.pages === 1 && top < fullTop) progress.rows = 0;
              const left = progress.rows === undefined ? 0 : fullTop - progress.rows;
              if (left > 0) values = values.slice(0, left);
              caughtUp = values.length >= left;
              if (caughtUp) delete progress.rows;
              else progress.rows = fullTop - left + values.length;
            }
            const rows: State["pending"] = [];
            for (const value of values) {
              const row = record(value);
              const sorted = sortKey(row, chat);
              // The page is sorted by this key, newest first: nothing later is above the floor.
              if (floor !== undefined && sorted !== undefined && sorted <= floor) caughtUp = true;
              const at = modified(row.lastModifiedDateTime);
              // A channel's chain key covers its replies; a root is delivered on its own time.
              // A watermark never passes the reader clock: a far-future provider timestamp would
              // otherwise silence every later row (such a row is re-delivered until then).
              const newest = sorted ?? at;
              if (newest !== undefined) {
                const capped = Math.min(newest, ceiling);
                if (!progress.mark || capped > Date.parse(progress.mark))
                  progress.mark = new Date(capped).toISOString();
              }
              // Already delivered in an earlier scan (or older than it): never re-queue.
              if (floor !== undefined && at !== undefined && at <= floor) continue;
              if (row.messageType !== "message" || row.deletedDateTime != null) continue;
              const raw = JSON.stringify({ path, message: chat ? row : rootOnly(row) });
              let rowKey: string;
              try {
                rowKey = encodeURIComponent(id(row.id));
              } catch {
                // Give malformed IDs a stable identity for refusal.
                rowKey = digestBytes(raw);
              }
              rows.push(pendingMessage(`${key}:${rowKey}`, raw));
            }
            const read: State = {
              ...state,
              jobs: [...state.jobs],
              pending: rows,
              scan: new Map(state.scan).set(key, progress),
            };
            const fits = () => Buffer.byteLength(serialize(read)) <= CURSOR_LIMITS.maxEnvelopeBytes;
            // Caught up, or the baseline is complete: stop. A continuation that is not followed is
            // not validated.
            if (page["@odata.nextLink"] !== undefined && !caughtUp) {
              const next = nextLink(page["@odata.nextLink"], url);
              read.jobs.unshift(next);
              // Never skip silently: refuse the unread remainder as one bounds-exceeded gap. That is
              // also all that is left to give up when a single row and its continuation do not fit.
              // The gap is returned by this call, so it takes no room from the row in the cursor.
              if (progress.pages >= CONVERSATION_PAGES || (top === 1 && !fits())) {
                read.jobs.shift();
                delete progress.rows;
                if (fits()) refusals.push(gap(key, mark, next));
              }
            }
            // Rows are JSON inside the cursor's JSON, so escaping can grow a page that fitted its
            // own bound past the cursor's. Read it again with fewer rows rather than fail.
            if (!fits()) {
              oversize();
              continue;
            }
            state = read;
          } else {
            const next =
              page["@odata.nextLink"] === undefined
                ? undefined
                : nextLink(page["@odata.nextLink"], url);
            if (next !== undefined) state.jobs.unshift(next);
            const children: string[] = [];
            for (const value of page.value) {
              const row = record(value);
              const key = encodeURIComponent(id(row.id));
              const child =
                url.pathname === "/v1.0/me/chats"
                  ? `${url.pathname}/${key}/messages`
                  : url.pathname === "/v1.0/me/joinedTeams"
                    ? `/v1.0/teams/${key}/channels`
                    : `${url.pathname}/${key}/messages`;
              children.push(
                child.endsWith("/messages")
                  ? messagesJob(child, state.seen.get(conversation(child.slice("/v1.0".length))))
                  : `https://graph.microsoft.com${child}`,
              );
            }
            state.jobs.unshift(...new Set(children));
          }
          if (state.jobs.length > 512)
            throw new ChannelParseError("Teams scan exceeds collection bound");
          json(serialize(state), CURSOR_LIMITS);
        }
        commit(state);
        return { items, ...(refusals.length ? { refusals } : {}), next: serialize(state) };
      },
      parse,
      threadKey(message) {
        return message.threadId;
      },
    },
  };
}
