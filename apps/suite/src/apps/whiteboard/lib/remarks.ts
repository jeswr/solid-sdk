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
import { type Remark, readRemark } from "./comments";

/** Other people fill this folder, so what is read from it is bounded. */
const MOST = 300;
const LONGEST = 64 * 1024;

/** Where the comments of people who only view a board go. */
export const remarksOf = (descriptor: string) => descriptor.replace(/\.ttl$/, ".comments/");

export class BoardRemarks {
  private readonly http: typeof fetch;
  /** What has been read, by file: a comment left here never changes. */
  private readonly read = new Map<string, Remark | null>();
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
    try {
      const allow = wacAllowOf((await this.ask(this.folder, { method: "HEAD" })).headers);
      return !!allow && (allow.append || allow.write);
    } catch {
      return false;
    }
  }
  /** The comments waiting here, or null when nobody has been let in to leave any. */
  async list(): Promise<Remark[] | null> {
    let urls: string[];
    try {
      const listing = await this.ask(this.folder, { headers: { accept: "text/turtle" } });
      const dataset = await parseRdf(await listing.text(), listing.headers.get("content-type"), {
        baseIRI: this.folder,
      });
      urls = [...new Container(this.folder, dataset, DataFactory).contains]
        .map(({ id }) => id)
        .filter((url) => isDirectChild(url, this.folder) && !/\.(?:acl|acr|meta)$/.test(url))
        .sort()
        .slice(0, MOST);
    } catch (error) {
      if (error instanceof StorageError && error.code === "not-found") return null;
      throw error;
    }
    let missed = false;
    for (const url of this.read.keys()) if (!urls.includes(url)) this.read.delete(url);
    await mapConcurrent(
      urls.filter((url) => !this.read.has(url)),
      async (url) => {
        try {
          const text = await (await this.ask(url)).text();
          this.read.set(url, text.length > LONGEST ? null : readRemark(nameOf(url), text));
        } catch {
          // Read at the next look: one that is out of reach doesn't hide the others.
          missed = true;
        }
      },
    );
    const found = urls.flatMap((url) => this.read.get(url) ?? []);
    // An answer must not pass for one to a deleted comment while its comment is still to be read.
    return missed ? found.filter(({ begins }) => begins) : found;
  }
  async post(remark: Remark): Promise<void> {
    await this.ask(this.folder, {
      method: "POST",
      headers: { "content-type": "application/json", slug: `${remark.message.id}.json` },
      body: JSON.stringify({
        place: remark.place,
        begins: remark.begins,
        message: remark.message,
      }),
      keepalive: true,
    });
  }
  /** Clears away comments that are in the board now. One that stays is tried again another time. */
  async clear(names: readonly string[]): Promise<void> {
    await mapConcurrent(names, (name) =>
      this.ask(new URL(name, this.folder).href, { method: "DELETE" }).then(
        () => {},
        () => {},
      ),
    );
  }
}
const nameOf = (url: string) => url.slice(url.lastIndexOf("/") + 1);
