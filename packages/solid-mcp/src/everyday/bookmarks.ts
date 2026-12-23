// AUTHORED-BY Claude Opus 5.6
/** Saved links, on the shared bookmark model and the Bookmarks app's folder. */
import { type BookmarkData, buildBookmark, parseBookmark } from "@jeswr/solid-bookmark";
import { z } from "zod";
import type { PodPort } from "../pod-port.js";
import { defineTool, type PodTool, READ_HINTS } from "../tool.js";
import { EverydayToolError } from "./error.js";
import { type AppReader, itemId, withAppReader } from "./reader.js";
import { ADD_HINTS, hintField, hintOf, jsonResult, limitField, truncatedField } from "./result.js";
import { block, fold, line, visible, words } from "./text.js";
import { ALLOW_SHARED, createDocument } from "./writer.js";

const FOLDER = "bookmarks/";

const bookmarkShape = z.object({
  id: z.string(),
  url: z.string(),
  title: z.string(),
  notes: z.string().optional(),
  tags: z.array(z.string()).optional(),
  saved: z.string().optional(),
  archived: z.boolean().optional(),
});

interface Saved {
  id: string;
  data: BookmarkData;
}
function describe({ id, data }: Saved): z.output<typeof bookmarkShape> {
  const tags = (data.tags ?? [])
    .map((tag) => line(tag, 100))
    .filter(Boolean)
    .slice(0, 50);
  return {
    id,
    url: line(data.url, 2000),
    title: line(data.title) || line(data.url),
    notes: block([data.description, data.notes].filter(Boolean).join("\n"), 500),
    tags: tags.length ? tags : undefined,
    saved: Number.isFinite(+(data.created ?? Number.NaN)) ? data.created?.toISOString() : undefined,
    archived: data.archived || undefined,
  };
}

async function readBookmarks(pod: PodPort, reader: AppReader): Promise<Saved[]> {
  const files = await reader.files(new URL(FOLDER, pod.root).href);
  const all = await reader.each(files, ({ url, dataset }) => {
    const data = parseBookmark(url, dataset);
    return data && { id: itemId(pod, url), data };
  });
  reader.requireSomeAccess();
  return all;
}

function webAddress(value: string): string {
  let url: URL | undefined;
  try {
    url = new URL(value.trim());
  } catch {
    // Reported below.
  }
  if (!url || !/^https?:$/.test(url.protocol))
    throw new EverydayToolError(
      'Give the whole web address, starting with https://, for example "https://example.org/page".',
    );
  if (url.username || url.password)
    throw new EverydayToolError(
      "That address contains a user name or password, so it was not saved. Remove it and try again.",
    );
  return url.href;
}

export function bookmarkTools(pod: PodPort, readOnly: boolean): PodTool[] {
  return [
    defineTool(
      {
        name: "bookmarks_list",
        aliases: [],
        title: "See saved links",
        readOnly: true,
        annotations: READ_HINTS,
        description:
          "List or search the links the person has saved, newest first. Give query to look for words in the title, address, notes or tags. It returns what was saved about each link, not the page itself.",
        inputSchema: z.object({
          query: z.string().max(200).optional().describe('Words to look for: "pasta recipe".'),
          tag: z.string().max(100).optional().describe("Only links with this tag."),
          limit: limitField(20, 100),
        }),
        outputSchema: z.object({
          bookmarks: z.array(bookmarkShape),
          truncated: truncatedField,
          hint: hintField,
        }),
        async handler({ query, tag, limit }) {
          const wanted = words(query ?? "");
          return withAppReader(pod, async (reader) => {
            const found = (await readBookmarks(pod, reader))
              .filter(({ data }) => {
                const tags = (data.tags ?? []).map(fold);
                const text = fold(
                  [data.title, data.url, data.description, data.notes].join(" "),
                ).concat(" ", tags.join(" "));
                return (
                  (!tag || tags.includes(fold(tag))) && wanted.every((word) => text.includes(word))
                );
              })
              .sort((a, b) => +(b.data.created ?? 0) - +(a.data.created ?? 0));
            const more = Math.max(0, found.length - limit);
            return jsonResult({
              bookmarks: found.slice(0, limit).map(describe),
              truncated: more > 0 || reader.partial,
              hint: hintOf(
                more > 0 &&
                  `${more} more are not shown. Narrow with query or tag, or raise limit (up to 100).`,
                ...reader.hints(),
              ),
            });
          });
        },
      },
      readOnly,
    ),
    defineTool(
      {
        name: "bookmarks_add",
        aliases: [],
        title: "Save a link",
        readOnly: false,
        annotations: {
          ...ADD_HINTS,
          readOnlyHint: false,
          idempotentHint: true,
          destructiveHint: false,
        },
        description:
          "Save a web address in the person's Bookmarks app. If it is already saved, nothing changes and the saved one is returned. The page is not opened, so give a title if you know it.",
        inputSchema: z.object({
          url: z.string().min(1).max(2000).describe("The whole address, starting with https://."),
          title: z.string().trim().min(1).max(500).optional(),
          notes: z.string().max(10_000).optional().describe("Why it is worth keeping."),
          tags: z.array(z.string().trim().min(1).max(100)).max(20).optional(),
          allowShared: z.boolean().optional().describe(ALLOW_SHARED),
        }),
        outputSchema: z.object({
          bookmark: bookmarkShape,
          alreadySaved: z.boolean(),
          hint: hintField,
        }),
        async handler({ url: address, title, notes, tags, allowShared }) {
          const target = webAddress(address);
          const { existing, unchecked } = await withAppReader(pod, async (reader) => {
            const saved = await readBookmarks(pod, reader);
            const same = saved.find(({ data }) => {
              try {
                return new URL(data.url).href === target;
              } catch {
                return false;
              }
            });
            // A second copy does little harm, and refusing would leave no way to save the link.
            return { existing: same, unchecked: reader.partial && reader.hints() };
          });
          if (existing) return jsonResult({ bookmark: describe(existing), alreadySaved: true });
          const url = new URL(`${FOLDER}${crypto.randomUUID()}.ttl`, pod.root).href;
          const data: BookmarkData = {
            url: target,
            title: line(title, 500) || new URL(target).hostname,
            created: new Date(),
            ...(notes?.trim() ? { notes: visible(notes).trim() } : {}),
            ...(tags?.length ? { tags: [...new Set(tags.map((tag) => line(tag, 100)))] } : {}),
          };
          await createDocument(pod, url, buildBookmark(url, data), {
            place: "the Bookmarks app",
            app: "Bookmarks",
            listTool: "bookmarks_list",
            allowShared,
          });
          return jsonResult({
            bookmark: describe({ id: itemId(pod, url), data }),
            alreadySaved: false,
            hint: hintOf(
              unchecked &&
                "Not every saved link was checked first, so this one may already be saved.",
              ...(unchecked || []),
            ),
          });
        },
      },
      readOnly,
    ),
  ];
}
