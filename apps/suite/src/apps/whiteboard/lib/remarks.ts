// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
/**
 * Comments by people who may read a board but not change it. The board's own file is not theirs to
 * write, so each comment is a small file in a folder beside the board, `<id>.comments/`, which they
 * may read and add to and no more. Whoever has the board open and may draw on it takes them into
 * the board; its owner then clears the files away.
 *
 * As in Docs, who a comment is by is what its writer says: the pod does not vouch for it.
 */
import { parseRdf } from "@jeswr/fetch-rdf";
import { refuseRedirects } from "@jeswr/guarded-fetch";
import { isDirectChild } from "@jeswr/solid-docs/layout";
import { StorageError, wacAllowOf } from "@jeswr/storage-client";
import { Container } from "@solid/object";
import { DataFactory } from "n3";
import { mapConcurrent } from "@/lib/parallel";
import { type CommentAuthor, commentAuthor } from "./comment-edits";
import {
  isRemoval,
  MAX_REMARK_BYTES,
  type Remark,
  readRemark,
  type VerifiedChanges,
} from "./comments";
import { boundedText } from "./drawing-io";

/** Other people fill this folder, so what is read from it is bounded. */
const MOST = 300;
const LONGEST_LIST = 4 * 1024 * 1024;

/** Where the comments of people who only view a board go. */
export const remarksOf = (descriptor: string) => descriptor.replace(/\.ttl$/, ".comments/");

