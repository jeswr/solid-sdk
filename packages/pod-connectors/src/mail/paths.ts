// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6.1-Sol
/**
 * The shared MAI-01 layout, relative to a storage or connector root:
 * `mail/<account>/{messages,threads,folders}/<id>.ttl`, the `.eml` beside each message,
 * and attachments under `mail/attachments/<account>/<id>-<n>`.
 */

/** Reversible escaping without percent-encoded delimiters (MAI-01 `pathId`). */
export function pathId(value: string): string {
  return encodeURIComponent(value).replace(/~/g, "%7E").replace(/%/g, "~");
}

function nonEmpty(value: string, what: string): string {
  if (!value.trim() || value === "." || value === "..") throw new TypeError(`Invalid ${what}`);
  return value;
}

export const SYSTEM_FOLDERS = [
  "Inbox",
  "Sent",
  "Drafts",
  "Trash",
  "Archive",
  "Starred",
  "Spam",
] as const;

/** Relative to an account root; callers retain their own identifier validation. */
export function documentSlug(kind: "messages" | "threads" | "folders", id: string): string {
  return `${kind}/${pathId(id)}.ttl`;
}

/** Relative to an account root; the caller supplies the system key (usually lowercase). */
export function systemFolderSlug(id: string): string {
  return `folders/system%3A${pathId(id)}.ttl`;
}

/** Whether a folder's slug is a system folder's, in this spelling or the older literal colon. */
export function isSystemFolderSlug(slug: string): boolean {
  return /\/folders\/system(?::|%3A)/i.test(slug);
}

/**
 * A system folder's IRI in the current spelling, whichever one it was written with. Imports from
 * before Spam was a system folder kept that mail under a label of the same name.
 */
export function currentFolderIri(iri: string): string {
  return iri
    .replace(/\/folders\/system:(?=[^/]*$)/, "/folders/system%3A")
    .replace(/\/folders\/Spam\.ttl(?=(?:#it)?$)/, "/folders/system%3Aspam.ttl");
}

/** Relative layout only; attachmentSlug additionally validates the connector account. */
export function attachmentPath(account: string, id: string, index: number): string {
  return `mail/attachments/${pathId(account)}/${pathId(id)}-${index}`;
}

export function accountRoot(account: string): string {
  return `mail/${pathId(nonEmpty(account, "account"))}/`;
}

export function messageSlug(account: string, id: string): string {
  return `${accountRoot(account)}${documentSlug("messages", nonEmpty(id, "message id"))}`;
}

export function emlSlug(account: string, id: string): string {
  return messageSlug(account, id).replace(/\.ttl$/, ".eml");
}

export function threadSlug(account: string, key: string): string {
  return `${accountRoot(account)}${documentSlug("threads", nonEmpty(key, "thread id"))}`;
}

/**
 * System folders use the reserved prefix `system%3A`; a custom label's colon is escaped with `~`.
 * The colon is percent-encoded because Community Solid Server checks the DPoP proof against its own
 * encoded spelling of the path, and so answers 401 to its owner for a URL with a literal colon.
 */
export function folderSlug(account: string, title: string): string {
  const system = (SYSTEM_FOLDERS as readonly string[]).includes(title);
  return system
    ? `${accountRoot(account)}${systemFolderSlug(title.toLowerCase())}`
    : `${accountRoot(account)}${documentSlug("folders", nonEmpty(title, "folder"))}`;
}

/** MIME file names are metadata, never paths. */
export function attachmentSlug(account: string, id: string, index: number): string {
  return attachmentPath(nonEmpty(account, "account"), id, index);
}
