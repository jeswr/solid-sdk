// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Codex GPT-6.1-Sol
import { RdfFetchError } from "@jeswr/fetch-rdf";
import { isDirectChild } from "@jeswr/solid-docs/layout";
import { wacAllowOf } from "@jeswr/storage-client";
import { Container } from "@solid/object";
import { DataFactory, Store } from "n3";
import { containerExists } from "@/lib/existing-container";
import { ResourceWriteError } from "./errors";
import { createRdfChild, deleteRdf, readRdf, writeRdf } from "./rdf-io";

export type { CommentAnchor, CommentThread, DocumentComment } from "@jeswr/solid-docs/comments";

import {
  buildComment,
  type CommentAnchor,
  type CommentThread,
  type DocumentComment,
  readComment,
  setCommentAnchor,
  setCommentResolution,
  setCommentText,
} from "@jeswr/solid-docs/comments";

const CHANGED = "This comment changed; try again.";
const changed = () => new Error(CHANGED);
/** Whether a change was refused because the comment is no longer the version that was shown. */
export const commentChanged = (error: unknown) => commentError(error) === CHANGED;
/** One Web Annotation per direct Turtle child; all mutations retain validators. */
export class DocumentCommentStore {
  constructor(
    readonly container: string,
    readonly document: string,
    private readonly http: typeof fetch,
    private readonly owner?: (actor: string) => Promise<boolean>,
  ) {}
  private location(url: string) {
    if (!isDirectChild(url, this.container) || !url.endsWith(".ttl"))
      throw new Error("Invalid comment location");
  }
  private async read(url: string) {
    this.location(url);
    const result = await readRdf(url, this.http);
    return {
      ...result,
      comment: readComment(url, result.dataset, result.etag),
    };
  }
  async list(
    position: (comment: DocumentComment) => number | undefined = () => undefined,
    reportAccess?: (canPost: boolean | undefined) => void,
  ): Promise<CommentThread[]> {
    let listing: Awaited<ReturnType<typeof readRdf>>;
    try {
      listing = await readRdf(this.container, this.http);
    } catch (error) {
      if (error instanceof RdfFetchError && error.status === 404) return [];
      throw error;
    }
    if (reportAccess) {
      // CSS with ACP sends no WAC-Allow. A successful read without a header
      // lets someone try to post. It never proves a grant. Don't probe a
      // folder with a write: that could leave a stray comment behind.
      const { headers } = listing.response;
      const allow = wacAllowOf(headers);
      reportAccess(headers.has("wac-allow") ? !!(allow?.append || allow?.write) : undefined);
    }
    const entries: DocumentComment[] = [];
    for (const child of new Container(this.container, listing.dataset, DataFactory).contains) {
      const url = child.id;
      if (!isDirectChild(url, this.container) || !url.endsWith(".ttl")) continue;
      try {
        const { comment } = await this.read(url);
        if (
          comment.kind === "root"
            ? comment.target === this.document
            : isDirectChild(comment.target, this.container)
        )
          entries.push(comment);
      } catch {
        /* Isolate malformed, inaccessible and disappearing children. */
      }
    }
    return entries
      .filter((entry) => entry.kind === "root")
      .map((root) => ({
        root,
        replies: entries
          .filter((entry) => entry.kind === "reply" && entry.target === root.url)
          .sort((a, b) => a.created.localeCompare(b.created) || a.url.localeCompare(b.url)),
      }))
      .sort(
        (a, b) =>
          (position(a.root) ?? Number.MAX_SAFE_INTEGER) -
            (position(b.root) ?? Number.MAX_SAFE_INTEGER) ||
          a.root.created.localeCompare(b.root.created) ||
          a.root.url.localeCompare(b.root.url),
      );
  }
  async create(
    text: string,
    creator: string,
    anchor: CommentAnchor,
    now = new Date(),
    mentions?: readonly string[],
  ) {
    return this.publish(text, creator, this.document, anchor, now, mentions);
  }
  async reply(
    root: DocumentComment,
    text: string,
    creator: string,
    now = new Date(),
    mentions?: readonly string[],
  ) {
    const current = (await this.read(root.url)).comment;
    if (current.kind !== "root" || current.target !== this.document)
      throw new Error("Invalid reply target");
    if (root.creator !== current.creator || root.created !== current.created) throw changed();
    return this.publish(text, creator, root.url, undefined, now, mentions);
  }
  private async publish(
    text: string,
    creator: string,
    target: string,
    anchor: CommentAnchor | undefined,
    now: Date,
    mentions?: readonly string[],
  ) {
    if (!text.trim()) throw new Error("Enter a comment.");
    const permission = await this.http(this.container, {
      method: "HEAD",
      cache: "no-store",
      redirect: "error",
    });
    const allow = wacAllowOf(permission.headers);
    // Someone who may add comments but not list them is refused here without a word about it, so
    // only a stated lack of both rights ends the attempt. Otherwise the POST has the answer.
    if (allow && !allow.write && !allow.append)
      throw new ResourceWriteError(this.container, permission.ok ? 403 : permission.status);
    const people = [...new Set(mentions)];
    if (
      people.length > 20 ||
      people.some((webId) => {
        try {
          const url = new URL(webId);
          return (
            !["https:", "http:"].includes(url.protocol) ||
            url.username ||
            url.password ||
            webId.length > 2048
          );
        } catch {
          return true;
        }
      })
    )
      throw new Error("Choose up to 20 people with valid WebIDs.");
    const slug = `${crypto.randomUUID()}.ttl`;
    const comment: DocumentComment = {
      url: `${this.container}${slug}`,
      etag: null,
      text: text.trim(),
      creator,
      created: now.toISOString(),
      target,
      kind: anchor ? "root" : "reply",
      anchor,
      resolved: false,
      ...(people.length ? { mentions: people } : {}),
    };
    const dataset = buildComment(comment);
    // POST needs only Append on the comments container; commenters cannot PUT-create.
    // A missing container (the first comment) is created by PUT, which needs Write.
    const create = async () => {
      try {
        return await createRdfChild(this.container, slug, dataset, this.http);
      } catch (error) {
        if (error instanceof ResourceWriteError && error.status < 500) throw error;
        if (error instanceof Error && error.name === "AbortError") throw error;
        // The server can store a post and lose its answer. Only the exact annotation
        // at this post's freshly chosen address can confirm it. Never repeat a POST.
        const found = await this.read(comment.url).catch(() => undefined);
        if (!found || !dataset.equals(found.dataset)) throw error;
        return { etag: found.etag };
      }
    };
    const { etag } = await create().catch(async (error: unknown) => {
      if (!(error instanceof ResourceWriteError && error.status === 404)) throw error;
      await writeRdf(this.container, new Store(), { fetchImpl: this.http, createOnly: true }).catch(
        (failure: unknown) => {
          // Another client created it first.
          if (!(failure instanceof ResourceWriteError && containerExists(failure))) throw failure;
        },
      );
      return create();
    });
    return { ...comment, etag };
  }
  async setResolved(
    root: DocumentComment,
    resolved: boolean,
    actor: string,
    now = new Date(),
  ): Promise<void> {
    const attempt = async () => {
      const { dataset, etag, comment } = await this.read(root.url);
      if (comment.kind !== "root" || comment.target !== this.document)
        throw new Error("Invalid comment target");
      setCommentResolution(root.url, dataset, resolved, actor, now);
      await writeRdf(root.url, dataset, { fetchImpl: this.http, etag });
    };
    try {
      await attempt();
    } catch (error) {
      if (!(error instanceof ResourceWriteError && error.status === 412)) throw error;
      try {
        await attempt();
      } catch (retry) {
        if (retry instanceof ResourceWriteError && retry.status === 412) throw changed();
        throw retry;
      }
    }
  }
  private own(comment: DocumentComment, actor: string) {
    if (comment.creator !== actor)
      throw new Error("You can only edit or delete your own comments.");
  }
  async refreshAnchor(entry: DocumentComment, anchor: CommentAnchor, actor: string) {
    const { dataset, comment, etag } = await this.read(entry.url);
    this.own(comment, actor);
    if (!etag || etag !== entry.etag || comment.kind !== "root" || comment.target !== this.document)
      throw changed();
    setCommentAnchor(entry.url, dataset, anchor);
    await writeRdf(entry.url, dataset, { fetchImpl: this.http, etag });
  }
  async edit(entry: DocumentComment, text: string, actor: string) {
    const { dataset, comment } = await this.read(entry.url);
    this.own(comment, actor);
    if (!text.trim()) throw new Error("Enter a comment.");
    setCommentText(entry.url, dataset, text.trim());
    await writeRdf(entry.url, dataset, { fetchImpl: this.http, etag: entry.etag });
  }
  private async remove(entry: DocumentComment) {
    this.location(entry.url);
    await deleteRdf(entry.url, this.http, entry.etag);
  }
  async delete(entry: DocumentComment, actor: string) {
    const { comment, dataset } = await this.read(entry.url);
    if (comment.creator !== actor && !(await this.owner?.(actor))) this.own(comment, actor);
    if (comment.etag !== entry.etag) throw changed();
    const thread =
      comment.kind === "root"
        ? (await this.list()).find(({ root }) => root.url === entry.url)
        : undefined;
    if (thread?.replies.length) {
      setCommentText(entry.url, dataset, "[Comment deleted]", new Date(), []);
      await writeRdf(entry.url, dataset, { fetchImpl: this.http, etag: entry.etag });
      return "tombstone";
    }
    await this.remove(entry);
    return "removed";
  }
}
/** Whether the comment is no longer there. */
export const commentGone = (error: unknown) =>
  error instanceof Error && "status" in error && (error.status === 404 || error.status === 410);
export function commentError(error: unknown): string {
  if (error instanceof Error && "status" in error) {
    if (error.status === 401 || error.status === 403)
      return "You don't have permission to comment on this document.";
    if (error.status === 412) return CHANGED;
  }
  return error instanceof Error
    ? error.message
    : "Couldn't load comments. Try again when connected.";
}
/** Why the comments can't be shown, which says nothing about whether one may be added. */
export function commentsLoadError(error: unknown): string {
  return error instanceof Error && "status" in error && error.status === 403
    ? "You can't see this document's comments. Ask its owner to share it with you again."
    : commentError(error);
}
export function commentDisabledReason(saved: boolean, online: boolean): string | undefined {
  if (!saved) return "Save this document to your pod before commenting.";
  if (!online) return "Reconnect to comment on this document.";
  return undefined;
}