/** What a look at the folder found. */
export interface Waiting {
  remarks: Remark[];
  /** Verified locally, never read from the file. */
  verified?: VerifiedChanges;
  /** Whether that is everything there is. */
  whole: boolean;
}
export class BoardRemarks {
  author: CommentAuthor | null = null;
  /** Only someone opening this board as a commenter needs a local signing key. */
  async prepareAuthor(webId: string) {
    this.author = await commentAuthor(this.folder, webId);
  }
  private readonly http: typeof fetch;
  /** What has been read, by file: a comment left here never changes. */
  private readonly read = new Map<string, { remark: Remark; etag: string | null } | null>();
  /** Where the next look begins, when there is too much for one. */
  private from = 0;
  constructor(
    readonly folder: string,
    transport: typeof fetch,
  ) {
    this.http = refuseRedirects(transport);
  }
  private async ask(url: string, init: RequestInit = {}) {
    const response = await this.http(url, { ...init, cache: "no-store" });
    if (response.ok) return response;
    void response.body?.cancel().catch(() => {});
    const code =
      response.status === 404 || response.status === 410
        ? "not-found"
        : response.status === 401 || response.status === 403
          ? "forbidden"
          : "invalid-response";
    throw new StorageError(code, { url, method: init.method ?? "GET", status: response.status });
  }
  /** Whether this person may add a comment. */
  async open(): Promise<boolean> {
    const ask = () => this.ask(this.folder, { method: "HEAD" });
    try {
      // Asked again when there is no answer: this is only looked at when the board is opened.
      const { headers } = await ask().catch((error) => {
        if (error instanceof StorageError && error.code !== "invalid-response") throw error;
        return ask();
      });
      const allow = wacAllowOf(headers);
      if (headers.has("wac-allow")) return !!allow && (allow.append || allow.write);
      return await this.try();
    } catch {
      return false;
    }
  }
  /**
   * For a server that says nothing of access, as Community Solid Server with ACP: adds nothing, on
   * a condition that is never met. Someone who may add is told so by the 412, and anyone else by
   * the refusal that comes before it.
   */
  private async try(): Promise<boolean> {
    const { status } = await this.http(this.folder, {
      method: "POST",
      headers: { "content-type": "text/plain", "if-match": `"none-${crypto.randomUUID()}"` },
      body: "",
      cache: "no-store",
    });
    return status === 412;
  }
  /** The comments waiting here, or null when nobody has been let in to leave any. */
  async list(): Promise<Waiting | null> {
    let urls: string[];
    try {
      const listing = await this.ask(this.folder, { headers: { accept: "text/turtle" } });
      const text = await boundedText(listing.body, this.folder, LONGEST_LIST);
      const dataset = await parseRdf(text, listing.headers.get("content-type"), {
        baseIRI: this.folder,
      });
      urls = [...new Container(this.folder, dataset, DataFactory).contains]
        .map(({ id }) => id)
        .filter((url) => isDirectChild(url, this.folder) && !/\.(?:acl|acr|meta)$/.test(url))
        .sort();
    } catch (error) {
      if (error instanceof StorageError && error.code === "not-found") return null;
      throw error;
    }
    const here = new Set(urls);
    for (const url of this.read.keys()) if (!here.has(url)) this.read.delete(url);
    // What is no comment takes no comment's place.
    urls = urls.filter((url) => this.read.get(url) !== null);
    let whole = urls.length <= MOST;
    if (!whole) {
      // Each look goes on from the last, so that none waits for ever behind others.
      this.from = this.from < urls.length ? this.from : 0;
      urls = urls.slice(this.from, this.from + MOST);
      this.from += MOST;
    }
    await mapConcurrent(
      urls.filter((url) => !this.read.has(url)),
      async (url) => {
        try {
          const { body, headers } = await this.ask(url);
          const remark = readRemark(
            nameOf(url),
            await boundedText(body, url, MAX_REMARK_BYTES, false),
          );
          this.read.set(url, remark && { remark, etag: headers.get("etag") });
        } catch (error) {
          if (error instanceof StorageError && error.code === "payload-too-large")
            return void this.read.set(url, null);
          // Read at the next look: one that is out of reach doesn't hide the others.
          whole = false;
        }
      },
    );
    return { remarks: urls.flatMap((url) => this.read.get(url)?.remark ?? []), whole };
  }
  /** Files excluded from comment processing. Their contents belong to the owner. */
  useless(): string[] {
    return [...this.read].filter(([, remark]) => !remark).map(([url]) => nameOf(url));
  }
  async post(remark: Remark): Promise<void> {
    const { place, begins, message, replaces } = remark;
    // Old readers can show a correction as a reply. They leave a removal
    // request for a newer reader without showing it as words someone wrote.
    // Signed replies keep their pin when an older client has already lost
    // the question. A current client still waits for the whole conversation.
    const reply = !begins && message.id.startsWith("wb1p.");
    const data = isRemoval(remark)
      ? { withdrawal: { place, replaces, message } }
      : {
          place,
          begins: begins || !!replaces || reply,
          message,
          replaces,
          ...(reply && { reply }),
        };
    await this.ask(this.folder, {
      method: "POST",
      headers: { "content-type": "application/json", slug: `${message.id.slice(-48)}.json` },
      body: JSON.stringify(data),
      keepalive: true,
    });
  }
  /** Takes everyone else's access away, by leaving the folder with only that of the boards folder. */
  async close(): Promise<void> {
    const rules = `${this.folder}.acl`;
    try {
      const { headers } = await this.ask(rules, { headers: { accept: "text/turtle" } });
      const etag = headers.get("etag");
      // A pod with ACP takes only the version that was read.
      await this.ask(rules, {
        method: "DELETE",
        ...(etag && !etag.startsWith("W/") && { headers: { "if-match": etag } }),
      });
    } catch {
      // There are none, or they stay with a folder that is about to be emptied.
    }
  }
  /** Clears away comments that are in the board now. One that stays is tried again another time. */
  async clear(names: readonly string[]): Promise<void> {
    await mapConcurrent(names, async (name) => {
      const url = `${this.folder}${name}`;
      const etag = this.read.get(url)?.etag;
      if (!etag || !/^"[^"]*"$/.test(etag)) return;
      await this.ask(url, { method: "DELETE", headers: { "if-match": etag } }).catch(() => {});
    });
  }
}
const nameOf = (url: string) => url.slice(url.lastIndexOf("/") + 1);
