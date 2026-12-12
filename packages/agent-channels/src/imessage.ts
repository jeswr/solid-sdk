// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { digestBytes } from "@jeswr/agent-model";
import type { ChannelBinding } from "./binding.js";
import { ChannelParseError } from "./errors.js";
import { handleHash, type MessagesHost, messagesHost } from "./imessage/shared.js";
import {
  check,
  clean,
  describeChat,
  ITEM_BYTES,
  json,
  natural,
  observation,
  poll,
  stringField,
  threadKey,
} from "./provider/chat.js";
import type { AccountRef } from "./types.js";

export const ORIGINS: ReadonlySet<string> = new Set();

/** Projection of a read-only chat.db snapshot joined to handle.id. The trusted
 * host owns snapshotting and SQLite. Never open a live Messages database here. */
export interface ChatDbRow {
  readonly ROWID: number;
  readonly service: MessagesHost["service"];
  readonly is_from_me: 0 | 1;
  readonly handle: string;
  /** Nanoseconds since 2001-01-01 UTC, supplied as decimal to avoid losing precision. */
  readonly date: string;
  readonly text: string | null;
  readonly attributedBody: Uint8Array | null;
}
export interface ChatDbSource {
  readOnly(query: {
    readonly afterRowId: number;
    readonly service: MessagesHost["service"];
    readonly limit: number;
  }): Promise<readonly ChatDbRow[]>;
}
export interface IMessageReaderOptions extends MessagesHost {
  readonly account: AccountRef;
  readonly source: ChatDbSource;
  /** Host's keyed registry hash. Never use unsalted phone number digests. */
  readonly hashHandle: (handle: string) => string;
}

/** Only the plain NSString in this typedstream subset. Never unarchive objects
 * or reinterpret trailing attributes as text. */
function attributedBody(blob: Uint8Array | null) {
  check(blob instanceof Uint8Array && blob.byteLength <= ITEM_BYTES);
  const bytes = Buffer.from(blob);
  const root = Buffer.from(
    "\x04\x0bstreamtyped\x81\xe8\x03\x84\x01@\x84\x84\x84\x12NSAttributedString\x00\x84\x84\x08NSString\x01\x94\x84\x01+",
    "latin1",
  );
  check(bytes.subarray(0, root.length).equals(root));
  let offset = root.length;
  let length = bytes.readUInt8(offset++);
  if (length === 0x81) {
    length = bytes.readUInt16LE(offset);
    offset += 2;
  } else check(length < 0x80);
  check(length > 0 && bytes[offset + length] === 0x86);
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(offset, offset + length));
}

export function createIMessageReader(options: IMessageReaderOptions): ChannelBinding {
  const { service, profile } = messagesHost(options);
  const { hashHandle } = options;
  const read = options.source.readOnly.bind(options.source);
  const { start } = poll(options.account, ["imessage", service]);
  const channel = service.toLowerCase();
  return {
    id: "imessage",
    origins: new Set(),
    carriage: profile,
    describe: describeChat(
      "imessage",
      profile,
      "macOS only. Read-only Messages snapshot requires Full Disk Access. Local dispatch requires Automation.",
      channel,
    ),
    ingest: {
      async list(account, cursor, limits) {
        const batch = start(account, cursor, limits);
        let afterRowId = cursor === undefined ? 0 : natural(batch.state.afterRowId);
        const limit = Math.min(100, batch.maxItems);
        let rows: readonly ChatDbRow[];
        try {
          rows = await read({ afterRowId, service, limit });
        } catch {
          throw new Error("Messages snapshot unavailable");
        }
        check(Array.isArray(rows) && rows.length <= limit);
        for (const row of rows) {
          const number = natural(row.ROWID);
          check(
            row.service === service &&
              number > afterRowId &&
              (row.is_from_me === 0 || row.is_from_me === 1),
          );
          if (!row.is_from_me) {
            const id = `${channel}:${number}`;
            let sender: string;
            try {
              sender = handleHash(hashHandle(stringField(row.handle, /^[^\p{Cc}]{1,512}$/u)));
            } catch {
              throw new ChannelParseError("invalid Messages handle");
            }
            let text: string;
            try {
              text = row.text ?? attributedBody(row.attributedBody);
              check(typeof text === "string" && text.length <= ITEM_BYTES);
            } catch {
              batch.refusals.push({ id, digest: digestBytes(id), reason: "malformed" });
              afterRowId = number;
              continue;
            }
            // Only the redacted projection may reach the inbox or its provenance copy.
            const raw = JSON.stringify({
              number,
              service,
              sender,
              date: stringField(row.date, /^\d{1,19}$/),
              text,
            });
            if (!batch.add({ id, raw })) break;
          }
          afterRowId = number;
        }
        return batch.finish({ afterRowId });
      },
      parse(item) {
        const row = json(item.raw);
        check(row.service === service && item.id === `${channel}:${natural(row.number)}`);
        const sender = handleHash(row.sender);
        const milliseconds = BigInt(stringField(row.date, /^\d{1,19}$/)) / 1000000n;
        const date = new Date(978307200000 + Number(milliseconds)).toISOString();
        return {
          ...observation(item, channel, sender),
          sender: { handle: sender },
          textBody: clean(row.text),
          date,
        };
      },
      threadKey,
    },
  };
}
