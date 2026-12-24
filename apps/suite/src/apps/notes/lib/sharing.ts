// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5

import { wacView } from "../../../lib/wac-view";
import { DependentSharingAdapter } from "../../../shell/share/dependent-adapter";
import type { SharingAdapter } from "../../../shell/share/types";
import { VerifiedWacSharingAdapter, wacOnlyFetch } from "../../../shell/share/verified-wac-adapter";
import { WacSharingAdapter } from "../../../shell/share/wac-adapter";
import { isDirectChild } from "../../docs/lib/model/layout";
import type { SharingSession } from "../../drive/lib/sharing/adapter";
import { noteImages, notesMediaContainer } from "./images";

/**
 * Shares a note with the Notes images it embeds, through the shell's
 * {@link DependentSharingAdapter} (sst-af5c): a grant first gives every reader view access to each
 * image, then widens the note; a revocation narrows the note first, then each image. Only a
 * direct child of `notes/`, `notes/archive/` or `notes/.trash/` may be shared, and only images
 * that are direct children of this pod's `notes/media/`.
 */
export class NoteSharingAdapter extends DependentSharingAdapter {
  /** The note's own images that sharing covers, each once. */
  readonly images: readonly string[];
  constructor(
    note: { url: string; body: string },
    session: SharingSession & { mode: string },
    access: SharingAdapter = new VerifiedWacSharingAdapter(session),
  ) {
    const media = notesMediaContainer(session.storageUrl);
    const containers = ["notes/", "notes/archive/", "notes/.trash/"].map(
      (path) => new URL(path, session.storageUrl).href,
    );
    super(
      {
        target: note.url,
        dependents: noteImages(note.body, session.storageUrl).map(({ src }) => src),
        storage: session.storageUrl,
        targetAllowed: (url) => containers.some((container) => isDirectChild(url, container)),
        dependentAllowed: (url) => isDirectChild(url, media),
        noun: "Image",
        unavailable: "images-unavailable",
      },
      access,
    );
    this.images = this.dependents;
  }
  /** Explicit Share action for the immutable image list shown in this dialog. */
  shareImages(signal: AbortSignal) {
    return this.shareDependents(signal);
  }
}

/** Read-only discovery: no ACL creation, four concurrent reads, unknown stays unmarked. */
export async function discoverNoteShares(
  urls: readonly string[],
  session: SharingSession,
  signal: AbortSignal,
  found: (url: string, shared: boolean, collaborators: string[]) => void,
  adapter: SharingAdapter = new WacSharingAdapter({
    ...session,
    fetch: wacOnlyFetch(wacView(session.fetch, session.storageUrl)),
  }),
) {
  for (let offset = 0; offset < urls.length && !signal.aborted; offset += 4) {
    await Promise.all(
      urls.slice(offset, offset + 4).map(async (url) => {
        try {
          const state = await adapter.load(url, signal);
          const collaborators = state.people
            .filter((person) => person.webId !== session.webId)
            .map((person) => person.webId);
          if (!signal.aborted)
            found(
              url,
              state.general.mode !== "restricted" || collaborators.length > 0,
              collaborators,
            );
        } catch {
          // Missing, inherited, unreadable or unsupported ACLs are unknown.
        }
      }),
    );
  }
}
