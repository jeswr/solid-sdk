// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5

import { wacView } from "../../../lib/wac-view";
import { DependentSharingAdapter } from "../../../shell/share/dependent-adapter";
import { ShareError, type SharingAdapter, type SharingState } from "../../../shell/share/types";
import { VerifiedWacSharingAdapter, wacOnlyFetch } from "../../../shell/share/verified-wac-adapter";
import { WacSharingAdapter } from "../../../shell/share/wac-adapter";
import { isDirectChild } from "../../docs/lib/model/layout";
import type { SharingSession } from "../../drive/lib/sharing/adapter";
import { noteImages, notesMediaContainer } from "./images";

/** A note as far as its pictures go. Earlier versions show theirs to everyone with the note. */
export interface PicturedNote {
  readonly url: string;
  readonly title?: string;
  readonly body: string;
  readonly revisions?: readonly { readonly body: string }[];
}
const sources = (body: string, storageUrl: string) =>
  noteImages(body, storageUrl).map(({ src }) => src);
const bodies = ({ body, revisions = [] }: PicturedNote) => [
  body,
  ...revisions.map((revision) => revision.body),
];
const shows = (note: PicturedNote, picture: string, storageUrl: string) =>
  bodies(note).some((body) => sources(body, storageUrl).includes(picture));

/** Everyone with the link, among the people that access is kept by. */
const ANYONE = "";
const groupKey = (id: string) => `group:${id}`;
/**
 * Who may see a picture for a reason of its own, with the other notes of this person's that show
 * it to them.
 */
type OtherAccess = ReadonlyMap<string, readonly PicturedNote[]>;

/** The people who can see a file, and {@link ANYONE} when its link is enough. */
const readers = ({ people, groups, general }: SharingState) => [
  ...people.map((person) => person.webId),
  ...(groups ?? []).map(groupKey),
  ...(general.mode === "restricted" ? [] : [ANYONE]),
];

/** Whether somebody who has the note can't see a picture of it. */
const unseen = (note: SharingState, picture: SharingState) => {
  if (picture.general.mode !== "restricted") return false;
  const sees = new Set(readers(picture));
  return readers(note).some((reader) => !sees.has(reader));
};

/**
 * The per-file access under {@link NoteSharingAdapter}. While access is being taken away, a
 * picture's people who also have it from another note are left out of what it reports, so that
 * they keep it. While access is being given, a picture that somebody with the note can't see yet
 * is given to nobody: anyone who may edit the note can have written its address into it.
 */
