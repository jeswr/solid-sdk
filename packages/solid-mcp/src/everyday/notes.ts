// AUTHORED-BY Claude Opus 5.6
/** Notes and documents: the same document model, kept in the two apps' own folders. */
import {
  buildDocument,
  DocumentDoc,
  documentSubject,
  isDirectChild,
  LEGACY_DOCS_SLUG,
  type PodDocument,
  parseDocument,
  toSlug,
} from "@jeswr/solid-docs";
import { NS } from "@jeswr/suite-vocab";
import { DataFactory, type Store } from "n3";
import { z } from "zod";
import { MemoryNode } from "../memory-context.js";
import type { PodPort } from "../pod-port.js";
import { defineTool, type PodTool, READ_HINTS } from "../tool.js";
import { EverydayToolError } from "./error.js";
import { type AppDocument, itemId, itemUrl, withAppReader } from "./reader.js";
import { ADD_HINTS, hintField, hintOf, jsonResult, limitField, truncatedField } from "./result.js";
import { cut, excerpt, fold, htmlToText, line, textToNoteHtml, visible, words } from "./text.js";
import { ALLOW_SHARED, createDocument } from "./writer.js";

export const KEYWORDS = `${NS.SCHEMA}keywords`;
/** Characters of a note returned at a time. */
const PAGE = 50_000;

type Kind = "note" | "document";
interface Folder {
  path: string;
  kind: Kind;
  archived: boolean;
}
/** The bin (`notes/.trash/`) is left out: the person threw those away. */
const FOLDERS: readonly Folder[] = [
  { path: "notes/", kind: "note", archived: false },
  { path: "notes/archive/", kind: "note", archived: true },
  { path: "docs/", kind: "document", archived: false },
  { path: LEGACY_DOCS_SLUG, kind: "document", archived: false },
];
export const folderOf = (pod: PodPort, url: string) =>
  FOLDERS.find((folder) => isDirectChild(url, new URL(folder.path, pod.root).href));

export function labels(dataset: Store, url: string): string[] {
  return [...new MemoryNode(documentSubject(url), dataset, DataFactory).terms(KEYWORDS)]
    .flatMap((term) => (term.termType === "Literal" ? [line(term.value, 100)] : []))
    .filter(Boolean)
    .slice(0, 50);
}

/** Undefined when the body is in a format that has no readable text, such as an editor's JSON. */
function bodyText(document: PodDocument): string | undefined {
  const format = document.format.split(";")[0]?.trim().toLowerCase();
  if (format === "text/html") return htmlToText(document.body);
  return format?.startsWith("text/") ? visible(document.body).trim() : undefined;
}

export interface Read {
  url: string;
  folder: Folder;
  data: PodDocument;
  labels: string[];
  text: string | undefined;
}
export function read(pod: PodPort, { url, dataset }: AppDocument): Read | undefined {
  const folder = folderOf(pod, url);
  const data = folder && parseDocument(url, dataset);
  return data && { url, folder, data, labels: labels(dataset, url), text: bodyText(data) };
}

export const noteFields = {
  id: z.string(),
  title: z.string(),
  kind: z.enum(["note", "document"]).describe("From the Notes app, or the Docs app."),
  labels: z.array(z.string()).optional(),
  modified: z.string().optional(),
  archived: z.boolean().optional(),
};
export function describe(pod: PodPort, note: Read) {
  return {
    id: itemId(pod, note.url),
    title: line(note.data.title) || "(untitled)",
    kind: note.folder.kind,
    labels: note.labels.length ? note.labels : undefined,
    modified: note.data.modified,
    archived: note.folder.archived || undefined,
  };
}

