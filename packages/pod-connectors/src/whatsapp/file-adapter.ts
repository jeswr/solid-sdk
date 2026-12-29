// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Fable 5.2 (date check)
/**
 * WhatsApp → Social & interests (Tier-C file import).
 *
 * WhatsApp's "Export chat (without media)" produces a `.txt` transcript, one
 * message per line in one of two locale shapes:
 *
 *   `[14/02/2023, 09:30:15] Alice: Hello there`        (iOS, bracketed)
 *   `2/14/23, 9:30 AM - Alice: Hello there`            (Android, dash)
 *
 * Continuation lines (a multi-line message) belong to the previous message. We
 * parse natively and write each message as a `schema:Message` in Social, with
 * the sender name as a literal (never an invented IRI) and the timestamp as
 * `dateCreated`. The whole transcript decides whether its dates are day first or month first; when
 * nothing in it, and no message stored from it earlier, settles that, they are read day first and
 * the person is told. System lines without a `Sender:` (e.g. "Messages and calls are
 * end-to-end encrypted") are skipped.
 */

import type { DatasetCore } from "@rdfjs/types";
import { DataFactory, Store } from "n3";
import { baseName } from "../core/archive-member.js";
import { ChunkSlices } from "../core/chunk-slices.js";
import {
  type DateOrder,
  dateIn,
  dateOrderWarning,
  fileOrder,
  type NumericDate,
  otherOrder,
  readsTwoWays,
  shownOrder,
} from "../core/date-order.js";
import { cappedText, MAX_NAME_CHARS } from "../core/export-fields.js";
import type {
  FileImportAdapter,
  FileImportContext,
  FileImportOutcome,
  ImportFile,
} from "../core/file-import.js";
import { fileText, textLines } from "../core/file-stream.js";
import { recordFragment } from "../core/slug.js";
import type { IntegrationMetadata } from "../core/types.js";
import { CLASSES, Message } from "../core/vocab.js";
import { vocabMap } from "./vocab-map.js";

const ID = "whatsapp";
const SLUG = "social/whatsapp-chat.ttl";
/** What most of the world writes, and what WhatsApp's bracketed form usually has. */
const DEFAULT_ORDER = "day-first";

const metadata: IntegrationMetadata = {
  id: ID,
  name: "WhatsApp",
  tier: "C",
  authKind: "export-file",
  scopes: [],
  categories: ["social"],
  whatYouGet: "Your exported chat history, saved as messages in Social & interests.",
  requirements: [],
};

export interface ChatMessage {
  readonly when?: Date;
  readonly sender: string;
  readonly text: string;
}
/** A message whose date has not been read yet: that takes the rest of the transcript. */
interface RawMessage {
  readonly sender: string;
  readonly text: string;
  readonly date: NumericDate;
  /** The date as it was written. */
  readonly raw: string;
  /** Milliseconds into the day. */
  readonly clock: number;
}

export const whatsappFileAdapter: FileImportAdapter = {
  vocabMap,
  metadata,
  paged: true,
  accept: ".txt,text/plain",
  fileHint:
    "In WhatsApp, open a chat → ⋯ → More → Export chat → Without media. Select the resulting _chat.txt.",

  async importFile(
    file: ImportFile,
    ctx: FileImportContext,
  ): Promise<FileImportOutcome | undefined> {
    ctx.progress({ label: "Reading your chat…", done: 0, total: 1 });

    const doc = ctx.resolve(SLUG);
    const store = new Store();
    const messages: RawMessage[] = [];
    for await (const message of streamWhatsappChat(file, ctx.skip)) {
      if (messages.length >= ctx.maxRows) break;
      messages.push(message);
    }
    const stored = new StoredMessages(await ctx.read(SLUG));
    const { order, unsettled, restated } = orderOf(messages, stored);
    const conversation = chatName(file.name);
    for (const [i, raw] of messages.entries()) {
      const msg = inOrder(raw, order);
      const before = restated ? inOrder(raw, otherOrder(order)) : undefined;
      const subject = stored.subjectFor(doc, i, msg, conversation, before);
      const m = new Message(subject, store, DataFactory).mark();
      m.conversation = conversation;
      m.sender = msg.sender;
      m.text = msg.text;
      if (msg.when) m.dateCreated = msg.when;
    }

    ctx.progress({ label: "Saving to your pod…", done: 1, total: 1 });
    if (store.size === 0) return;
    await ctx.write({
      slug: SLUG,
      category: "social",
      forClass: CLASSES.Message,
      dataset: store,
      // Another chat, or a later export of this one, adds to what is stored.
      writeMode: "merge",
    });
    return unsettled && { warnings: [dateOrderWarning(unsettled.raw, unsettled.date, order)] };
  },
};

