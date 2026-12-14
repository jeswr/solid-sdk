// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { canonicalJson, digestBytes } from "@jeswr/agent-model";
import type { ChannelBinding } from "./binding.js";
import { decodeMetadataField, ENVELOPE_KEY, encodeEnvelope } from "./envelope.js";
import { ChannelParseError } from "./errors.js";
import type { BridgeMessage } from "./message.js";
import { SLACK_METADATA } from "./profiles.js";
import {
  check,
  clean,
  describeChat,
  ITEM_BYTES,
  json,
  natural,
  object,
  PAGE_BYTES,
  poll,
  type Row,
  rows,
  stringField,
  threadKey,
  token,
} from "./provider/chat.js";
import {
  channelId,
  checkpoint,
  SLACK,
  type SlackWorkspace,
  timestamp,
  workspace,
} from "./slack/shared.js";
import type { AccountRef, ReadGrant } from "./types.js";

export const ORIGINS: ReadonlySet<string> = new Set([SLACK]);

/** Trusted replayable Socket Mode source. The host owns apps.connections.open,
 * pinned WSS, ACKs and durable buffering. Reopen on reconnect with the same checkpoint.
 * Never forward the app credential to the socket URL or include it in a checkpoint. */
export interface SlackSocketSource {
  read(options: {
    readonly account: AccountRef;
    readonly teamId: string;
    readonly appToken: string;
    readonly checkpoint?: string;
    readonly reconnect: boolean;
  }): Promise<{ type: "disconnect" } | { type: "events"; events: readonly string[]; next: string }>;
}
export interface SlackReaderOptions extends SlackWorkspace {
  readonly channels: readonly string[];
  readonly tokens: SlackWorkspace["tokens"] & { socket(account: AccountRef): Promise<ReadGrant> };
  readonly socket: SlackSocketSource;
  readonly ownAppId?: string;
  readonly ownBotId?: string;
  /** Inject legacy-bridge's slackEventToBridgeMessage without reversing the package dependency. */
  readonly parseSlack: (
    raw: string | Uint8Array,
    context: { teamId: string; channelId: string; ownAppId?: string; ownBotId?: string },
  ) => BridgeMessage;
}

function socketMessage(raw: string, teamId: string) {
  const frame = json(raw);
  if (frame.type !== "events_api") return;
  const payload = object(frame.payload);
  check(payload.type === "event_callback" && payload.team_id === teamId);
  const event = object(payload.event);
  if (event.type === "message_metadata_posted" || event.type === "message_metadata") {
    // Metadata notifications have no text. Do not invent a human copy.
    return {
      ...event,
      type: "message",
      text: "",
      channel: event.channel_id,
      user: event.user_id,
      ts: event.message_ts,
    };
  }
  if (event.type === "message") return event;
}

function compatible(first: Row, copy: Row) {
  if (
    first.user !== copy.user ||
    first.app_id !== copy.app_id ||
    first.bot_id !== copy.bot_id ||
    // Empty copies can supply metadata, but an edit can also clear the text.
    (first.text !== copy.text &&
      (first.edited !== undefined || copy.edited !== undefined || (first.text && copy.text)))
  )
    return false;
  if (first.metadata === undefined || copy.metadata === undefined) return true;
  try {
    return canonicalJson(first.metadata) === canonicalJson(copy.metadata);
  } catch {
    return false;
  }
}