export function noteTools(pod: PodPort, readOnly: boolean): PodTool[] {
  return [
    defineTool(
      {
        name: "notes_search",
        aliases: [],
        title: "Find notes and documents",
        readOnly: true,
        annotations: READ_HINTS,
        description:
          "Find the person's notes and written documents by the words in their title, text or labels; every word must appear. Without query, lists the most recently changed. Returns a short excerpt: use notes_read with the id for the whole text. Journal entries, files and health data are not searched.",
        inputSchema: z.object({
          query: z.string().max(200).optional().describe('Words to look for: "launch plan".'),
          kind: z
            .enum(["any", "note", "document"])
            .default("any")
            .describe("Only notes, or only documents."),
          limit: limitField(10, 50),
        }),
        outputSchema: z.object({
          results: z.array(z.object({ ...noteFields, excerpt: z.string().optional() })),
          truncated: truncatedField,
          hint: hintField,
        }),
        async handler({ query, kind, limit }) {
          const wanted = words(query ?? "");
          return withAppReader(pod, async (reader) => {
            const files = await Promise.all(
              FOLDERS.filter((folder) => kind === "any" || folder.kind === kind).map((folder) =>
                reader.files(new URL(folder.path, pod.root).href),
              ),
            );
            const all = await reader.each(files.flat(), (document) => read(pod, document));
            reader.requireSomeAccess();
            const found = all
              .flatMap((note) => {
                const heading = fold(`${note.data.title} ${note.labels.join(" ")}`);
                const inHeading = wanted.every((word) => heading.includes(word));
                if (!inHeading) {
                  const text = `${heading} ${fold(note.text ?? "")}`;
                  if (!wanted.every((word) => text.includes(word))) return [];
                }
                return [{ note, rank: inHeading ? 0 : 1 }];
              })
              .sort(
                (a, b) =>
                  a.rank - b.rank ||
                  (b.note.data.modified ?? "").localeCompare(a.note.data.modified ?? ""),
              );
            const more = Math.max(0, found.length - limit);
            return jsonResult({
              results: found.slice(0, limit).map(({ note }) => ({
                ...describe(pod, note),
                excerpt: note.text ? excerpt(note.text, wanted) : undefined,
              })),
              truncated: more > 0 || reader.partial,
              hint: hintOf(
                more > 0 &&
                  `${more} more match. Add a word to narrow it, or raise limit (up to 50).`,
                ...reader.hints(),
                !found.length &&
                  !reader.partial &&
                  (wanted.length > 1
                    ? "Nothing contains all of those words. Try fewer or different ones."
                    : "Nothing found."),
              ),
            });
          });
        },
      },
      readOnly,
    ),
    defineTool(
      {
        name: "notes_read",
        aliases: [],
        title: "Read a note or document",
        readOnly: true,
        annotations: READ_HINTS,
        description:
          "Read the text of one note or document found with notes_search. Checklists come back as lines starting - [ ] or - [x]. A long text comes in parts: if truncated is true, call again with offset set to nextOffset.",
        inputSchema: z.object({
          id: z.string().max(2000).describe("The id from notes_search."),
          offset: z.number().int().min(0).default(0).describe("Where to continue a long text."),
        }),
        outputSchema: z.object({
          ...noteFields,
          created: z.string().optional(),
          text: z.string(),
          truncated: z.boolean(),
          nextOffset: z.number().optional(),
          hint: hintField,
        }),
        async handler({ id, offset }) {
          const url = itemUrl(pod, id, "notes_search");
          if (!folderOf(pod, url))
            throw new EverydayToolError(
              "That id is not a note or document. Use an id from notes_search.",
            );
          const note = await withAppReader(pod, async (reader) => {
            const document = await reader.document(url);
            return document && read(pod, document);
          });
          if (!note)
            throw new EverydayToolError(
              "There is no such note any more. Use notes_search to find its current id.",
            );
          const text = note.text ?? "";
          if (offset > 0 && offset >= text.length)
            throw new EverydayToolError(
              `The text ends at ${text.length} characters. Call again with a smaller offset.`,
            );
          const rest = text.slice(offset);
          const end = rest.length > PAGE ? cut(rest, PAGE).length - 1 : rest.length;
          const more = end < rest.length;
          return jsonResult({
            ...describe(pod, note),
            created: note.data.created,
            text: rest.slice(0, end),
            truncated: more,
            nextOffset: more ? offset + end : undefined,
            hint: hintOf(
              note.text === undefined &&
                "This document is in a format whose text can't be shown here. The person can open it in the app.",
            ),
          });
        },
      },
      readOnly,
    ),
    defineTool(
      {
        name: "notes_add",
        aliases: [],
        title: "Write a new note",
        readOnly: false,
        annotations: ADD_HINTS,
        description:
          'Save a new note in the person\'s Notes app. text is plain text: a new line starts a new paragraph, and lines starting "- [ ] " become a checklist. It always makes a new note: to add to or change one that is there, use notes_update. For something to do, or an item on a list, use tasks_add.',
        inputSchema: z.object({
          title: z.string().trim().min(1).max(200),
          text: z.string().max(100_000).default(""),
          labels: z.array(z.string().trim().min(1).max(100)).max(20).optional(),
          allowShared: z.boolean().optional().describe(ALLOW_SHARED),
        }),
        outputSchema: z.object({ added: z.object(noteFields) }),
        async handler({ title, text, labels: added, allowShared }) {
          const key = crypto.randomUUID();
          const url = new URL(
            `notes/${toSlug(title) || "note"}-${key.replaceAll("-", "").slice(0, 12)}.ttl`,
            pod.root,
          ).href;
          const dataset = buildDocument(url, {
            title: visible(title),
            body: textToNoteHtml(text),
            creator: pod.webId || undefined,
            instanceId: key,
          });
          const subject = documentSubject(url);
          new DocumentDoc(subject, dataset, DataFactory).types.add(
            `${NS.SCHEMA}TextDigitalDocument`,
          );
          const keywords = new MemoryNode(subject, dataset, DataFactory).terms(KEYWORDS);
          for (const label of new Set(added)) keywords.add(DataFactory.literal(visible(label)));
          await createDocument(pod, url, dataset, {
            place: "the Notes app",
            app: "Notes",
            listTool: "notes_search",
            allowShared,
          });
          const note = read(pod, { url, dataset });
          return jsonResult({ added: note && describe(pod, note) });
        },
      },
      readOnly,
    ),
  ];
}
