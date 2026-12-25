// AUTHORED-BY Codex GPT-6.1-Sol
import { normalizePodBase, RedirectRefusedError, refuseRedirects } from "@jeswr/guarded-fetch";
import { wacAllowOf } from "@jeswr/storage-client";
import { isNotRdf } from "@/lib/not-rdf";
import { decodeRef, encodeRef } from "@/lib/refs";
import { isDirectChild } from "../../docs/lib/model/layout";
import { readRdf } from "../../docs/lib/model/rdf-io";
import { parseNote } from "./model/note";
import type { StoredNote } from "./model/store";

export const noteHref = (url: string) => `/notes/n/${encodeRef(url)}`;
export class NoteLinkError extends Error {}
/** The link leads to a file that isn't a note. */
export class NotANoteError extends NoteLinkError {
  constructor() {
    super("The link leads to a file that isn't a note.");
  }
}
/** A shared note its reader can't open: anonymously ("private") or with their account. */
export class PrivateNoteError extends NoteLinkError {
  constructor(readonly reason: "private" | "denied") {
    super(
      reason === "private"
        ? "This note is private. You need access from its owner's pod to open it."
        : "Your account doesn't have access to this note. Ask its owner to share it with you.",
    );
  }
}

/** Any pod, as people keep theirs on different servers. Canonical direct note URLs, no auxiliaries. */
export function noteLink(reference: string, podRoot: string) {
  try {
    const resource = decodeRef(reference);
    const url = new URL(resource);
    const root = normalizePodBase(podRoot);
    if (
      ["notes/", "notes/archive/", "notes/.trash/"].some((path) =>
        isDirectChild(resource, new URL(path, root).href),
      )
    )
      return { url: resource, ownerRoot: root, foreign: false };
    if (
      url.protocol !== new URL(podRoot).protocol ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      url.pathname.includes("//") ||
      /[\\\s%]/.test(resource) ||
      !/\/notes\/(?:archive\/|\.trash\/)?[^/.][^/]*\.ttl$/.test(url.pathname) ||
      /\.(?:acl|acr)(?:\.|\/|$)/i.test(url.pathname)
    )
      throw new NoteLinkError();
    const at = url.pathname.lastIndexOf("/notes/");
    const ownerRoot = new URL(url.pathname.slice(0, at + 1), url.origin).href;
    return { url: resource, ownerRoot, foreign: ownerRoot !== new URL(podRoot).href };
  } catch {
    throw new NoteLinkError("This note link isn't supported. Open a direct link to a note.");
  }
}

/**
 * Anonymous by default, and then always view-only; `account` is the session's fetch, used only
 * after the reader granted it this note, with no redirects. The answer then says whether the
 * account may change the note (`readOnly`), where the server tells.
 */
export async function readSharedNote(
  reference: string,
  podRoot: string,
  publicFetch: typeof fetch = globalThis.fetch,
  account?: typeof fetch,
): Promise<{ note: StoredNote; ownerRoot: string }> {
  const link = noteLink(reference, podRoot);
  const http = refuseRedirects(account ?? publicFetch);
  let readOnly = !account;
  try {
    const { dataset, etag } = await readRdf(link.url, async (input, init) => {
      const response = await http(input, { ...init, credentials: "omit" });
      const allow = wacAllowOf(response.headers);
      if (allow && !allow.write) readOnly = true;
      return response;
    });
    const location = link.url.includes("/notes/archive/")
      ? "archived"
      : link.url.includes("/notes/.trash/")
        ? "trashed"
        : "active";
    const note = parseNote(link.url, dataset, location);
    if (!note) throw new NotANoteError();
    return {
      note: {
        ...note,
        etag,
        // The owner put a note in their Trash: it is theirs to take out again.
        readOnly: readOnly || location === "trashed",
      },
      ownerRoot: link.ownerRoot,
    };
  } catch (error) {
    const status = (error as { status?: number }).status;
    if (status === 401 || status === 403)
      throw new PrivateNoteError(account ? "denied" : "private");
    if (isNotRdf(error)) throw new NotANoteError();
    if (
      error instanceof RedirectRefusedError ||
      (error as Error).cause instanceof RedirectRefusedError
    )
      throw new NoteLinkError(
        "This shared note redirects to another address. Open a direct note link.",
      );
    throw error;
  }
}
