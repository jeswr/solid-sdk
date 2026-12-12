// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { digestBytes } from "@jeswr/agent-model";
import type { ChannelBinding } from "./binding.js";
import { CHAT_PROXY, chatId, pdsOrigin } from "./bluesky/shared.js";
import type { OriginFetchOptions } from "./origins.js";
import { BLUESKY_FOOTER } from "./profiles.js";
import {
  chatHttp,
  check,
  clean,
  describeChat,
  ITEM_BYTES,
  json,
  natural,
  object,
  observation,
  PAGE_BYTES,
  poll,
  type Row,
  responseJson,
  rows,
  stringField,
  threadKey,
  token,
} from "./provider/chat.js";
import type { AccountRef, TokenProvider } from "./types.js";

/** No default service. Only the per-account PDS is admitted at construction. */
export const ORIGINS: ReadonlySet<string> = new Set();
export interface BlueskyReaderOptions {
  readonly account: AccountRef;
  /** Host-pinned identity of the signed-in account. AccountRef.id is opaque. */
  readonly ownerDid: string;
  readonly pds: string;
  readonly conversations: readonly string[];
  readonly tokens: Pick<TokenProvider, "read">;
  readonly transport: OriginFetchOptions;
}
function did(value: unknown) {
  return stringField(value, /^did:[a-z]+:[\w.:%-]{1,1024}$/);
}
function position(value: unknown) {
  return value === undefined ? undefined : stringField(value, /^sha-256:[a-f0-9]{64}$/);
}
function continuation(value: unknown) {
  return stringField(value, /^[^\s\p{Cc}]{1,2048}$/u);
}
function itemId(conversation: string | null, row: Row) {
  return conversation === null
    ? `${stringField(row.reason, /^[a-z-]{1,64}$/)}:${stringField(row.uri, /^at:\/\/[^\s\p{Cc}]{1,2048}$/u)}`
    : `${conversation}:${chatId(row.id)}`;
}

export function createBlueskyReader(options: BlueskyReaderOptions): ChannelBinding {
  const pds = pdsOrigin(options.pds);
  const ownerDid = did(options.ownerDid);
  const conversations = options.conversations.map(chatId);
  check(conversations.length <= 512);
  const { tokens } = options;
  // Reserve room for a pending page plus a fixed-size position per stream.
  const { ref, start } = poll(
    options.account,
    ["bluesky", pds, ownerDid, conversations],
    PAGE_BYTES + ITEM_BYTES,
  );
  const http = chatHttp(pds, options.transport);
  return {
    id: "bluesky",
    origins: new Set([pds]),
    carriage: BLUESKY_FOOTER,
    describe: describeChat(
      "bluesky",
      BLUESKY_FOOTER,
      "Notifications and pinned chat conversations through the account PDS. Chat sends carry a card link only.",
    ),
    ingest: {
      async list(account, cursor, limits) {
        const batch = start(account, cursor, limits);
        const { state } = batch;
        let index = cursor === undefined ? 0 : natural(state.index);
        check(index <= conversations.length);
        const conversation = index === 0 ? null : (conversations[index - 1] as string);
        const heads: Row = cursor === undefined ? {} : object(state.heads);
        const previous = position(heads[index]);
        let high = position(state.high);
        let after = state.after === undefined ? undefined : continuation(state.after);
        const pending = cursor === undefined ? [] : rows(state.pending, 50);
        if (!pending.length) {
          const url = new URLSearchParams({ limit: "50" });
          if (after) url.set("cursor", after);
          if (conversation) url.set("convoId", conversation);
          const method = conversation
            ? "chat.bsky.convo.getMessages"
            : "app.bsky.notification.listNotifications";
          const response = await http(`/xrpc/${method}?${url}`, {
            method: "GET",
            headers: {
              authorization: `Bearer ${token(await tokens.read(ref), "read")}`,
              ...(conversation ? CHAT_PROXY : {}),
            },
          });
          check(response.ok);
          const body = await responseJson(response);
          if (body.cursor !== undefined) check(body.cursor !== after);
          after = body.cursor === undefined ? undefined : continuation(body.cursor);
          // Both streams run newest first. Include the notification ID to
          // distinguish events indexed together. Even a skipped send can be
          // the boundary for the next scan.
          for (const row of rows(conversation ? body.messages : body.notifications, 50)) {
            const deleted = conversation && row.$type === "chat.bsky.convo.defs#deletedMessageView";
            if (deleted && row.id === undefined) continue;
            const id = itemId(conversation, row);
            const mark = digestBytes(conversation ? id : JSON.stringify([row.indexedAt, id]));
            if (mark === previous) {
              after = undefined;
              break;
            }
            high ??= mark;
            const sender = (conversation ? row.sender : row.author) as Row | undefined;
            if (!deleted && sender?.did !== ownerDid) pending.push(row);
          }
        }
        while (pending.length) {
          const row = pending[0] as Row;
          if (
            !batch.add({
              id: itemId(conversation, row),
              raw: JSON.stringify({ conversation, row }),
            })
          )
            break;
          pending.shift();
        }
        if (!after && !pending.length) {
          if (high) heads[index] = high;
          high = undefined;
          index = (index + 1) % (1 + conversations.length);
        }
        return batch.finish({ index, after, pending, heads, high });
      },
      parse(item) {
        const data = json(item.raw);
        const conversation = data.conversation === null ? null : chatId(data.conversation);
        const row = object(data.row);
        check(item.id === itemId(conversation, row));
        let sender: Row, textBody: string, timestamp: unknown, thread: string;
        const signals: Record<string, string> = {};
        if (conversation === null) {
          sender = object(row.author);
          const reason = stringField(row.reason, /^[a-z-]{1,64}$/);
          signals.reason = reason;
          textBody = clean(object(row.record).text ?? reason);
          timestamp = row.indexedAt;
          thread = stringField(row.reasonSubject ?? row.uri, /^at:\/\/[^\s\p{Cc}]{1,2048}$/u);
        } else {
          check(
            conversations.includes(conversation) &&
              row.$type === "chat.bsky.convo.defs#messageView",
          );
          sender = object(row.sender);
          textBody = clean(row.text);
          timestamp = row.sentAt;
          thread = conversation;
        }
        check(typeof timestamp === "string" && Number.isFinite(Date.parse(timestamp)));
        const handle = did(sender.did);
        check(handle !== ownerDid);
        return {
          ...observation(item, "bluesky", thread),
          textBody,
          signals,
          date: new Date(timestamp).toISOString(),
          sender: {
            handle,
            ...(sender.handle === undefined ? {} : { displayName: clean(sender.handle) }),
          },
        };
      },
      threadKey,
    },
  };
}
