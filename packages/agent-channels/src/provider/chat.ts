// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { DEFAULT_LIMITS, digestBytes, parseBoundedJson } from "@jeswr/agent-model";
import type { CarriageProfile, ChannelBinding, InboundRefusal } from "../binding.js";
import type { InboundRawMessage } from "../channel.js";
import { accountId, assertGrant } from "../direct/shared.js";
import { ChannelParseError } from "../errors.js";
import type { BridgeMessage } from "../message.js";
import {
  createOriginScopedFetch,
  type OriginFetchOptions,
  type OriginRequestInit,
} from "../origins.js";
import { previewObject } from "../preview.js";
import type { AccountRef, Bounds, ReadGrant, SendGrant } from "../types.js";

export type Row = Record<string, unknown>;
export const object = previewObject;
export const PAGE_BYTES = 1024 * 1024;
export const ITEM_BYTES = DEFAULT_LIMITS.maxEnvelopeBytes;
export function check(condition: unknown): asserts condition {
  if (!condition) throw new ChannelParseError("invalid channel record");
}
export function stringField(value: unknown, pattern: RegExp): string {
  check(typeof value === "string" && pattern.test(value));
  return value;
}
export function natural(value: unknown): number {
  check(typeof value === "number" && Number.isSafeInteger(value) && value >= 0);
  return value;
}
export function json(raw: string | Uint8Array, maxBytes = ITEM_BYTES): Row {
  try {
    check(Buffer.byteLength(raw) <= maxBytes);
    const text =
      typeof raw === "string" ? raw : new TextDecoder("utf-8", { fatal: true }).decode(raw);
    return object(
      parseBoundedJson(text, {
        ...DEFAULT_LIMITS,
        maxEnvelopeBytes: maxBytes,
        maxStringLength: ITEM_BYTES,
      }),
    );
  } catch {
    throw new ChannelParseError("invalid channel JSON");
  }
}
export async function responseJson(response: Response) {
  return json(new Uint8Array(await response.arrayBuffer()), PAGE_BYTES);
}
export function rows(value: unknown, limit: number): Row[] {
  check(Array.isArray(value) && value.length <= limit);
  return value.map(object);
}
export function clean(value: unknown) {
  check(typeof value === "string" && !/[\uD800-\uDFFF]/u.test(value));
  return value.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, (c) => (c === "\n" || c === "\t" ? c : ""));
}
export function observation(
  item: InboundRawMessage,
  channel: string,
  threadId: string,
): BridgeMessage {
  return {
    channel,
    threadId,
    messageId: item.id,
    rawMediaType: "application/json",
    rawSha256: digestBytes(item.raw).slice(8),
    rawByteLength: Buffer.byteLength(item.raw),
    textBody: "",
    signals: {},
    warnings: ["identity-unverified"],
  };
}
export function describeChat(
  binding: string,
  carriage: CarriageProfile,
  description: string,
  channel = binding,
): ChannelBinding["describe"] {
  return (credentialState) => ({
    type: "channel-capability",
    id: `urn:agent:binding:${binding}${binding === channel ? "" : `:${channel}`}`,
    binding,
    channel,
    description,
    carriage: carriage.id,
    structuredPayload: carriage.structured === "metadata-field",
    endToEndEncrypted: false,
    deliveryReceipts: false,
    historyWindow: "P0D",
    maxMessageBytes: carriage.maxBytes,
    sendSupported: true,
    costPerMessage: 0,
    rateLimit: { perRecipient: 0, perDay: 0 },
    credentialState,
  });
}
export function threadKey(message: BridgeMessage) {
  return message.threadId;
}

/** Account- and configuration-bound checkpoints. The scope hash is not authentication.
 * Always validate saved provider data before using it, including on a resumed poll. */
export function poll(account: AccountRef, scope: unknown, cursorBytes = PAGE_BYTES) {
  const ref = Object.freeze({ id: accountId(account) });
  const key = digestBytes(JSON.stringify([ref.id, scope]));
  return {
    ref,
    start(requested: AccountRef, cursor: string | undefined, limits: Bounds) {
      check(accountId(requested) === ref.id);
      const maxItems = Math.min(natural(limits.maxItems), DEFAULT_LIMITS.maxArrayLength);
      const maxBytes = natural(limits.maxBytes);
      check(maxItems > 0 && maxBytes > 0);
      const state = cursor === undefined ? { key } : json(cursor, cursorBytes);
      check(state.key === key);
      const items: InboundRawMessage[] = [];
      const refusals: InboundRefusal[] = [];
      let bytes = 0;
      return {
        state: state as Row,
        maxItems,
        maxBytes,
        items,
        refusals,
        add(item: InboundRawMessage) {
          if (items.length + refusals.length === maxItems) return false;
          const size = Buffer.byteLength(item.raw);
          if (size > ITEM_BYTES) {
            refusals.push({
              id: item.id,
              digest: digestBytes(item.raw),
              reason: "bounds-exceeded",
            });
            return true;
          }
          if (size > maxBytes && !items.length && !refusals.length)
            throw new ChannelParseError("message exceeds poll limit", "bounds-exceeded");
          if (bytes + size > maxBytes) return false;
          items.push(item);
          bytes += size;
          return true;
        },
        finish(data: Row) {
          const next = JSON.stringify({ ...data, key });
          json(next, cursorBytes);
          return { items, next, refusals };
        },
      };
    },
  };
}

export function token(grant: ReadGrant | SendGrant, access: "read" | "send") {
  const copy = { access: grant.access, accessToken: grant.accessToken };
  assertGrant(copy, access);
  return copy.accessToken;
}

/** No ambient transport or DNS fallback for these adapters. In particular Telegram
 * has a credential in the path, so never propagate a URL-bearing transport error. */
export function chatHttp(origin: string, transport: OriginFetchOptions) {
  const config = { ...transport };
  check(typeof config.createTransport === "function" && typeof config.dnsLookup === "function");
  const scoped = createOriginScopedFetch(new Set([origin]), config);
  return async (path: string, init: OriginRequestInit) => {
    const fence = init.beforeDispatch;
    let refusal: { error: unknown } | undefined;
    try {
      return await scoped(origin + path, {
        ...init,
        beforeDispatch:
          fence &&
          (() => {
            try {
              fence();
            } catch (error) {
              refusal = { error };
              throw error;
            }
          }),
      });
    } catch {
      if (refusal) throw refusal.error;
      throw new Error("channel transport failed");
    }
  };
}
