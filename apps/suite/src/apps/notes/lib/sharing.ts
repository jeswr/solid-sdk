// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5

import { wacView } from "../../../lib/wac-view";
import { DependentSharingAdapter } from "../../../shell/share/dependent-adapter";
import type { SharingAdapter, SharingState } from "../../../shell/share/types";
import { VerifiedWacSharingAdapter, wacOnlyFetch } from "../../../shell/share/verified-wac-adapter";
import { WacSharingAdapter } from "../../../shell/share/wac-adapter";
import { isDirectChild } from "../../docs/lib/model/layout";
import type { SharingSession } from "../../drive/lib/sharing/adapter";
import { noteImages, notesMediaContainer } from "./images";

/** A note as far as its pictures go. Earlier versions show theirs to everyone with the note. */
export interface PicturedNote {
  readonly url: string;
  readonly body: string;
  readonly revisions?: readonly { readonly body: string }[];
}
const sources = (body: string, storageUrl: string) =>
  noteImages(body, storageUrl).map(({ src }) => src);

/** Who may see a picture for a reason of its own: another note of this person's that shows it. */
interface OtherAccess {
  people: ReadonlySet<string>;
  link: boolean;
}

/**
 * The per-file access under {@link NoteSharingAdapter}. While access is being taken away, a
 * picture's people who also have it from another note are left out of what it reports, so that
 * they keep it.
 */
class PictureAccess implements SharingAdapter {
  /** What each picture's readers were when last read; undefined when that failed. */
  readonly seen = new Map<string, SharingState | undefined>();
  private taking = false;
  constructor(
    readonly target: string,
    private readonly inner: SharingAdapter,
    private readonly others: (picture: string) => Promise<OtherAccess>,
  ) {}
  async whileTaking(work: () => Promise<void>) {
    this.taking = true;
    await work().finally(() => {
      this.taking = false;
    });
  }
  async load(url: string, signal: AbortSignal): Promise<SharingState> {
    if (url === this.target) return this.inner.load(url, signal);
    this.seen.set(url, undefined);
    const state = await this.inner.load(url, signal);
    this.seen.set(url, state);
    if (!this.taking) return state;
    const { people, link } = await this.others(url);
    return {
      ...state,
      people: state.people.filter((person) => !people.has(person.webId)),
      general: link ? { mode: "restricted" } : state.general,
    };
  }
  setPerson(...args: Parameters<SharingAdapter["setPerson"]>) {
    return this.inner.setPerson(...args);
  }
  setGeneral(...args: Parameters<SharingAdapter["setGeneral"]>) {
    return this.inner.setGeneral(...args);
  }
}

/** Reads one note's access without creating or changing anything. */
const readOnlyAccess = (session: SharingSession): SharingAdapter =>
  new WacSharingAdapter({
    ...session,
    fetch: wacOnlyFetch(wacView(session.fetch, session.storageUrl)),
  });

/** Whether a file has access rules of its own; without them it follows its private folder. */
async function hasOwnRules(url: string, session: SharingSession) {
  const { status } = await wacView(session.fetch, session.storageUrl)(`${url}.acl`, {
    cache: "no-store",
  });
  return status !== 404 && status !== 410;
}

/**
 * Shares a note with the Notes images it embeds, through the shell's
 * {@link DependentSharingAdapter} (sst-af5c): a grant first gives every reader view access to each
 * image, then widens the note; a revocation narrows the note first, then each image, those of
 * earlier versions included. Someone who also has an image from another shared note of `notes`
 * keeps it. Only a direct child of `notes/`, `notes/archive/` or `notes/.trash/` may be shared,
 * and only images that are direct children of this pod's `notes/media/`.
 */
export class NoteSharingAdapter extends DependentSharingAdapter {
  /** The note's own images that sharing covers, each once. */
  readonly images: readonly string[];
  private readonly pictures: PictureAccess;
  /** The images that only earlier versions show. */
  private readonly earlier: DependentSharingAdapter;
  private earlierWarning: string | undefined;
  constructor(
    note: PicturedNote,
    session: SharingSession & { mode: string },
    access: SharingAdapter = new VerifiedWacSharingAdapter(session),
    notes: () => readonly PicturedNote[] = () => [],
    others: SharingAdapter = readOnlyAccess(session),
  ) {
    const media = notesMediaContainer(session.storageUrl);
    const containers = ["notes/", "notes/archive/", "notes/.trash/"].map(
      (path) => new URL(path, session.storageUrl).href,
    );
    const pictures = new PictureAccess(note.url, access, async (picture) => {
      const people = new Set<string>();
      let link = false;
      for (const other of notes()) {
        const bodies = [other.body, ...(other.revisions ?? []).map(({ body }) => body)];
        if (
          other.url === note.url ||
          !bodies.some((body) => sources(body, session.storageUrl).includes(picture)) ||
          !(await hasOwnRules(other.url, session))
        )
          continue;
        const state = await others.load(other.url, new AbortController().signal);
        for (const person of state.people) people.add(person.webId);
        link ||= state.general.mode !== "restricted";
      }
      return { people, link };
    });
    const options = (dependents: readonly string[]) => ({
      target: note.url,
      dependents,
      storage: session.storageUrl,
      targetAllowed: (url: string) => containers.some((container) => isDirectChild(url, container)),
      dependentAllowed: (url: string) => isDirectChild(url, media),
      noun: "Image",
      unavailable: "images-unavailable" as const,
    });
    const current = sources(note.body, session.storageUrl);
    super(options(current), pictures);
    this.images = this.dependents;
    this.pictures = pictures;
    this.earlier = new DependentSharingAdapter(
      options(
        (note.revisions ?? [])
          .flatMap(({ body }) => sources(body, session.storageUrl))
          .filter((src) => !current.includes(src)),
      ),
      pictures,
    );
  }

