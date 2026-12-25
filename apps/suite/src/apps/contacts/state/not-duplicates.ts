// AUTHORED-BY Claude Opus 5.6
import { createPodScopedFetch, refuseRedirects } from "@jeswr/guarded-fetch";
import { ContactsWriteError, retryConflicts } from "../lib/model/transport";

const KEY = "notDuplicates";
/** Far more choices than anyone makes; a longer list is not this file's. */
const MAX_BYTES = 2 * 1024 * 1024;

const pairs = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((pair): pair is string => typeof pair === "string") : [];

/**
 * The "Not duplicates" choices in the person's own storage, so that every device has them: a small
 * settings file, as Chat keeps its own. It names contacts by address only. Choices are only ever
 * added, so what two devices chose is joined.
 */
export class NotDuplicatesFile {
  readonly url: string;
  private readonly fetch: typeof globalThis.fetch;
  constructor(fetch: typeof globalThis.fetch, storage: string) {
    this.url = new URL("settings/contacts-preferences.json", storage).href;
    this.fetch = createPodScopedFetch(storage, { fetch: refuseRedirects(fetch), maxRedirects: 0 });
  }
  /** Add these choices, where missing, and resolve with all of them. */
  join(chosen: ReadonlySet<string>): Promise<ReadonlySet<string>> {
    return retryConflicts(async () => {
      const response = await this.fetch(this.url);
      const found = response.status !== 404;
      const etag = response.headers.get("etag");
      if (found && !response.ok) throw new ContactsWriteError(response.status, this.url, etag);
      const text = found ? await response.text() : "{}";
      if (text.length > MAX_BYTES) throw new RangeError("The Contacts settings are too long.");
      // A file that can't be read as settings is left as it is.
      const settings: unknown = JSON.parse(text);
      if (typeof settings !== "object" || settings === null || Array.isArray(settings))
        throw new TypeError("The Contacts settings are not an object.");
      const known = pairs((settings as Record<string, unknown>)[KEY]);
      const all = new Set([...known, ...chosen]);
      if (all.size === new Set(known).size) return all;
      if (found && !etag) throw new TypeError("The Contacts settings have no version.");
      const saved = await this.fetch(this.url, {
        method: "PUT",
        headers: {
          "content-type": "application/json",
          ...(etag && found ? { "if-match": etag } : { "if-none-match": "*" }),
        },
        body: JSON.stringify({ ...settings, [KEY]: [...all] }),
      });
      if (!saved.ok) throw new ContactsWriteError(saved.status, this.url, null);
      return all;
    });
  }
}