/**
 * One order for the whole transcript. `restated` says that an earlier, shorter export of this chat
 * was read the other way round, so that its messages are recognised and put right.
 */
function orderOf(
  messages: readonly RawMessage[],
  stored: StoredMessages,
): { order: DateOrder; unsettled?: RawMessage; restated?: boolean } {
  const open = messages.filter(({ date }) => readsTwoWays(date));
  const known = (order: DateOrder) =>
    open.filter((message) => stored.has(inOrder(message, order))).length;
  const shown = fileOrder(messages.map(({ date }) => date));
  if (shown) return { order: shown, restated: !known(shown) && known(otherOrder(shown)) > 0 };
  const [usual, other] = [known(DEFAULT_ORDER), known(otherOrder(DEFAULT_ORDER))];
  if (usual || other) return { order: other > usual ? otherOrder(DEFAULT_ORDER) : DEFAULT_ORDER };
  return { order: DEFAULT_ORDER, unsettled: open[0] };
}

/** A date that fits only one order is read in that one, whatever the rest of the chat says. */
function inOrder({ sender, text, date, clock }: RawMessage, order: DateOrder): ChatMessage {
  const day = dateIn(date, shownOrder(date) ?? order);
  // A day the month does not have (31 February) is no time.
  return { sender, text, ...(day && { when: new Date(day.getTime() + clock) }) };
}

/** The chat's name when the export file carries it (`WhatsApp Chat with Alice.txt`). */
export function chatName(fileName: string): string | undefined {
  const match = baseName(fileName).match(
    /^WhatsApp Chat (?:with|-) (.+?)(?: \(\d+\))?\.(?:txt|zip)$/i,
  );
  return cappedText(match?.[1], MAX_NAME_CHARS);
}

/**
 * The messages earlier files left. A transcript has no message ids, so a message is the same one
 * when sender, time and text agree and no chat name tells them apart. Each stored message answers
 * for one line only: someone who sent "ok" twice in a minute keeps both.
 */
class StoredMessages {
  private readonly subjects = new Set<string>();
  private readonly byContent = new Map<string, { subject: string; conversation?: string }[]>();

  constructor(dataset: DatasetCore | undefined) {
    for (const { subject: node } of dataset ?? []) {
      const subject = node.value;
      if (node.termType !== "NamedNode" || this.subjects.has(subject)) continue;
      const message = new Message(subject, dataset as DatasetCore, DataFactory);
      if (!message.types.has(CLASSES.Message)) continue;
      this.subjects.add(subject);
      const { sender, dateCreated: when, text, conversation } = message;
      const key = contentKey({ sender: sender ?? "", when, text: text ?? "" });
      const same = this.byContent.get(key);
      if (same) same.push({ subject, conversation });
      else this.byContent.set(key, [{ subject, conversation }]);
    }
  }

  has(msg: ChatMessage): boolean {
    return this.byContent.has(contentKey(msg));
  }

  /**
   * The stored message this line repeats, or a name no message has. `before` is the same message
   * as an earlier file was read.
   */
  subjectFor(
    doc: string,
    line: number,
    msg: ChatMessage,
    conversation?: string,
    before?: ChatMessage,
  ): string {
    for (const one of before ? [msg, before] : [msg]) {
      const same = this.byContent.get(contentKey(one)) ?? [];
      const index = same.findIndex(
        (stored) => !stored.conversation || !conversation || stored.conversation === conversation,
      );
      if (index !== -1) return (same.splice(index, 1)[0] as { subject: string }).subject;
    }
    let subject = "";
    // The line number names a message until another file has used that name.
    for (let n = 0; !subject || this.subjects.has(subject); n++) {
      const key = `${line}|${msg.sender}|${msg.when?.toISOString() ?? ""}`;
      const unique = n ? `${key}|${conversation ?? ""}|${msg.text}|${n}` : key;
      subject = `${doc}#msg-${recordFragment(msg.sender, unique)}`;
    }
    this.subjects.add(subject);
    return subject;
  }
}
const contentKey = ({ sender, when, text }: ChatMessage) =>
  JSON.stringify([sender, when?.getTime() ?? null, text]);

// The sender's own spaces are trimmed later: a second `\s*` here would make a long line of spaces
// without a colon take quadratic time.
// `[14/02/2023, 09:30:15] Alice: Hi`  — iOS bracketed form.
const IOS =
  /^\[(\d{1,2})[/.](\d{1,2})[/.](\d{2,4}),?\s+(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\s*([AaPp][Mm]))?\]([^:]+):\s?([\s\S]*)$/;
// `2/14/23, 9:30 AM - Alice: Hi`  — Android dash form.
const ANDROID =
  /^(\d{1,2})[/.](\d{1,2})[/.](\d{2,4}),?\s+(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\s*([AaPp][Mm]))?\s+-\s([^:]+):\s?([\s\S]*)$/;