  override async load(url: string, signal: AbortSignal): Promise<SharingState> {
    const state = await super.load(url, signal);
    const updateWarning = state.updateWarning ?? this.earlierWarning;
    return { ...state, ...(updateWarning ? { updateWarning } : {}) };
  }

  /**
   * How many images some of the people in `state` can't see, as of the last `load`; undefined
   * when that could not be told for every image.
   */
  unseenBy({ people, general }: SharingState): number | undefined {
    let unseen = 0;
    for (const [url, state] of this.pictures.seen) {
      if (!this.images.includes(url)) continue;
      if (!state) return undefined;
      const sees = new Set(state.people.map((person) => person.webId));
      if (
        people.some((person) => !sees.has(person.webId)) ||
        (general.mode !== "restricted" && state.general.mode === "restricted")
      )
        unseen += 1;
    }
    return unseen;
  }

  /** Take the same access away from the images of earlier versions. */
  private async narrowEarlier(change: () => Promise<void>) {
    if (!this.earlier.dependents.length) return;
    const { signal } = new AbortController();
    const url = this.pictures.target;
    await this.earlier.load(url, signal);
    await change();
    this.earlierWarning = (await this.earlier.load(url, signal)).updateWarning;
  }

  override async setPerson(...args: Parameters<DependentSharingAdapter["setPerson"]>) {
    if (args[2] !== null) return super.setPerson(...args);
    await this.pictures.whileTaking(async () => {
      await super.setPerson(...args);
      await this.narrowEarlier(() => this.earlier.setPerson(...args));
    });
  }

  override async setGeneral(...args: Parameters<DependentSharingAdapter["setGeneral"]>) {
    if (args[1].mode !== "restricted") return super.setGeneral(...args);
    await this.pictures.whileTaking(async () => {
      await super.setGeneral(...args);
      await this.narrowEarlier(() => this.earlier.setGeneral(...args));
    });
  }

  /** Explicit Share action for the immutable image list shown in this dialog. */
  shareImages(signal: AbortSignal) {
    return this.shareDependents(signal);
  }
}

/**
 * Give the people who have `note` the same sight of images its owner just added to it, and
 * nobody else. `added` must come from the owner's own uploads: anyone who may edit the note can
 * write the address of another image into it. Resolves to whether the note is shared at all.
 */
export async function shareAddedPictures(
  note: PicturedNote,
  added: readonly string[],
  session: SharingSession & { mode: string },
  access: SharingAdapter = new VerifiedWacSharingAdapter(session),
): Promise<boolean> {
  const { signal } = new AbortController();
  if (!(await hasOwnRules(note.url, session))) return false;
  const others = (state: SharingState) =>
    state.people.filter((person) => person.role !== "owner").map((person) => person.webId);
  const before = await access.load(note.url, signal);
  if (!others(before).length && before.general.mode === "restricted") return false;
  const pictures = noteImages(note.body, session.storageUrl).filter(({ src }) =>
    added.includes(src),
  );
  const body = pictures.map(({ src }) => `<img src="${src}">`).join("");
  const adapter = new NoteSharingAdapter({ url: note.url, body }, session, access);
  await adapter.shareImages(signal);
  // Somebody taken off the note meanwhile, on another device, must not keep the image.
  const after = await access.load(note.url, signal);
  for (const image of adapter.images) {
    for (const webId of others(before))
      if (!others(after).includes(webId))
        await access.setPerson(image, webId, null, { narrowOnly: true });
    if (before.general.mode !== "restricted" && after.general.mode === "restricted")
      await access.setGeneral(image, { mode: "restricted" }, { narrowOnly: true });
  }
  return true;
}

/** Read-only discovery: no ACL creation, four concurrent reads, unknown stays unmarked. */
export async function discoverNoteShares(
  urls: readonly string[],
  session: SharingSession,
  signal: AbortSignal,
  found: (url: string, shared: boolean, collaborators: string[]) => void,
  adapter: SharingAdapter = readOnlyAccess(session),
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