export function createSlackReader(options: SlackReaderOptions): ChannelBinding {
  const { teamId, userId, ref, history } = workspace(options);
  const channels = options.channels.map(channelId);
  check(
    channels.length > 0 && channels.length <= 128 && new Set(channels).size === channels.length,
  );
  const { parseSlack, sleep, tokens, ownAppId, ownBotId } = options;
  const read = options.socket.read.bind(options.socket);
  // One poll can combine a socket batch and a history page. Reserve space for
  // both plus the bounded list of channel watermarks and continuation tokens.
  const { start } = poll(ref, ["slack", teamId, userId, channels], 2 * PAGE_BYTES + ITEM_BYTES);
  async function receive(position: string | undefined, reconnect: boolean) {
    const appToken = token(await tokens.socket(ref), "read");
    try {
      return await read({ account: ref, teamId, appToken, checkpoint: position, reconnect });
    } catch {
      throw new Error("Slack Socket Mode unavailable");
    }
  }
  function address(row: Row) {
    const channel = channelId(row.channel);
    check(channels.includes(channel));
    return { channel, id: `${teamId}:${channel}:${timestamp(row.ts)}` };
  }
  function identity(row: Row) {
    check(
      row.type === "message" &&
        (row.team === undefined || row.team === teamId) &&
        row.user !== userId,
    );
    return address(row);
  }
  return {
    id: "slack",
    origins: new Set([SLACK]),
    carriage: SLACK_METADATA,
    describe: describeChat(
      "slack",
      SLACK_METADATA,
      "One Slack workspace. Socket Mode with history backfill, signed message metadata and a visible context footer.",
    ),
    ingest: {
      async list(account, cursor, limits) {
        const batch = start(account, cursor, limits);
        const { state } = batch;
        let position = cursor === undefined ? undefined : checkpoint(state.position);
        let index = cursor === undefined ? channels.length : natural(state.index);
        const saved = state.floors;
        check(
          cursor === undefined ||
            (Array.isArray(saved) && saved.length === channels.length && index <= channels.length),
        );
        const floors = channels.map((_, i) =>
          Array.isArray(saved) ? timestamp(saved[i]) : "0.000000",
        );
        let high = state.high === undefined ? undefined : timestamp(state.high);
        let after = state.after === undefined ? undefined : checkpoint(state.after);
        const pending = cursor === undefined ? [] : rows(state.pending, 100);
        if (!pending.length) {
          const messages = new Map<string, Row>();
          function add(row: Row) {
            if (!channels.includes(channelId(row.channel))) return;
            const { channel, id } = address(row);
            const existing = messages.get(id);
            // Only "message" rows enter here. Keep a body-free refusal in the
            // same queue slot so a later copy cannot restore either version.
            if (existing?.type === "refusal") return;
            if (
              (row.team !== undefined && row.team !== teamId) ||
              (existing && !compatible(existing, row))
            ) {
              messages.set(id, {
                type: "refusal",
                channel,
                ts: row.ts,
                digest: digestBytes(JSON.stringify(row)),
              });
              return;
            }
            if (!existing) {
              messages.set(id, row);
              return;
            }
            // A metadata notification can arrive on either side of the human copy.
            if (existing.text === "" && row.text !== "") {
              messages.set(id, { ...row, metadata: existing.metadata ?? row.metadata });
            } else if (row.metadata !== undefined) existing.metadata = row.metadata;
          }
          if (index === channels.length) {
            let result = await receive(position, false);
            if (result.type === "disconnect") {
              await sleep(1000);
              result = await receive(position, true);
              index = 0;
            }
            check(
              result.type === "events" &&
                Array.isArray(result.events) &&
                result.events.length <= 50,
            );
            if (position === undefined) index = 0;
            position = checkpoint(result.next);
            let total = 0;
            for (const raw of result.events) {
              check(typeof raw === "string");
              total += Buffer.byteLength(raw);
              check(total <= PAGE_BYTES);
              const event = socketMessage(raw, teamId);
              if (event) add(event);
            }
          }
          if (index < channels.length) {
            // History runs newest-first. Commit its high water mark only after the
            // last page. A newer socket event is never evidence of a complete scan.
            const channel = channels[index] as string;
            const oldest = floors[index] as string;
            const page = await history(channel, after, oldest);
            high ??= oldest;
            for (const row of page.messages) {
              const ts = timestamp(row.ts);
              if (Number(ts) > Number(high)) high = ts;
              if (row.type === "message") add({ ...row, channel });
            }
            after = page.cursor;
            if (!after) {
              floors[index++] = high;
              high = undefined;
            }
          }
          // Compare sender identities before omitting the owner's own messages.
          for (const row of messages.values()) if (row.user !== userId) pending.push(row);
        }
        while (pending.length && batch.items.length + batch.refusals.length < batch.maxItems) {
          const row = pending[0] as Row;
          if (row.type === "refusal") {
            const digest = stringField(row.digest, /^sha-256:[a-f0-9]{64}$/);
            batch.refusals.push({ id: address(row).id, digest, reason: "malformed" });
          } else if (!batch.add({ id: identity(row).id, raw: JSON.stringify(row) })) break;
          pending.shift();
        }
        return batch.finish({ position, index, floors, high, after, pending });
      },
      parse(item) {
        const row = json(item.raw);
        const { channel, id } = identity(row);
        check(id === item.id);
        let parsed: BridgeMessage;
        try {
          parsed = parseSlack(item.raw, { teamId, channelId: channel, ownBotId, ownAppId });
        } catch {
          throw new ChannelParseError("invalid Slack message");
        }
        const metadata = row.metadata === undefined ? undefined : object(row.metadata);
        const carrier =
          metadata?.event_type === ENVELOPE_KEY ? decodeMetadataField(metadata) : undefined;
        return {
          ...parsed,
          messageId: id,
          textBody: clean(parsed.textBody),
          ...(parsed.sender?.displayName
            ? { sender: { ...parsed.sender, displayName: clean(parsed.sender.displayName) } }
            : {}),
          ...(parsed.threadId ? { threadId: `${teamId}:${parsed.threadId}` } : {}),
          ...(carrier ? { jsonLdBlocks: [encodeEnvelope(carrier)] } : {}),
        };
      },
      threadKey,
    },
  };
}