export const MAX_WHATSAPP_MESSAGE_BYTES = 1024 * 1024;
export const MAX_WHATSAPP_CONTINUATION_LINES = 10_000;

/** Parse an already decoded transcript with the same bounded message builder. */
export function parseWhatsappChat(text: string, limit = Number.POSITIVE_INFINITY): ChatMessage[] {
  const out: RawMessage[] = [];
  if (limit <= 0) return [];
  const parser = new WhatsappChatParser();
  let start = 0;
  for (let i = 0; i <= text.length; i++) {
    if (i < text.length && text[i] !== "\r" && text[i] !== "\n") continue;
    const message = parser.push(text.slice(start, i));
    if (message) {
      out.push(message);
      if (out.length >= limit) return datedTogether(out);
    }
    if (text[i] === "\r" && text[i + 1] === "\n") i++;
    start = i + 1;
  }
  const last = parser.finish();
  if (last) out.push(last);
  return datedTogether(out);
}
function datedTogether(messages: readonly RawMessage[]): ChatMessage[] {
  const order = fileOrder(messages.map(({ date }) => date)) ?? DEFAULT_ORDER;
  return messages.map((message) => inOrder(message, order));
}

/** Coalesce continuation slices and release them immediately on either cap.
 * Count UTF-8 source bytes, including the timestamp/sender and one LF between
 * lines. An overflow counts once, then ignores input until the next timestamp.
 */
class WhatsappChatParser {
  private current:
    | (Omit<RawMessage, "text"> & { parts: ChunkSlices; bytes: number; continuations: number })
    | undefined;
  private discarding = false;

  constructor(private readonly onSkip: () => void = () => {}) {}

  push(line: string): RawMessage | undefined {
    // Strip the LRM/bidi marks WhatsApp sometimes prepends.
    const clean = line.replace(/^[‎‏‪-‮]+/, "");
    const match = clean.match(IOS) ?? clean.match(ANDROID);
    if (match) {
      const previous = this.finish();
      const [, a = "", b = "", y = "", h = "", mi = "", s, ampm, sender = "", body = ""] = match;
      this.discarding = false;
      this.current = {
        date: {
          first: Number(a),
          second: Number(b),
          year: Number(y) + (Number(y) < 100 ? 2000 : 0),
        },
        raw: (clean.match(/[\d/.]+/) as RegExpMatchArray)[0],
        clock: clockOf(h, mi, s, ampm),
        sender: sender.trim(),
        parts: new ChunkSlices(),
        bytes: 0,
        continuations: 0,
      };
      this.append(line, body, false);
      return previous;
    }
    this.append(line, clean, true);
    return undefined;
  }

  private append(raw: string, text: string, continuation: boolean): void {
    const current = this.current;
    if (!current) return;
    if (continuation) {
      if (++current.continuations > MAX_WHATSAPP_CONTINUATION_LINES) {
        this.discard();
        return;
      }
      current.bytes++;
    }
    for (let i = 0; i < raw.length; i++) {
      const code = raw.codePointAt(i) as number;
      current.bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
      if (code > 0xffff) i++;
    }
    if (current.bytes > MAX_WHATSAPP_MESSAGE_BYTES) {
      this.discard();
      return;
    }
    if (continuation) current.parts.push("\n");
    current.parts.push(text);
  }

  discard(): void {
    this.current = undefined;
    if (!this.discarding) this.onSkip();
    this.discarding = true;
  }

  finish(): RawMessage | undefined {
    const current = this.current;
    this.current = undefined;
    if (!current) return undefined;
    const { sender, date, raw, clock, parts } = current;
    return { sender, date, raw, clock, text: parts.text() };
  }
}

/** Construct each message once, without joining and reparsing the transcript. */
async function* streamWhatsappChat(
  file: ImportFile,
  onSkip: () => void,
): AsyncGenerator<RawMessage> {
  const parser = new WhatsappChatParser(onSkip);
  for await (const line of textLines(fileText(file), () => {
    // A missing line may contain a timestamp: discard the pending message and
    // its continuations until a complete timestamp supplies a safe boundary.
    parser.discard();
  })) {
    const message = parser.push(line);
    if (message) yield message;
  }
  const last = parser.finish();
  if (last) yield last;
}

/** Clock values are not checked: 24:00 or :60 still roll forward as they always did. */
function clockOf(h: string, mi: string, s = "0", ampm = ""): number {
  let hour = Number(h);
  if (ampm) {
    const pm = /p/i.test(ampm);
    if (hour === 12) hour = pm ? 12 : 0;
    else if (pm) hour += 12;
  }
  return ((hour * 60 + Number(mi)) * 60 + Number(s)) * 1000;
}