class PictureAccess implements SharingAdapter {
  /** What each picture's readers were when last read; undefined when that failed. */
  readonly seen = new Map<string, SharingState | undefined>();
  /** Whom the last change took access from, and the notes through which they keep a picture. */
  taken: string | undefined;
  readonly kept = new Set<PicturedNote>();
  private doing: "taking" | "giving" | undefined;
  /** The note's access before the giving under way, and the pictures it leaves alone. */
  private before: SharingState | undefined;
  private readonly held = new Set<string>();
  constructor(
    readonly target: string,
    private readonly inner: SharingAdapter,
    private readonly others: (picture: string) => Promise<OtherAccess>,
  ) {}
  /** `from` is whom a removal takes access from; without it access is being given. */
  async during(from: string | undefined, work: () => Promise<void>) {
    this.doing = from === undefined ? "giving" : "taking";
    this.taken = from;
    this.before = undefined;
    this.kept.clear();
    await work().finally(() => {
      this.doing = undefined;
      this.held.clear();
    });
  }
  async load(url: string, signal: AbortSignal): Promise<SharingState> {
    if (url === this.target) {
      const state = await this.inner.load(url, signal);
      this.before ??= state;
      return state;
    }
    this.seen.set(url, undefined);
    const state = await this.inner.load(url, signal);
    this.seen.set(url, state);
    if (this.doing === "giving" && this.before && unseen(this.before, state)) this.held.add(url);
    if (this.doing !== "taking") return state;
    const others = await this.others(url);
    const { taken } = this;
    if (readers(state).includes(taken as string))
      for (const note of others.get(taken as string) ?? []) this.kept.add(note);
    return {
      ...state,
      people: state.people.filter((person) => !others.has(person.webId)),
      ...(state.groups && {
        groups: state.groups.filter((id) => !others.has(groupKey(id))),
      }),
      ...(state.groupRoles && {
        groupRoles: new Map([...state.groupRoles].filter(([id]) => !others.has(groupKey(id)))),
      }),
      general: others.has(ANYONE) ? { mode: "restricted" } : state.general,
    };
  }
  async setPerson(...args: Parameters<SharingAdapter["setPerson"]>) {
    if (args[3]?.narrowOnly || !this.held.has(args[0])) await this.inner.setPerson(...args);
  }
  async setGeneral(...args: Parameters<SharingAdapter["setGeneral"]>) {
    if (args[2]?.narrowOnly || !this.held.has(args[0])) await this.inner.setGeneral(...args);
  }
  async setGroup(...args: Parameters<NonNullable<SharingAdapter["setGroup"]>>) {
    if (!this.inner.setGroup) throw new ShareError("unsupported");
    if (args[3]?.narrowOnly || !this.held.has(args[0])) await this.inner.setGroup(...args);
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

/** Who has a picture from the notes of `notes` that show it, apart from the note `except`. */
async function accessElsewhere(
  picture: string,
  except: string,
  notes: readonly PicturedNote[],
  session: SharingSession,
  adapter: SharingAdapter,
): Promise<OtherAccess> {
  const found = new Map<string, PicturedNote[]>();
  for (const note of notes) {
    if (
      note.url === except ||
      !shows(note, picture, session.storageUrl) ||
      !(await hasOwnRules(note.url, session))
    )
      continue;
    for (const who of readers(await adapter.load(note.url, new AbortController().signal)))
      found.set(who, [...(found.get(who) ?? []), note]);
  }
  return found;
}

/**
 * Shares a note with the Notes images it embeds, through the shell's
 * {@link DependentSharingAdapter} (sst-af5c): a grant first gives every reader view access to each
 * image, then widens the note; a revocation narrows the note first, then each image, those of
 * earlier versions included. Someone who also has an image from another shared note of `notes`
 * keeps it, and `kept` names those notes. An image that some of the note's people can't see yet is
 * left out of a grant until `shareImages`. Only a direct child of `notes/`, `notes/archive/` or `notes/.trash/` may be shared,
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
    const pictures = new PictureAccess(note.url, access, (picture) =>
      accessElsewhere(picture, note.url, notes(), session, others),
    );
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

  /** Images to check before removing access, even though a new reader won't receive them. */
  get earlierImages() {
    return this.earlier.dependents;
  }

  /**
   * How many images some of the people in `state` can't see, as of the last `load`; undefined
   * when that could not be told for every image.
   */
  unseenBy(note: SharingState): number | undefined {
    let count = 0;
    for (const [url, state] of this.pictures.seen) {
      if (!this.images.includes(url)) continue;
      if (!state) return undefined;
      if (unseen(note, state)) count += 1;
    }
    return count;
  }

  /**
   * The other notes through which whoever was removed last (`webId`, or everyone with the link)
   * still has an image of this one.
   */
  get kept(): { webId: string | undefined; notes: PicturedNote[] } | undefined {
    const { kept, taken } = this.pictures;
    return kept.size ? { webId: taken || undefined, notes: [...kept] } : undefined;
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
    if (args[2] !== null) return this.pictures.during(undefined, () => super.setPerson(...args));
    await this.pictures.during(args[1], async () => {
      await super.setPerson(...args);
      await this.narrowEarlier(() => this.earlier.setPerson(...args));
    });
  }

  override async setGeneral(...args: Parameters<DependentSharingAdapter["setGeneral"]>) {
    if (args[1].mode !== "restricted")
      return this.pictures.during(undefined, () => super.setGeneral(...args));
    await this.pictures.during(ANYONE, async () => {
      await super.setGeneral(...args);
      await this.narrowEarlier(() => this.earlier.setGeneral(...args));
    });
  }

  override async setGroup(...args: Parameters<DependentSharingAdapter["setGroup"]>) {
    if (args[2] !== null) return this.pictures.during(undefined, () => super.setGroup(...args));
    await this.pictures.during(groupKey(args[1]), async () => {
      await super.setGroup(...args);
      await this.narrowEarlier(() => this.earlier.setGroup(...args));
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

/** The pictures that `before` showed, now or in a kept version, and `after` doesn't any more. */
export function droppedPictures(
  before: PicturedNote,
  after: PicturedNote,
  storageUrl: string,
): string[] {
  const left = bodies(after);
  const path = new URL(notesMediaContainer(storageUrl)).pathname;
  // Every save asks this, so only text that went and can hold a picture is looked through.
  const went = bodies(before).filter((body) => body.includes(path) && !left.includes(body));
  return [...new Set(went.flatMap((body) => sources(body, storageUrl)))].filter(
    (src) =>
      isDirectChild(src, notesMediaContainer(storageUrl)) &&
      !left.some((body) => sources(body, storageUrl).includes(src)),
  );
}

/**
 * A picture was taken out of `noteUrl`, and no kept version of the note shows it: take back the
 * view access it had from the note, except from those who have it from another note of `notes`.
 * The note is read again first, as the picture may be back. `taking` is told right before the
 * first change and can still stop it. Resolves to false when there was nothing to take away.
 */
export async function closeDroppedPicture(
  picture: string,
  noteUrl: string,
  read: () => Promise<PicturedNote | undefined>,
  notes: readonly PicturedNote[],
  session: SharingSession & { mode: string },
  taking: () => boolean = () => true,
  access: SharingAdapter = new VerifiedWacSharingAdapter(session),
): Promise<boolean> {
  // Without rules of its own it is as private as its folder, and there is nothing to change.
  if (!(await hasOwnRules(picture, session))) return false;
  const note = await read();
  if (note && shows(note, picture, session.storageUrl)) return false;
  const state = await access.load(picture, new AbortController().signal);
  const others = await accessElsewhere(picture, noteUrl, notes, session, readOnlyAccess(session));
  // A note gives view access only: an editor was let in somewhere else, on purpose.
  const people = state.people.filter(({ webId, role }) => role === "viewer" && !others.has(webId));
  const link = state.general.mode !== "restricted" && !others.has(ANYONE);
  if ((!people.length && !link) || !taking()) return false;
  for (const { webId } of people)
    await access.setPerson(picture, webId, null, { narrowOnly: true });
  if (link) await access.setGeneral(picture, { mode: "restricted" }, { narrowOnly: true });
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
