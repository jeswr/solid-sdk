// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
/**
 * ChatGPT → Documents (Tier-C file import).
 *
 * ChatGPT's "Export data" email contains `conversations.json`: an array of
 * conversation objects `{ title, create_time, mapping }`, where `mapping` is a
 * map of node-id → `{ message: { author: { role }, content: { parts },
 * create_time } }` forming the message tree. We flatten each conversation to a
 * readable transcript and write it as one `schema:TextDigitalDocument` in
 * Documents (the same class Notion's live adapter uses for pages).
 *
 * Parsed with `JSON.parse` (no dependency). The JSON is fully untrusted: we
 * only ever read strings out of it and coerce them to RDF literals — never
 * `eval`, never build a URL to fetch.
 */
import { DataFactory, Store } from "n3";
import {
  archiveFiles,
  baseName,
  entryFile,
  isZipSignature,
  leadingBytes,
} from "../core/archive-member.js";
import type { FileImportAdapter, FileImportContext, ImportFile } from "../core/file-import.js";
import { jsonEntries } from "../core/file-json.js";
import { recordFragment, sourceItemUrl } from "../core/slug.js";
import type { IntegrationMetadata } from "../core/types.js";
import { CLASSES, TextDocument } from "../core/vocab.js";
import { vocabMap } from "./vocab-map.js";

const ID = "chatgpt";

const metadata: IntegrationMetadata = {
  id: ID,
  name: "ChatGPT",
  tier: "C",
  authKind: "export-file",
  scopes: [],
  categories: ["documents"],
  whatYouGet: "Your conversations, saved as text documents in Documents.",
  requirements: [],
};

/** A single conversation flattened to a title + transcript. */
export interface FlatConversation {
  readonly title: string;
  readonly created?: Date;
  readonly transcript: string;
  readonly key: string;
  readonly sourceUrl?: string;
}

export const chatgptFileAdapter: FileImportAdapter = {
  vocabMap,
  metadata,
  paged: true,
  accept: ".zip,application/zip,.json,application/json",
  streaming: true,
  fileHint:
    "ChatGPT → Settings → Data controls → Export data. Select the emailed ZIP as it is, or the conversations.json inside it.",
  exportUrl: "https://chatgpt.com",

  async importFile(file: ImportFile, ctx: FileImportContext): Promise<void> {
    ctx.progress({ label: "Reading your conversations…", done: 0, total: 1 });

    const doc = ctx.resolve("documents/chatgpt-conversations.ttl");
    const store = new Store();
    let index = 0;
    for (const part of await conversationFiles(file)) {
      for await (const entry of jsonEntries(part, ["", "conversations"], [], ctx.skip)) {
        if (index >= ctx.maxRows) break;
        const conv = flattenConversation(entry.value);
        if (!conv) continue;
        index++;
        const frag = recordFragment(conv.title, conv.key);
        const td = new TextDocument(`${doc}#chat-${frag}`, store, DataFactory).mark();
        td.name = conv.title;
        td.text = conv.transcript;
        td.sourceUrl = conv.sourceUrl;
        if (conv.created) td.dateCreated = conv.created;
      }
    }

    ctx.progress({ label: "Saving to your pod…", done: 1, total: 1 });
    // Never empty an earlier import: a file with nothing in it is the wrong file.
    if (!store.size) return;
    await ctx.write({
      slug: "documents/chatgpt-conversations.ttl",
      category: "documents",
      forClass: CLASSES.TextDigitalDocument,
      dataset: store,
      // Another file (an earlier period, another profile) adds to what is stored.
      writeMode: "merge",
    });
  },
};

/** Exports of long histories split the conversations over several numbered files. */
export const isConversationsFile = (name: string): boolean =>
  /^conversations(?:-\d{1,6})?\.json$/.test(baseName(name));

/** The conversation files of an export ZIP in order, or the one extracted file itself. */
async function conversationFiles(file: ImportFile): Promise<ImportFile[]> {
  if (!isZipSignature(await leadingBytes(file, 4))) return [file];
  const entries = (await archiveFiles(file)).filter(({ name }) => isConversationsFile(name));
  if (!entries.length) throw new Error("That ZIP has no ChatGPT conversations in it.");
  return entries
    .sort((a, b) => a.name.localeCompare(b.name, "en"))
    .map((entry) => entryFile(file, entry));
}

// `unknown`-narrowing helpers keep the untrusted JSON fully typed-safe.
function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null;
}
function asString(v: unknown): string | undefined {
  return typeof v === "string" ? v : undefined;
}

/** Parse `conversations.json` into flattened conversations (bounded by `limit`). */
export function parseChatgptExport(
  text: string,
  limit = Number.POSITIVE_INFINITY,
): FlatConversation[] {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return [];
  }
  // The export is an array; some variants wrap it as { conversations: [...] }.
  const list = Array.isArray(data)
    ? data
    : isObject(data) && Array.isArray(data.conversations)
      ? data.conversations
      : [];

  const out: FlatConversation[] = [];
  for (const raw of list) {
    if (out.length >= limit) break;
    const conversation = flattenConversation(raw);
    if (!conversation) continue;
    out.push(conversation);
  }
  return out;
}

/** The existing export parser, shared by buffered callers and streaming input. */
function flattenConversation(raw: unknown): FlatConversation | undefined {
  // Some other list of things, not conversations.
  if (!isObject(raw) || !("title" in raw || "mapping" in raw)) return undefined;
  const title = asString(raw.title)?.trim() || "Untitled conversation";
  const id = asString(raw.id) ?? asString(raw.conversation_id);
  return {
    title,
    sourceUrl: sourceItemUrl("https://chatgpt.com/c/", id),
    created: numberToDate(raw.create_time),
    transcript: flattenMapping(raw.mapping),
    // Its place in the file says nothing in the next export: use what the conversation holds.
    key:
      id ?? `${title}|${numberToDate(raw.create_time)?.getTime() ?? flattenMapping(raw.mapping)}`,
  };
}

/** Walk the node map and join messages in create_time order as `Role: text`. */
function flattenMapping(mapping: unknown): string {
  if (!isObject(mapping)) return "";
  const lines: { t: number; line: string }[] = [];
  for (const node of Object.values(mapping)) {
    if (!isObject(node)) continue;
    const message = node.message;
    if (!isObject(message)) continue;
    const role = isObject(message.author) ? asString(message.author.role) : undefined;
    if (role === "system" || role === "tool") continue;
    const text = extractParts(message.content);
    if (!text) continue;
    const t = typeof message.create_time === "number" ? message.create_time : 0;
    lines.push({ t, line: `${role === "assistant" ? "ChatGPT" : "You"}: ${text}` });
  }
  lines.sort((a, b) => a.t - b.t);
  return lines.map((l) => l.line).join("\n\n");
}

/** Pull the textual parts out of a message `content` object. */
function extractParts(content: unknown): string {
  if (!isObject(content)) return "";
  const parts = content.parts;
  if (!Array.isArray(parts)) return "";
  return parts
    .map((p) =>
      typeof p === "string" ? p : isObject(p) && asString(p.text) ? asString(p.text) : "",
    )
    .filter(Boolean)
    .join("\n")
    .trim();
}

function numberToDate(v: unknown): Date | undefined {
  if (typeof v !== "number" || !Number.isFinite(v)) return undefined;
  // ChatGPT create_time is Unix seconds (float).
  const d = new Date(v * 1000);
  return Number.isNaN(d.getTime()) ? undefined : d;
}
