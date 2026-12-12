// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import type { ChannelBinding } from "./binding.js";
import type { InboundRawMessage } from "./channel.js";
import type { BridgeMessage } from "./message.js";
import type { OriginFetchOptions } from "./origins.js";
import { TELEGRAM_FOOTER } from "./profiles.js";
import {
  chatHttp,
  check,
  clean,
  describeChat,
  json,
  natural,
  object,
  observation,
  poll,
  type Row,
  responseJson,
  rows,
  threadKey,
  token,
} from "./provider/chat.js";
import { botPath, positive, TELEGRAM } from "./telegram/shared.js";
import type { AccountRef, TokenProvider } from "./types.js";

export const ORIGINS: ReadonlySet<string> = new Set([TELEGRAM]);
export interface TelegramReaderOptions {
  readonly account: AccountRef;
  readonly ownerChatId: number;
  readonly tokens: Pick<TokenProvider, "read">;
  readonly transport: OriginFetchOptions;
  /** Persist by messageId, idempotently. A failed turn prevents checkpoint advancement. */
  readonly onTurn: (turn: BridgeMessage) => Promise<void>;
}
export function createTelegramReader(options: TelegramReaderOptions): ChannelBinding {
  const owner = positive(options.ownerChatId);
  const { tokens, onTurn } = options;
  const http = chatHttp(TELEGRAM, options.transport);
  const { ref, start } = poll(options.account, ["telegram", owner]);
  function inbound(update: Row) {
    if (update.message === undefined) return;
    const message = object(update.message);
    const chat = object(message.chat);
    if (chat.id !== owner || chat.type !== "private" || typeof message.text !== "string") return;
    const from = object(message.from);
    if (from.id !== owner || from.is_bot !== false) return;
    return { id: `${owner}:${positive(message.message_id)}`, message };
  }
  function parse(item: InboundRawMessage) {
    const turn = inbound(json(item.raw));
    check(turn && turn.id === item.id);
    const date = new Date(natural(turn.message.date) * 1000);
    check(Number.isFinite(date.getTime()));
    return {
      ...observation(item, "telegram", String(owner)),
      sender: { handle: String(owner) },
      date: date.toISOString(),
      textBody: clean(turn.message.text),
      signals: { purpose: "control" },
    };
  }
  return {
    id: "telegram",
    origins: new Set([TELEGRAM]),
    carriage: TELEGRAM_FOOTER,
    describe: describeChat(
      "telegram",
      TELEGRAM_FOOTER,
      "Owner-only private bot control conversation. No inbox or personal-account access.",
    ),
    ingest: {
      parse,
      threadKey,
      async list(account, cursor, limits) {
        const batch = start(account, cursor, limits);
        let offset = cursor === undefined ? 0 : natural(batch.state.offset);
        const limit = Math.min(100, batch.maxItems);
        const path = botPath(token(await tokens.read(ref), "read"), "getUpdates");
        const response = await http(`${path}?offset=${offset}&limit=${limit}&timeout=5`, {
          method: "GET",
        });
        check(response.ok);
        const body = await responseJson(response);
        check(body.ok === true);
        for (const update of rows(body.result, limit)) {
          const id = natural(update.update_id);
          check(id >= offset && id < Number.MAX_SAFE_INTEGER);
          const turn = inbound(update);
          if (turn && !batch.add({ id: turn.id, raw: JSON.stringify(update) })) break;
          offset = id + 1;
        }
        // The generic daemon imports every returned item into the inbox. Deliver control
        // turns only to the conversation sink, after validating the entire bounded batch.
        for (const turn of batch.items.map(parse)) await onTurn(turn);
        return { ...batch.finish({ offset }), items: [] };
      },
    },
  };
}
