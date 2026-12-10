// AUTHORED-BY GPT 6.2 Astra (Codex)
import { type CreateOptions, isAuxiliaryResource, type StorageClient } from "@jeswr/storage-client";
import { isExactChildUrl } from "@jeswr/storage-client/helpers";
import { fail, isStorageCode, MediaFailure, toError } from "./errors.js";
import { isInsideLibrary } from "./scope.js";

export const conflict = () => fail("conflict", "description-mismatch");
export function validator(value: unknown): string {
  if (typeof value !== "string" || !/^"[!#-~\x80-\xff]*"$/u.test(value))
    throw fail("failed", "no-validator");
  return value;
}
export function safeResource(root: string, url: string): boolean {
  return isInsideLibrary(root, url) && new URL(url).href === url && !isAuxiliaryResource(url);
}

export async function missing<T>(op: Promise<T>): Promise<T | undefined> {
  try {
    return await op;
  } catch (cause) {
    if (isStorageCode(cause, "not-found")) return undefined;
    throw cause;
  }
}

const prefix = "project-document-store/";
const related = "related";

/** LWS Slug is advisory. Publish an assigned ID under a logical name by CAS on the parent's
 * linkset. Only direct members can resolve, even if the linkset has been edited elsewhere. */
export class ProjectDirectory {
  constructor(
    readonly storage: StorageClient,
    readonly parent: string,
    readonly signal?: AbortSignal,
  ) {}

  private async bindings(damaged?: Set<string>) {
    const meta = await this.storage.metadata(this.parent, { signal: this.signal });
    const names = new Map<string, string>();
    const urls = new Map<string, string>();
    for (const link of meta.links.get(this.parent)?.get(related) ?? []) {
      const title = link.params.title;
      if (!title?.startsWith(prefix)) continue;
      const name = title.slice(prefix.length);
      const other = urls.get(link.href);
      if (names.has(name) || other !== undefined) {
        if (!damaged) throw conflict();
        damaged.add(name);
        if (other !== undefined) damaged.add(other);
      }
      names.set(name, link.href);
      urls.set(link.href, name);
    }
    return { names, etag: meta.etag };
  }

  async entries(wanted?: readonly string[], damaged?: Set<string>): Promise<Map<string, string>> {
    const result = new Map<string, string>();
    const labels =
      this.storage.protocol === "lws" ? (await this.bindings(damaged)).names : undefined;
    const byUrl = labels && new Map(Array.from(labels, ([label, url]) => [url, label]));
    for await (const entry of this.storage.listAll(this.parent, {
      signal: this.signal,
      revalidate: true,
    })) {
      if (!safeResource(this.storage.root, entry.url)) continue;
      const name = byUrl
        ? byUrl.get(entry.url)
        : isExactChildUrl(this.parent, entry.url)
          ? entry.url.slice(this.parent.length).replace(/\/$/, "")
          : undefined;
      if (
        name === undefined ||
        (wanted && !wanted.includes(name)) ||
        (name === "projects") !== (entry.kind === "container")
      )
        continue;
      if (
        byUrl &&
        (await this.storage.parentOf(entry.url, { signal: this.signal })) !== this.parent
      ) {
        if (!damaged) throw fail("failed", "out-of-scope");
        damaged.add(name);
        continue;
      }
      result.set(name, entry.url);
    }
    return result;
  }

  async lookup(name: string): Promise<string | undefined> {
    return (await this.entries([name])).get(name);
  }

  /** Make a new child. On LWS fill descriptions at the actual ID before publishing the binding. */
  async create(
    name: string,
    makeBody: string | ((url: string) => Promise<string>) | null,
    options: CreateOptions,
  ): Promise<string> {
    const { storage, parent, signal } = this;
    const bindings = storage.protocol === "lws" ? await this.bindings() : undefined;
    const previous = bindings?.names.get(name);
    // DELETE may have succeeded just before the client lost the response or could unlink
    // the name. An absent member's binding can be replaced under this same metadata ETag.
    if (previous && (await this.lookup(name))) throw conflict();
    const expected = parent + name + (options.kind === "container" ? "/" : "");
    const body =
      typeof makeBody === "function" ? (bindings ? "" : await makeBody(expected)) : makeBody;
    const result = await storage.create(parent, body, { ...options, name, signal });
    const url = result.url;
    if (
      !safeResource(storage.root, url) ||
      (bindings ? (await storage.parentOf(url, { signal })) !== parent : url !== expected)
    ) {
      throw fail("failed", "out-of-scope");
    }
    if (!bindings) return url;
    let own = result;
    try {
      if (typeof makeBody === "function") {
        const empty = await storage.read(url, { signal, maxBytes: 0 });
        await empty.bytes(); // the zero-byte read limit rejects any non-empty shell
        own = await storage.write(url, await makeBody(url), {
          contentType: "text/turtle",
          ifMatch: validator(empty.etag),
          signal,
        });
      }
      await storage.setMetadata(
        parent,
        [
          ...(previous ? [{ op: "remove" as const, rel: related, href: previous }] : []),
          { op: "add", rel: related, href: url, title: prefix + name },
        ],
        { ifMatch: validator(bindings.etag), signal },
      );
      return url;
    } catch (cause) {
      // A lost PATCH response may already have published the binding. Never remove it by guess.
      if (
        isStorageCode(cause, "precondition-failed", "conflict") &&
        own.etagSource === "response" &&
        own.etag !== null
      ) {
        const removed = await Promise.allSettled([
          storage.delete(url, { ifMatch: validator(own.etag), signal }),
        ]);
        if (removed[0].status === "fulfilled") throw cause;
      }
      const error = toError(cause, signal);
      throw new MediaFailure(error.kind, error.reason, [url]);
    }
  }

  /** Remove a logical name after its resource has gone. CAS cannot unpublish a replacement. */
  async unlink(name: string, url: string): Promise<void> {
    if (this.storage.protocol === "solid") return;
    const { names, etag } = await this.bindings();
    if (names.get(name) === url) {
      await this.storage.setMetadata(this.parent, [{ op: "remove", rel: related, href: url }], {
        ifMatch: validator(etag),
        signal: this.signal,
      });
    }
  }
}
