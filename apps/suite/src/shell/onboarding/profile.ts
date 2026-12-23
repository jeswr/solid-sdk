// AUTHORED-BY Claude Opus 5.5
/**
 * Profile editing for onboarding's "Make it yours" step (02-suite-shell §8.3).
 * Name and photo are offered only when the signed-in account may write its
 * profile document (`WAC-Allow: user="… write …"`, or no such header for a
 * profile in the account's own storage, as ACP servers send none) and the
 * server gives an ETag, so every write is conditional. Writes reuse Home's form engine: the
 * whole document is read, only the edited statements change, and it is put
 * back with `If-Match`, keeping the issuer, storage and every other statement.
 * The demo and extension sessions stay read-only.
 */
import { parseRdf } from "@jeswr/fetch-rdf";
import { parseWacAllow } from "@jeswr/storage-capabilities";
import type { DatasetCore } from "@rdfjs/types";
import { type FieldSpec, normaliseField } from "@/apps/home/lib/forms/field-types";
import { applyFieldEdits } from "@/apps/home/lib/forms/subject-edit";
import { saveFormEdits } from "@/apps/home/lib/forms/write";
import type { SuiteAccount } from "../session/types";

export interface ProfileEditor {
  writable: boolean;
  saveName?(name: string): Promise<void>;
  /** Resolves with the new photo's address. */
  uploadPhoto?(file: File): Promise<string>;
}

export const READ_ONLY_PROFILE: ProfileEditor = { writable: false };
/** Largest photo accepted, in bytes. */
export const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
const PHOTO_TYPES: Readonly<Record<string, string>> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
};

const NAME_FIELDS: readonly FieldSpec[] = [
  normaliseField({
    label: "Name",
    predicate: "http://xmlns.com/foaf/0.1/name",
    kind: "text",
    mode: "literal",
  }),
  normaliseField({
    label: "Name",
    predicate: "http://www.w3.org/2006/vcard/ns#fn",
    kind: "text",
    mode: "literal",
  }),
];
const PHOTO_FIELD: FieldSpec = normaliseField({
  label: "Photo",
  predicate: "http://www.w3.org/2006/vcard/ns#hasPhoto",
  kind: "url",
  mode: "iri",
});

export class ProfileWriteError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ProfileWriteError";
  }
}

/** Where a new photo is stored: beside the profile document, under a fresh name. */
export function photoUrlFor(profileDocument: string, type: string, now: number): string | null {
  const extension = PHOTO_TYPES[type];
  return extension ? new URL(`photo-${now}.${extension}`, profileDocument).href : null;
}

/**
 * Read the profile document once and decide whether it can be edited. Any
 * failure (unreadable, no write access, no ETag, unparsable) means read-only.
 */
export async function loadProfileEditor(
  account: SuiteAccount,
  fetchImpl: typeof fetch,
  options: { now?: () => number; signal?: AbortSignal } = {},
): Promise<ProfileEditor> {
  if (account.kind !== "solid") return READ_ONLY_PROFILE;
  const now = options.now ?? Date.now;
  let document: string;
  try {
    const url = new URL(account.webId);
    if (url.protocol !== "https:" && url.protocol !== "http:") return READ_ONLY_PROFILE;
    url.hash = "";
    document = url.href;
  } catch {
    return READ_ONLY_PROFILE;
  }
  let dataset: DatasetCore;
  let etag: string | null;
  try {
    const response = await fetchImpl(document, {
      headers: { accept: "text/turtle" },
      redirect: "error",
      ...(options.signal ? { signal: options.signal } : {}),
    });
    if (!response.ok) {
      void response.body?.cancel().catch(() => {});
      return READ_ONLY_PROFILE;
    }
    const allow = response.headers.get("wac-allow");
    const writable =
      allow === null
        ? document.startsWith(account.storageUrl)
        : parseWacAllow(allow)?.user.includes("write");
    etag = response.headers.get("etag");
    if (!writable || !etag) {
      void response.body?.cancel().catch(() => {});
      return READ_ONLY_PROFILE;
    }
    dataset = await parseRdf(await response.text(), response.headers.get("content-type"), {
      baseIRI: document,
    });
  } catch {
    return READ_ONLY_PROFILE;
  }

  // Writes run one at a time, each from the document the previous one left.
  const save = async (fields: readonly FieldSpec[], values: Record<string, string>) => {
    const result = await saveFormEdits(document, dataset, account.webId, fields, values, {
      etag,
      fetchImpl,
    });
    if (!result.ok)
      throw new ProfileWriteError(
        result.reason === "stale"
          ? "Your profile changed somewhere else. Reload the page and try again."
          : "We couldn't save that. Please try again.",
      );
    dataset = applyFieldEdits(dataset, account.webId, fields, values);
    etag = result.etag;
  };
  let queue: Promise<unknown> = Promise.resolve();
  const serial = <T>(task: () => Promise<T>) => {
    const next = queue.then(task);
    queue = next.catch(() => {});
    return next;
  };

  return {
    writable: true,
    saveName: (name) =>
      serial(() => {
        const value = name.trim();
        if (!value) return Promise.reject(new ProfileWriteError("Enter a name."));
        return save(NAME_FIELDS, Object.fromEntries(NAME_FIELDS.map((field) => [field.id, value])));
      }),
    uploadPhoto: (file) =>
      serial(async () => {
        const target = photoUrlFor(document, file.type, now());
        if (!target) throw new ProfileWriteError("Choose a JPEG, PNG, WebP or GIF image.");
        if (file.size > MAX_PHOTO_BYTES)
          throw new ProfileWriteError("Choose an image smaller than 5 MB.");
        const response = await fetchImpl(target, {
          method: "PUT",
          redirect: "error",
          headers: { "content-type": file.type, "if-none-match": "*" },
          body: file,
        });
        void response.body?.cancel().catch(() => {});
        if (!response.ok) throw new ProfileWriteError("We couldn't upload that photo.");
        await save([PHOTO_FIELD], { [PHOTO_FIELD.id]: target });
        return target;
      }),
  };
}
