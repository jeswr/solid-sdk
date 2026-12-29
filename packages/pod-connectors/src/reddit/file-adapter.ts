// AUTHORED-BY Claude Opus 5.6
/**
 * Reddit data export → Social & interests.
 *
 * The ZIP from reddit.com/settings/data-request holds many CSV files. Three describe what the
 * person chose to keep, and only those are read:
 *
 *   saved_posts.csv            `id,permalink`
 *   saved_comments.csv         `id,permalink`
 *   subscribed_subreddits.csv  `subreddit`
 *
 * They become the same records, at the same addresses, as the live Reddit import writes. The
 * export has no titles, so a title is read from the link's readable part, and a title or date
 * that an earlier live import stored is kept. Everything else in the archive (messages, votes,
 * IP addresses, linked accounts) is never opened. An export extends what is stored and never
 * removes a post: Reddit lists only what is saved on the day it was made.
 */
import { DataFactory, Store } from "n3";
import {
  archiveFiles,
  baseName,
  entryFile,
  isZipSignature,
  leadingBytes,
} from "../core/archive-member.js";
import { cappedText, MAX_TITLE_CHARS } from "../core/export-fields.js";
import type { FileImportAdapter, FileImportOutcome, ImportFile } from "../core/file-import.js";
import { csvRows } from "../core/file-stream.js";
import { CLASSES, Group, SocialMediaPosting } from "../core/vocab.js";
import { vocabMap } from "./vocab-map.js";

const SAVED_SLUG = "social/saved-posts.ttl";
const COMMUNITIES_SLUG = "social/communities.ttl";
/** The files read from an export ZIP. */
const FILES = new Set(["saved_posts.csv", "saved_comments.csv", "subscribed_subreddits.csv"]);
/** Other files of the export with the same `id,permalink` columns, which are not saved items. */
const NOT_SAVED =
  /^(?:hidden_posts|post_votes|comment_votes|posts|comments|moderated_subreddits|approved_submitter_subreddits)\b/i;
/** Reddit's own names for files with the same columns that list something else. */
export const isOtherRedditFile = (name: string): boolean => NOT_SAVED.test(baseName(name));

export const isRedditExportFile = (name: string): boolean =>
  /^(?:[^/]+\/)?[^/]+$/.test(name) && FILES.has(baseName(name));

export const redditFileAdapter: FileImportAdapter = {
  vocabMap,
  metadata: {
    id: "reddit",
    name: "Reddit",
    tier: "A",
    authKind: "export-file",
    scopes: [],
    categories: ["social"],
    whatYouGet: "The posts and comments you saved, and the communities you joined.",
    requirements: [],
  },
  paged: true,
  accept: ".zip,application/zip,.csv,text/csv",
  streaming: true,
  fileHint:
    "Request a copy of your data at reddit.com/settings/data-request. Select the ZIP Reddit sends you, or saved_posts.csv, saved_comments.csv or subscribed_subreddits.csv from inside it.",
  exportUrl: "https://www.reddit.com/settings/data-request",

  async importFile(file, ctx): Promise<FileImportOutcome> {
    ctx.progress({ label: "Reading your saved posts…", done: 0, total: 1 });
    const savedDoc = ctx.resolve(SAVED_SLUG);
    const groupsDoc = ctx.resolve(COMMUNITIES_SLUG);
    const saved = new Store();
    const groups = new Store();
    const earlierSaved = (await ctx.read(SAVED_SLUG)) ?? new Store();
    const earlierGroups = (await ctx.read(COMMUNITIES_SLUG)) ?? new Store();
    const warnings = new Set<string>();
    let rows = 0;
    for (const source of await redditFiles(file)) {
      for await (const row of csvRows(source, ctx.skip)) {
        ctx.signal?.throwIfAborted();
        if (rows >= ctx.maxRows) {
          warnings.add(`Only the first ${ctx.maxRows} records were added.`);
          break;
        }
        rows++;
        if (row.permalink !== undefined) {
          const link = savedLink(row.permalink);
          if (!link) {
            ctx.skip();
            continue;
          }
          const subject = `${savedDoc}#${link.kind}-${link.id}`;
          const before = new SocialMediaPosting(subject, earlierSaved, DataFactory);
          const post = new SocialMediaPosting(subject, saved, DataFactory).mark();
          post.headline = before.headline ?? link.title;
          post.identifier = `${link.kind === "post" ? "t3" : "t1"}_${link.id}`;
          post.isPartOf = link.community;
          post.sourceUrl = link.url;
          post.datePublished = before.datePublished;
        } else {
          const name = row.subreddit?.replace(/^\/?r\//, "");
          if (!name || !/^\w{1,50}$/.test(name)) {
            ctx.skip();
            continue;
          }
          const subject = `${groupsDoc}#sub-${name}`;
          const before = new Group(subject, earlierGroups, DataFactory);
          const group = new Group(subject, groups, DataFactory).mark();
          group.name = before.name ?? name;
          group.identifier = name;
          group.description = before.description;
          group.sourceUrl = `https://www.reddit.com/r/${name}/`;
        }
      }
    }
    ctx.progress({ label: "Saving to your pod…", done: 1, total: 1 });
    if (saved.size)
      await ctx.write({
        slug: SAVED_SLUG,
        category: "social",
        forClass: CLASSES.SocialMediaPosting,
        dataset: saved,
        writeMode: "merge",
      });
    if (groups.size)
      await ctx.write({
        slug: COMMUNITIES_SLUG,
        category: "social",
        forClass: CLASSES.Group,
        dataset: groups,
        writeMode: "merge",
      });
    return { warnings: [...warnings] };
  },
};

async function redditFiles(file: ImportFile): Promise<ImportFile[]> {
  if (!isZipSignature(await leadingBytes(file, 4))) {
    if (isOtherRedditFile(file.name))
      throw new Error("That Reddit file lists votes or other activity, not what you saved.");
    return [file];
  }
  const entries = (await archiveFiles(file)).filter(({ name }) => isRedditExportFile(name));
  if (!entries.length) throw new Error("That ZIP has no saved Reddit posts or communities in it.");
  return entries.map((entry) => entryFile(file, entry));
}

interface SavedLink {
  kind: "post" | "comment";
  id: string;
  title: string;
  community: string;
  url: string;
}

/** `https://www.reddit.com/r/<community>/comments/<post>/<title_words>/[<comment>/]` */
export function savedLink(permalink: string): SavedLink | undefined {
  const match = permalink.match(
    /^(?:https:\/\/(?:www\.|old\.)?reddit\.com)?\/(r|user|u)\/([\w-]{1,50})\/comments\/([a-z0-9]{1,13})(?:\/([^/?#]{0,500})(?:\/([a-z0-9]{1,13}))?)?\/?$/i,
  );
  if (!match) return undefined;
  const [, scope = "", community = "", post = "", slug = "", comment] = match;
  let words = slug;
  try {
    words = decodeURIComponent(slug);
  } catch {
    /* Not percent-encoded text: use it as it stands. */
  }
  words = words.replace(/_+/g, " ").trim();
  const title =
    cappedText(words.charAt(0).toUpperCase() + words.slice(1), MAX_TITLE_CHARS) ??
    `Post in ${community}`;
  const root = `https://www.reddit.com/${scope.toLowerCase()}/${community}/comments/${post}`;
  return {
    kind: comment ? "comment" : "post",
    id: (comment ?? post).toLowerCase(),
    title: comment ? `Comment on “${title}”` : title,
    community: `${scope.toLowerCase() === "r" ? "r" : "u"}/${community}`,
    url: comment ? `${root}/_/${comment}/` : `${root}/`,
  };
}
