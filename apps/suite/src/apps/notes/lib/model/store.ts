// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY GPT-6.3 Astra
import { parseRdf, RdfFetchError } from "@jeswr/fetch-rdf";
import { normalizePodBase, refuseRedirects } from "@jeswr/guarded-fetch";
import { containedResources } from "@jeswr/ldp-container";
import { documentSubject, type Revision } from "@jeswr/solid-docs/document";
import { isDirectChild, toSlug } from "@jeswr/solid-docs/layout";
import { DOCUMENT_CLASS, NS, PREFIXES } from "@jeswr/solid-docs/vocab";
import { wacAllowOf } from "@jeswr/storage-client";
import { NamedNodeAs, NamedNodeFrom, SetFrom } from "@rdfjs/wrapper";
import { AclResource, Container } from "@solid/object";
import { DataFactory, Store } from "n3";
import { listedSize } from "../../../../lib/listed-size";
import { mapConcurrent } from "../../../../lib/parallel";
import { isStrongEtag } from "../../../../lib/strong-etag";
import { wacView } from "../../../../lib/wac-view";
import { wacOnlyFetch } from "../../../../shell/share/verified-wac-adapter";
import { uploadPodImage } from "../../../docs/lib/editor/image-upload";
import {
  ConcurrencyValidatorError,
  OutOfScopeError,
  ResourceDeleteError,
  ResourceWriteError,
} from "../../../docs/lib/model/errors";
import { deleteRdf, readRdf, writeRdf } from "../../../docs/lib/model/rdf-io";
import {
  discoverProfileLinks,
  discoverRegistrations,
  ensureTypeRegistrations,
} from "../../../docs/lib/model/type-index";
import { verifyPrivateIndexAccess } from "../../../docs/lib/model/type-index-access";
import { readSharing } from "../../../drive/lib/sharing";
import { NoteImageCleanup, type WaitingWrites } from "../image-cleanup";
import { notesMediaContainer } from "../images";
import { movedSuffix } from "../links";
import { mergeNotes } from "../merge";
import type { NoteCopies, NoteCopy } from "../offline/copies";
import { isNetworkFailure, markUnreachable } from "../offline/snapshot";
import { unfinishedUploads } from "../offline/uploads";
import { deleteLabel, mergeLabels } from "../organise/labels";
import { uploadRecording } from "../recordings";
import { createBrowserFiredStore, type FiredReminderStore } from "../reminders/fired-store";
import type { NoteRepeat } from "../reminders/repeat";
import { reminderKey } from "../reminders/scheduler";
import { type NoteAction, reduceNoteState } from "../state";
import {
  NoteCaptureUncertainError,
  NoteConflictError,
  NoteMoveBlockedError,
  NoteMoveCleanupError,
  NoteMoveUncertainError,
  NotePermissionError,
} from "./errors";
import {
  type BuildNoteInput,
  buildNote,
  type Note,
  NoteDoc,
  type NoteLocation,
  parseNote,
} from "./note";
import { digest, noteDigest } from "./note-digest";

/** The most names a create or a move tries before it gives up. */
export const MAX_CAPTURE_NAMES = 20;

/** Only a key just minted for this submission can take the short path. Never persisted. */
export type CaptureKey = { id: string; first: boolean };

const noteGone = (error: unknown) =>
  error instanceof RdfFetchError && (error.status === 404 || error.status === 410);

export interface StoredNote extends Note {
  etag: string | null;
  readOnly?: boolean | undefined;
  /** Local request/write order; independent of RDF dates and discarded on draft recovery. */
  localGeneration?: number;
}
/** A queued move records each attempted destination before sending any bytes. */
export interface NoteMoveProgress {
  copy: StoredNote | undefined;
  prepare: (note: Note) => void;
  verify: () => Promise<StoredNote>;
}
export interface NoteChanges {
  /** Restore saves retain the replaced title/body as a named revision atomically. */
  preserveCurrent?: boolean | undefined;
  title?: string;
  body?: string;
  labels?: readonly string[];
  reminder?: string | null;
  /** How often the reminder comes round; with a new reminder, absent means once. */
  repeat?: NoteRepeat | null;
}
/** What a note brought from another app already was there. */
export interface NoteOrigin {
  created?: string | undefined;
  updated?: string | undefined;
  archived?: boolean;
}
export interface NoteFailure {
  url: string;
  error: unknown;
}
export interface NotesStoreOptions {
  fetch: typeof fetch;
  podRoot: string;
  webId: string;
  /** A late upload must not put an account record back after sign-out. */
  active?: (() => boolean) | undefined;
  now?: () => Date;
  fired?: FiredReminderStore;
  /** Notes read before, kept on this device; without them every note is read on opening. */
  copies?: NoteCopies;
  /** Told after this store saved version `from` of a note as version `to` (null: unknown). */
  saved?: (url: string, from: string, to: string | null) => void;
  /**
   * Told when the pod has `after` where this store knew `before`: after a save from here, which
   * sent the text `sent`, or when a list finds a note changed.
   */
  changed?: (before: Note, after: StoredNote, sent?: string) => void;
  /** Told after a note was deleted for good. */
  deleted?: (url: string) => void;
}

/** Reads under way at once while a folder is opened. */
const LIST_READS = 8;
/**
 * A folder's times can be as coarse as a second and come from another clock, so a note changed
 * this recently is read again: the listing can't yet tell its next change from this one.
 */
const SETTLED_MS = 60_000;

/** How often a save starts again when the note changes elsewhere while it is being merged. */
const MERGE_ATTEMPTS = 3;

/** Where a move leaves a note; throws for a move that doesn't fit where it is. */
function stateAfter(note: StoredNote, action: NoteAction) {
  return reduceNoteState(
    note.location === "trashed"
      ? { status: "trashed", previous: note.previous ?? "active" }
      : { status: note.location },
    action,
  );
}

/**
 * Whether a note may be behind this error. A file that isn't a note, or was deleted since its
 * folder was listed, is none; a refusal or a server in trouble says nothing about what is there.
 */
function mayBeThere(error: unknown): boolean {
  const { status = 0 } = error as { status?: number };
  // 501: Community Solid Server has the file, and can't turn its kind into a note's.
  return [401, 403, 429].includes(status) || (status >= 500 && status !== 501);
}
/** How long a server that answered with an error is left alone before it is asked once more. */
const SECOND_TRY_MS = 500;

/** Account-scoped I/O; every caller and listing URL is checked before it is used. */
export class NotesStore {
  readonly containers: Readonly<Record<NoteLocation, string>>;
  readonly imageCleanup: NoteImageCleanup;
  private readonly uploads: ReturnType<typeof unfinishedUploads>;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => Date;
  private readonly podRoot: string;
  private readonly webId: string;
  private initialization?: Promise<void>;
  private generation = 0;
  /** What was last sent for a note without an answer: it may have been saved all the same. */
  private readonly unanswered = new Map<
    string,
    {
      words: Pick<Note, "title" | "body">;
      from: string | null;
      content: string;
      input: string;
    }
  >();
  /** Retry may still hold the exact note whose version we changed to cancel a late delete. */
  private readonly renewed = new WeakMap<StoredNote, StoredNote>();
  private readonly fired: FiredReminderStore | undefined;
  private readonly onSaved: NotesStoreOptions["saved"];
  private readonly onDeleted: NotesStoreOptions["deleted"];
  private readonly onChanged: NotesStoreOptions["changed"];
  private readonly copies: NoteCopies | undefined;
  private known?: Promise<Map<string, NoteCopy>>;
  /** Each note as this page last read or saved it. */
  private readonly seen = new Map<string, StoredNote>();
  /** Notes that the newest list of a folder left out, because they couldn't be read. */
  private readonly unread = new Set<string>();
  /** The list of each folder that was started last: an earlier one is never shown. */
  private readonly newest = new Map<NoteLocation, object>();

  constructor(options: NotesStoreOptions) {
    this.podRoot = normalizePodBase(options.podRoot);
    this.webId = options.webId;
    this.fired = options.fired;
    this.onSaved = options.saved;
    this.onDeleted = options.deleted;
    this.onChanged = options.changed;
    this.copies = options.copies;
    this.fetchImpl = refuseRedirects(markUnreachable(options.fetch));
    this.now = options.now ?? (() => new Date());
    const active = new URL("notes/", this.podRoot).href;
    this.containers = Object.freeze({
      active,
      archived: `${active}archive/`,
      trashed: `${active}.trash/`,
    });
    this.uploads = unfinishedUploads(this.webId, this.podRoot, options.active);
    this.imageCleanup = new NoteImageCleanup({
      podRoot: this.podRoot,
      fetch: this.fetchImpl,
      readNote: (url) => this.read(url),
    });
  }

  tidyUploads(isOnline: () => boolean, inUse: () => readonly string[], waiting: WaitingWrites) {
    return this.imageCleanup.tidyUploads(this.uploads, isOnline, inUse, waiting);
  }

  async uploadImage(file: Blob, id?: string): Promise<string> {
    if (id !== undefined && !/^[A-Za-z0-9-]{8,64}$/.test(id))
      throw new RangeError("Invalid upload ID");
    await this.ensureContainers();
    const media = notesMediaContainer(this.podRoot);
    const upload: typeof fetch = async (input, init) => {
      // The shared uploader otherwise turns every status into the same "Upload failed".
      const response = await this.fetchImpl(input, init);
      if (response.status === 403) {
        void response.body?.cancel().catch(() => {});
        throw new ResourceWriteError(String(input), response.status);
      }
      if (response.ok && init?.method === "PUT")
        await this.uploads.created(String(input), response.headers.get("etag"), file);
      return response;
    };
    return file.type.startsWith("audio/")
      ? uploadRecording(file, media, upload, id)
      : uploadPodImage(file, media, upload, id);
  }

  private scope(url: string, location?: NoteLocation): NoteLocation {
    const locations =
      location === undefined ? (Object.keys(this.containers) as NoteLocation[]) : [location];
    for (const candidate of locations)
      if (isDirectChild(url, this.containers[candidate])) return candidate;
    throw new OutOfScopeError(url, this.containers[location ?? "active"]);
  }

  /** How many notes the lists read last left out, because they couldn't be read. */
  get incomplete(): number {
    return this.unread.size;
  }

  /**
   * Whichever part of Notes reads a note tells of what others changed in it: the open note is
   * looked at every few seconds, and the lists may never see the version in between.
   */
  async read(url: string): Promise<StoredNote | undefined> {
    const note = await this.readNote(url);
    if (!note) return note;
    const before = this.seen.get(url);
    // An answer that was overtaken by a later read or save says nothing new.
    if (before && (before.localGeneration as number) > (note.localGeneration as number))
      return note;
    this.seen.set(url, note);
    if (before) this.onChanged?.(before, note);
    return note;
  }

  private async readNote(url: string): Promise<StoredNote | undefined> {
    const location = this.scope(url);
    const localGeneration = ++this.generation;
    let readOnly: boolean | undefined;
    const { dataset, etag } = await readRdf(url, async (input, init) => {
      const response = await this.fetchImpl(input, init);
      // Unknown (an anonymous-looking header) is not read-only: the server decides on save.
      const allow = wacAllowOf(response.headers);
      if (allow) readOnly = !allow.write;
      return response;
    });
    const note = parseNote(url, dataset, location);
    return (
      note && {
        ...note,
        etag: isStrongEtag(etag) ? etag : null,
        localGeneration,
        ...(readOnly === undefined ? {} : { readOnly }),
      }
    );
  }

  private async loadCopies(): Promise<Map<string, NoteCopy>> {
    const kept = (await this.copies?.load()) ?? [];
    return new Map(
      kept.map(({ url, stamp, note }) => [
        url,
        { url, stamp, note: { ...note, localGeneration: ++this.generation } },
      ]),
    );
  }

  /** The notes of a folder. A note it lists as it was when last read is not read again. */
  list(location: NoteLocation): Promise<StoredNote[]> {
    const turn = {};
    this.newest.set(location, turn);
    return this.readFolder(location, (missed) => {
      if (this.newest.get(location) !== turn) return;
      for (const url of this.unread)
        if (isDirectChild(url, this.containers[location])) this.unread.delete(url);
      for (const url of missed) this.unread.add(url);
    });
  }

  private async filesIn(container: string) {
    try {
      const { dataset } = await readRdf(container, this.fetchImpl);
      return containedResources(dataset, container).filter(
        (resource) => isDirectChild(resource.id, container) && !resource.isContainer,
      );
    } catch (error) {
      if (!(error instanceof RdfFetchError && error.status === 404)) throw error;
      return undefined;
    }
  }

  /** `tell` hears what was left out, for a list that is shown. */
  private async readFolder(
    location: NoteLocation,
    tell?: (missed: readonly string[]) => void,
  ): Promise<StoredNote[]> {
    this.known ??= this.loadCopies();
    const known = await this.known;
    const container = this.containers[location];
    const children = await this.filesIn(container);
    if (!children) {
      tell?.([]);
      return [];
    }
    const settled = Date.now() - SETTLED_MS;
    const fresh: NoteCopy[] = [];
    const missed: string[] = [];
    const read = await mapConcurrent(
      children,
      async (child) => {
        const url = child.id;
        const modified = child.modified?.getTime() ?? Number.NaN;
        // Without a time in the listing, nothing says whether the note changed.
        const stamp =
          modified < settled ? JSON.stringify([modified, listedSize(child) ?? null]) : "";
        const copy = known.get(url);
        // Also when it is not read now: the open note is, and is compared with this.
        if (copy && !this.seen.has(url)) this.seen.set(url, copy.note);
        if (stamp && copy?.stamp === stamp) return copy.note;
        try {
          const note = await this.read(url).catch(async (error) => {
            if (!mayBeThere(error)) throw error;
            await new Promise((resolve) => setTimeout(resolve, SECOND_TRY_MS));
            return this.read(url);
          });
          // Access can change without the note's own time changing.
          if (note && stamp && !note.readOnly) {
            const entry = { url, stamp, note };
            known.set(url, entry);
            fresh.push(entry);
          }
          return note;
        } catch (error) {
          // A lost connection says nothing about the note: leaving it out would show a list
          // without it, or no notes at all. The caller shows this device's copy instead.
          if (isNetworkFailure(error)) throw error;
          if (mayBeThere(error)) missed.push(url);
          return undefined;
        }
      },
      LIST_READS,
    );
    const listed = new Set(children.map((child) => child.id));
    const gone = [...known.keys()].filter(
      (url) => isDirectChild(url, container) && !listed.has(url),
    );
    for (const url of gone) {
      known.delete(url);
      this.seen.delete(url);
    }
    tell?.(missed);
    this.copies?.save(fresh, gone);
    return read.filter((note) => note !== undefined);
  }

  private async register(): Promise<void> {
    const { dataset: profile } = await readRdf(this.webId, this.fetchImpl);
    const existing = await discoverRegistrations(
      this.webId,
      profile,
      this.fetchImpl,
      this.podRoot,
      true,
    );
    if (
      existing.some(
        (registration) =>
          registration.forClass === DOCUMENT_CLASS &&
          registration.container === this.containers.active,
      )
    )
      return;
    const { privateIndexes } = await discoverProfileLinks(
      this.webId,
      profile,
      this.fetchImpl,
      this.podRoot,
      true,
    );
    // Notes does not create a missing index or modify the profile/preferences.
    if (!privateIndexes.length) return;
    await ensureTypeRegistrations({
      webId: this.webId,
      podRoot: this.podRoot,
      fetchImpl: this.fetchImpl,
      registrations: [{ forClass: DOCUMENT_CLASS, container: this.containers.active }],
    });
  }

  private ensureContainers(): Promise<void> {
    this.initialization ??= (async () => {
      for (const url of [...Object.values(this.containers), notesMediaContainer(this.podRoot)]) {
        const dataset = new Store();
        new Container(url, dataset, DataFactory).type.add(`${NS.LDP}BasicContainer`);
        try {
          await writeRdf(url, dataset, { createOnly: true, fetchImpl: this.fetchImpl });
        } catch {
          /* Existing containers and unsupported explicit creation are harmless. */
        }
      }
      try {
        await this.register();
      } catch {
        /* Discovery, permission or index failures must never prevent capture. */
      }
    })();
    return this.initialization;
  }

  /**
   * A note just written. Some servers (Community Solid Server) name no version in their answer,
   * and without one the note could not be changed again: it is read back, and its version taken
   * only while the pod still has these same words.
   */
  private async stored(note: Note, etag: string | null): Promise<StoredNote> {
    this.uploads.saved(note.body);
    const localGeneration = ++this.generation;
    if (isStrongEtag(etag)) {
      const saved = { ...note, etag, localGeneration };
      this.seen.set(note.url, saved);
      return saved;
    }
    // The note is saved whatever this finds: without a version, its next save merges.
    const latest = await this.read(note.url).catch(() => undefined);
    return {
      ...note,
      etag:
        latest && isStrongEtag(latest.etag) && noteDigest(latest) === noteDigest(note)
          ? latest.etag
          : null,
      localGeneration,
    };
  }

  private async allocate(
    container: string,
    filename: string,
    build: (url: string) => Store | Promise<Store>,
    taken?: ReadonlySet<string>,
  ): Promise<StoredNote> {
    const dot = filename.lastIndexOf(".");
    const stem = dot > 0 ? filename.slice(0, dot) : filename;
    const extension = dot > 0 ? filename.slice(dot) : "";
    for (let suffix = 1; suffix <= MAX_CAPTURE_NAMES; suffix++) {
      // A busy folder may already contain many notes with the same title.
      const ending = suffix === MAX_CAPTURE_NAMES ? crypto.randomUUID() : suffix;
      const name = `${stem}${suffix === 1 ? "" : `-${ending}`}${extension}`;
      if (taken?.has(name)) continue;
      const url = container + name;
      const location = this.scope(url);
      const dataset = await build(url);
      try {
        const { etag } = await writeRdf(url, dataset, {
          createOnly: true,
          fetchImpl: this.fetchImpl,
          prefixes: PREFIXES,
        });
        return await this.stored(parseNote(url, dataset, location) as Note, etag);
      } catch (error) {
        if (error instanceof ResourceWriteError && error.status === 412) continue;
        throw error;
      }
    }
    throw new Error("No free name for this note");
  }

  async create(input: NoteChanges = {}, origin: NoteOrigin = {}): Promise<StoredNote> {
    await this.ensureContainers();
    const container = this.containers[origin.archived ? "archived" : "active"];
    // Links follow the filename across moves. Leave each name in the other
    // folders to the note that already has it, including while it is in Trash.
    const elsewhere = await Promise.all(
      Object.values(this.containers)
        .filter((folder) => folder !== container)
        .map(
          async (folder) =>
            (await this.filesIn(folder))?.map(({ id }) => id.slice(folder.length)) ?? [],
        ),
    );
    return this.allocate(
      container,
      `${toSlug(input.title) || "note"}.ttl`,
      (url) =>
        buildNote(url, {
          ...input,
          title: input.title ?? "",
          creator: this.webId,
          created: origin.created,
          now: origin.updated === undefined ? this.now() : new Date(origin.updated),
        }),
      new Set(elsewhere.flat()),
    );
  }

  /**
   * Create a note at a name derived from `key`, so a retry can find the original.
   * The note records `key` as its identity (`dct:identifier`, kept across edits and
   * moves). A name already taken by the note with that identity (an earlier attempt whose answer
   * was lost) is adopted, even if it was edited since; any other resource there moves the note
   * on to the next suffixed name, and those names are checked the same way.
   */
  async createOnce(input: NoteChanges, key: string, first = false): Promise<StoredNote> {
    if (!/^[A-Za-z0-9-]{8,64}$/.test(key)) throw new RangeError("Invalid capture key");
    await this.ensureContainers();
    const stem = `${toSlug(input.title) || "note"}-${key.replaceAll("-", "").slice(0, 12).toLowerCase()}`;
    // For a new UUID there cannot be an earlier attempt. A name already seen in
    // any folder still belongs to that note. A collision at PUT also goes through
    // the full identity check, never an overwrite or a blind second create.
    const base = `${stem}.ttl`;
    const direct =
      first &&
      !Object.values(this.containers).some(
        (folder) => this.seen.has(folder + base) || this.unread.has(folder + base),
      );
    let checked = direct ? undefined : await this.findCapture(stem, key);
    if (checked?.existing) return checked.existing;
    for (let suffix = 1; suffix <= MAX_CAPTURE_NAMES; suffix++) {
      const name = suffix === 1 ? base : `${stem}-${suffix}.ttl`;
      if (checked?.taken.has(name)) continue;
      const saved = await this.tryCapture(input, key, name);
      if (saved) {
        if (!checked) return saved;
        // The create was acknowledged. A failed check or rollback from here
        // cannot be treated as an unsent capture and retried unattended.
        try {
          return await this.checkReplay(stem, key, saved);
        } catch (cause) {
          if (cause instanceof NoteCaptureUncertainError) throw cause;
          throw new NoteCaptureUncertainError({ cause });
        }
      }
      // A 412 can reach us before the folder lists the winner, or just as
      // the winner moves. Check the address itself before trusting a listing.
      const winner = await this.read(this.containers.active + name).catch((error) => {
        if (noteGone(error)) return null;
        throw error;
      });
      if (winner?.instanceId === key) return winner;
      if (!checked || winner === null) {
        checked = await this.findCapture(stem, key);
        if (checked.existing) return checked.existing;
        if (winner === null) throw new NoteCaptureUncertainError();
      }
    }
    // Not a network failure: the capture is marked failed instead of retried for ever.
    throw new Error("No free name for this note");
  }

  /** Moves keep the name or add a number (at the collision limit, a UUID). */
  private async findCapture(
    stem: string,
    key: string,
    except?: string,
    retry = true,
  ): Promise<{ existing: StoredNote | undefined; taken: Set<string> }> {
    const folders = await Promise.all(
      Object.values(this.containers).map(
        async (container) =>
          (await this.filesIn(container))?.filter(({ id }) => {
            if (id === except || !id.startsWith(container + stem)) return false;
            const tail = id.slice(container.length + stem.length);
            return tail === ".ttl" || movedSuffix(tail);
          }) ?? [],
      ),
    );
    let existing: StoredNote | undefined;
    const taken = new Set<string>();
    for (const { id } of folders.flat()) {
      taken.add(id.slice(id.lastIndexOf("/") + 1));
      let note: StoredNote | undefined;
      try {
        note = await this.read(id);
      } catch (error) {
        // It may have moved between the listing and the GET. Start the search
        // again once. A second disappearance cannot justify another write.
        if (retry && noteGone(error)) return this.findCapture(stem, key, except, false);
        throw error;
      }
      if (note?.instanceId !== key) continue;
      if (existing) throw new NoteCaptureUncertainError();
      existing = note;
    }
    return { existing, taken };
  }

  /**
   * If-None-Match guards one URL. A move can free that URL between the search and
   * the PUT. Only the unchanged write just acknowledged by this retry is ours
   * to retract. Never fold two pre-existing copies or replace the moved words.
   */
  private async checkReplay(stem: string, key: string, saved: StoredNote) {
    const { existing } = await this.findCapture(stem, key, saved.url);
    if (!existing) return saved;
    // Equal creation times can mean a move of this very PUT. Don't race the
    // mover's rollback by removing its source while both are still present.
    if (existing.created === saved.created) {
      const source = await this.fetchImpl(saved.url, { method: "HEAD", cache: "no-store" });
      if (source.status === 404 || source.status === 410) return existing;
      if (source.status === 403) throw new ResourceWriteError(saved.url, 403);
      throw new NoteCaptureUncertainError();
    }
    if (
      !isStrongEtag(existing.etag) ||
      !isStrongEtag(saved.etag) ||
      existing.creator !== saved.creator ||
      // If two replays created different active suffixes, only one can back out.
      (existing.location === "active" &&
        existing.created &&
        saved.created &&
        existing.created > saved.created)
    )
      throw new NoteCaptureUncertainError();
    await this.confirmVersion(existing);
    await this.remove(saved.url, saved.etag);
    this.seen.delete(saved.url);
    return existing;
  }

  private async tryCapture(input: NoteChanges, key: string, name: string) {
    const url = this.containers.active + name;
    const dataset = buildNote(url, {
      ...input,
      title: input.title ?? "",
      instanceId: key,
      creator: this.webId,
      now: this.now(),
    });
    try {
      const { etag } = await writeRdf(url, dataset, {
        createOnly: true,
        fetchImpl: this.fetchImpl,
        prefixes: PREFIXES,
      });
      return await this.stored(parseNote(url, dataset, "active") as Note, etag);
    } catch (error) {
      if (error instanceof ResourceWriteError && error.status === 412) return undefined;
      throw error;
    }
  }

  private input(note: Note): BuildNoteInput {
    return {
      ...note,
      priorRevisions: note.revisions,
      editor: this.webId,
      trashedAt: note.trashedAt,
      previousContainer: note.previous === undefined ? undefined : this.containers[note.previous],
      now: this.now(),
    };
  }

  private recordOverdueIdentity(previous: Note, saved: Note): void {
    if (!previous.reminder || previous.reminderId || !saved.reminderId || !saved.reminder) return;
    const now = this.now().getTime();
    if (Date.parse(saved.reminder) > now) return;
    // The pod write has already succeeded. Local storage must never delay it.
    void (async () => {
      await (this.fired ?? createBrowserFiredStore(this.webId)).markDelivered(
        reminderKey(saved),
        now,
      );
    })().catch(() => {});
  }

  /**
   * Save changes made to `note`. When the note was changed elsewhere since, both sets of changes
   * are kept where they touch different paragraphs, items, ticks or labels (see `../merge`); the
   * answer then differs from what was sent. Otherwise it is a `NoteConflictError`.
   */
  async save(note: Note, input: NoteChanges, etag: string | null): Promise<StoredNote> {
    let from = etag;
    let saved: StoredNote;
    try {
      // Never `null` to the pod: with no known version, look at what is there first.
      if (etag === null) throw new NoteConflictError(note.url);
      saved = await this.write(note, input, etag);
    } catch (error) {
      if (!(error instanceof NoteConflictError)) throw error;
      ({ saved, from } = await this.saveMerged(note, input, error, etag));
    }
    this.recordOverdueIdentity(note, saved);
    // A save always sends the version it replaces (writeRdf refuses one without).
    this.onSaved?.(note.url, from as string, saved.etag);
    this.seen.set(saved.url, saved);
    this.onChanged?.(note, saved, input.body);
    return saved;
  }

  private async saveMerged(
    note: Note,
    input: NoteChanges,
    conflict: NoteConflictError,
    etag: string | null,
  ): Promise<{ saved: StoredNote; from: string | null }> {
    const last = this.unanswered.get(note.url);
    let sent = last?.from === etag ? last : undefined;
    // A restore replaces the whole note. A retry can recognize the exact
    // restore that landed, but must never merge it into another version.
    if (input.preserveCurrent && !sent) throw conflict;
    for (let attempt = 1; ; attempt++) {
      const latest = await this.read(note.url).catch((error) => {
        // Moved or deleted since: the person decides, as for any other change they can't share.
        if (noteGone(error)) throw conflict;
        throw error;
      });
      // A deleted note's address can be reused. A different note there
      // must never inherit a pending edit, even when the words match.
      if (
        !latest ||
        !isStrongEtag(latest.etag) ||
        latest.instanceId !== note.instanceId ||
        latest.created !== note.created ||
        latest.creator !== note.creator
      )
        throw conflict;
      // A lost reply may be the only link between a queued move and the new
      // version. Only a read-back of the exact write can supply that link.
      if (sent && sent.from !== null && sent.content === noteDigest(latest)) {
        this.unanswered.delete(note.url);
        if (sent.input === digest(JSON.stringify(input))) return { saved: latest, from: sent.from };
        this.onSaved?.(note.url, sent.from, latest.etag);
      }
      if (input.preserveCurrent) throw conflict;
      // Two people set different reminders: neither can stand for the other.
      if (
        input.reminder !== undefined &&
        (latest.reminder !== note.reminder || latest.repeat !== note.repeat) &&
        (latest.reminder !== (input.reminder ?? undefined) ||
          latest.repeat !== (input.repeat ?? undefined))
      )
        throw conflict;
      // An earlier save of these same words, whose answer was lost, is not someone else's change.
      // An unanswered attempt only identifies the words. Preserve label
      // changes made meanwhile by still comparing labels with the original.
      const base =
        sent?.words.title === latest.title && sent.words.body === latest.body
          ? { ...note, ...sent.words }
          : note;
      const merged = mergeNotes(
        base,
        {
          title: input.title ?? note.title,
          body: input.body ?? note.body,
          labels: input.labels ?? note.labels,
        },
        latest,
      );
      if (!merged) throw conflict;
      try {
        return {
          saved: await this.write(latest, { ...input, ...merged }, latest.etag),
          from: latest.etag,
        };
      } catch (error) {
        if (!(error instanceof NoteConflictError) || attempt === MERGE_ATTEMPTS) throw error;
        sent = undefined;
      }
    }
  }

  /** The scheduler identifies through the same guarded write, then claims delivery. */
  async identifyReminder(note: StoredNote): Promise<StoredNote | undefined> {
    if (note.reminderId) return note;
    try {
      return await this.write(note, {}, note.etag);
    } catch (error) {
      if (error instanceof NoteConflictError) return this.read(note.url);
      throw error;
    }
  }

  private async write(note: Note, input: NoteChanges, etag: string | null): Promise<StoredNote> {
    this.scope(note.url, note.location);
    const dataset = buildNote(note.url, {
      ...this.input(note),
      ...(input.reminder === undefined ? {} : { repeat: undefined }),
      ...input,
      beforeRestore: input.preserveCurrent ? { title: note.title, body: note.body } : undefined,
    });
    const sent = { title: input.title ?? note.title, body: input.body ?? note.body };
    try {
      const written = await writeRdf(note.url, dataset, {
        etag,
        fetchImpl: this.fetchImpl,
        prefixes: PREFIXES,
      });
      this.unanswered.delete(note.url);
      return await this.stored(parseNote(note.url, dataset, note.location) as Note, written.etag);
    } catch (error) {
      // Some storage answers "gone" rather than 412 when the note moved.
      // Take the draft through the same conflict recovery, never recreate its URL.
      if (error instanceof ResourceWriteError && [404, 410, 412].includes(error.status))
        throw new NoteConflictError(note.url, { cause: error });
      if (error instanceof ResourceWriteError && error.status === 403)
        throw new NotePermissionError(note.url, ++this.generation, error);
      this.unanswered.set(note.url, {
        words: sent,
        from: etag,
        content: noteDigest(parseNote(note.url, dataset, note.location) as Note),
        input: digest(JSON.stringify(input)),
      });
      throw error;
    }
  }

  private validator(url: string, etag: string | null): void {
    if (typeof etag !== "string" || !/^"[\x21\x23-\x7e\x80-\xff]*"(?![\s\S])/u.test(etag))
      throw new ConcurrencyValidatorError(url);
  }

  /** A server may ignore a read precondition. Also compare the version it actually returned. */
  private async confirmVersion(note: StoredNote, beforeDelete = false) {
    const head = await this.fetchImpl(note.url, {
      method: "HEAD",
      cache: "no-store",
      headers: { "if-match": note.etag as string },
    });
    if ([404, 410, 412].includes(head.status)) throw new NoteConflictError(note.url);
    if (!head.ok) throw new ResourceWriteError(note.url, head.status);
    const etag = head.headers.get("etag");
    if (etag === note.etag) return;
    // The source gets a second, mandatory If-Match on DELETE. A server
    // that omits the HEAD validator still has to enforce that condition.
    if (!etag && beforeDelete) return;
    // A few servers only identify the version on a full read.
    if (!etag && (await this.readNote(note.url))?.etag === note.etag) return;
    throw new NoteConflictError(note.url);
  }

  private async remove(url: string, etag: string | null): Promise<void> {
    this.validator(url, etag);
    try {
      await deleteRdf(url, (input, init) => {
        const headers = new Headers(init?.headers);
        headers.set("if-match", etag as string);
        return this.fetchImpl(input, { ...init, headers });
      });
    } catch (error) {
      if (error instanceof ResourceDeleteError && error.status === 412)
        throw new NoteConflictError(url, { cause: error });
      throw error;
    }
  }

  async move(
    original: StoredNote,
    action: NoteAction,
    progress?: NoteMoveProgress,
  ): Promise<StoredNote> {
    const note = this.renewed.get(original) ?? original;
    this.scope(note.url, note.location);
    const state = stateAfter(note, action);
    if (state.status === note.location) return note;
    const sourceEtag = note.etag;
    await this.assertMovable(note);
    await this.ensureContainers();
    // A return to this address must not recreate the same bytes and ETag, even
    // when the clock has stood still or gone backwards since the last move.
    const movedAt = new Date(
      Math.max(this.now().getTime(), note.modified ? Date.parse(note.modified) + 1 : -Infinity),
    );
    const filename = new URL(note.url).pathname.split("/").at(-1) as string;
    if (progress?.copy) this.scope(progress.copy.url, state.status);
    let moved =
      progress?.copy ??
      (await this.allocate(this.containers[state.status], filename, (url) => {
        // Relink every entity, including foreign/imported IDs, without carrying a
        // predecessor back into the old resource. No content revision is added by a move.
        const revisions: Revision[] = note.revisions.map((revision, index) => ({
          ...revision,
          id: revision.id.startsWith(`${note.url}#`)
            ? `${url}${revision.id.slice(note.url.length)}`
            : `${url}#imported-${index}`,
        }));
        for (const [index, revision] of revisions.entries())
          revision.wasRevisionOf = revisions[index + 1]?.id;
        const dataset = buildNote(url, {
          ...this.input(note),
          priorRevisions: revisions,
          now: new Date(revisions[0]?.generatedAt ?? note.modified ?? this.now()),
          reminder: state.status === "trashed" ? null : note.reminder,
          trashedAt: state.status === "trashed" ? this.now() : undefined,
          previousContainer:
            state.status === "trashed" ? this.containers[state.previous] : undefined,
        });
        new NoteDoc(documentSubject(url), dataset, DataFactory).modified = movedAt;
        if (progress) progress.prepare(parseNote(url, dataset, state.status) as Note);
        return dataset;
      }));
    // After an interruption the original might be the only intact copy.
    // Re-read the recorded destination immediately before deleting anything.
    if (progress) moved = await progress.verify();
    // With no usable PUT validator, stored() only supplies one for the
    // exact note we sent. A failed or different read must keep the source.
    if (!isStrongEtag(moved.etag))
      throw new NoteMoveUncertainError(note.url, moved.url, {
        cause: new ConcurrencyValidatorError(moved.url),
      });
    // A second device may have moved or replaced the destination while the
    // PUT reply was on its way. The offline path already re-read it above.
    if (!progress) {
      try {
        await this.confirmVersion(moved);
      } catch (cause) {
        throw new NoteMoveUncertainError(note.url, moved.url, { cause });
      }
    }
    this.recordOverdueIdentity(note, moved);
    let deleting = false;
    try {
      // If another device moved the source during our copy, retract only
      // our own fresh, unchanged copy. A resumed move may have sent DELETE
      // already and follows its recorded recovery path.
      if (!progress?.copy) await this.confirmVersion(note, true);
      deleting = true;
      await this.remove(note.url, sourceEtag);
    } catch (error) {
      // Once sent, only explicit precondition/auth refusals establish that DELETE did not commit.
      const refused =
        !deleting ||
        error instanceof NoteConflictError ||
        (error instanceof ResourceDeleteError && (error.status === 401 || error.status === 403));
      if (!refused) {
        // Gateway/server failures can also hide a committed DELETE.
        // A different validator belongs to a replacement at the same slug. Keep
        // the original's destination; existence alone cannot justify rollback.
        try {
          const source = await readRdf(note.url, this.fetchImpl);
          const document = new NoteDoc(documentSubject(note.url), source.dataset, DataFactory);
          if ((source.etag !== null && source.etag !== sourceEtag) || document.body !== note.body)
            return moved;
          // Seeing the old version doesn't mean its DELETE has finished. Change
          // only the date on the exact dataset we read. If the DELETE wins or
          // a different strong validator isn't confirmed, keep the other copy.
          document.modified = movedAt;
          const { etag } = await writeRdf(note.url, source.dataset, {
            etag: source.etag,
            fetchImpl: this.fetchImpl,
            prefixes: PREFIXES,
            readBack: true,
          });
          this.validator(note.url, etag);
          if (etag === sourceEtag) throw new ConcurrencyValidatorError(note.url);
          this.renewed.set(original, { ...note, etag, modified: movedAt.toISOString() });
          this.onSaved?.(note.url, sourceEtag as string, etag);
        } catch (verification) {
          if (noteGone(verification)) return moved;
          throw new NoteMoveUncertainError(note.url, moved.url, {
            cause: new AggregateError([error, verification]),
          });
        }
      }
      try {
        await this.remove(moved.url, moved.etag);
      } catch (cleanup) {
        throw new NoteMoveCleanupError(moved.url, [error, cleanup], {
          cause: error,
        });
      }
      throw error;
    }
    return moved;
  }

  /**
   * Where a move puts the note when its name is free there (a taken name gets a suffix);
   * undefined when the move leaves it in place or no longer fits where it is.
   */
  destinationOf(note: StoredNote, action: NoteAction["type"]): string | undefined {
    let state: ReturnType<typeof reduceNoteState>;
    try {
      state = stateAfter(note, { type: action });
    } catch {
      return undefined;
    }
    if (state.status === note.location) return undefined;
    return `${this.containers[state.status]}${new URL(note.url).pathname.split("/").at(-1)}`;
  }

  archive(note: StoredNote): Promise<StoredNote> {
    return this.move(note, { type: "archive" });
  }
  unarchive(note: StoredNote): Promise<StoredNote> {
    return this.move(note, { type: "unarchive" });
  }
  trash(note: StoredNote): Promise<StoredNote> {
    return this.move(note, { type: "trash" });
  }
  restore(note: StoredNote): Promise<StoredNote> {
    return this.move(note, { type: "restore" });
  }

  /** Preflight conversions before they create content in another app. Moves check again. */
  async assertMovable(note: StoredNote): Promise<void> {
    this.scope(note.url, note.location);
    this.validator(note.url, note.etag);
    await this.assertUnshared(note.url);
  }

  async deleteForever(url: string, etag: string | null): Promise<void> {
    this.scope(url, "trashed");
    this.validator(url, etag);
    await this.assertUnshared(url);
    await this.remove(url, etag);
    this.onDeleted?.(url);
  }

  /** Remove only a verified owner-only own ACL before returning to private inheritance. */
  private async assertUnshared(url: string): Promise<void> {
    try {
      const http = wacOnlyFetch(wacView(this.fetchImpl, this.podRoot));
      const head = await http(url, { method: "HEAD", cache: "no-store" });
      const links = [...(head.headers.get("link") ?? "").matchAll(/<([^>]+)>\s*;\s*rel="acl"/g)];
      if (head.ok && links.length === 1 && links[0]?.[1] === `${url}.acl`) {
        const acl = await http(`${url}.acl`, { cache: "no-store" });
        if (acl.status === 404) return;
        if (acl.ok) {
          const etag = acl.headers.get("etag");
          this.validator(`${url}.acl`, etag);
          const dataset = await parseRdf(await acl.text(), acl.headers.get("content-type"), {
            baseIRI: `${url}.acl`,
          });
          // Use the sharing adapter's projection to reject unsupported/malformed WAC.
          const state = readSharing({
            access: {
              resource: url,
              documents: [
                {
                  model: "wac",
                  source: `${url}.acl`,
                  governingResource: url,
                  inherited: false,
                  dataset,
                },
              ],
            },
          });
          const ownerOnly = [...new AclResource(dataset, DataFactory).authorizations].every(
            (auth) =>
              [...auth.agent].every((agent) => agent === this.webId) &&
              !auth.agentClass.size &&
              !auth.origin.size &&
              !SetFrom.subjectPredicate(
                auth,
                "http://www.w3.org/ns/auth/acl#agentGroup",
                NamedNodeAs.string,
                NamedNodeFrom.string,
              ).size,
          );
          if (ownerOnly && state.people.some((person) => person.webId === this.webId)) {
            // Verify the policy that would apply AFTER deletion, skipping only this
            // own ACL so the existing verifier checks the nearest container defaults.
            await verifyPrivateIndexAccess(url, this.webId, this.podRoot, (input, init) =>
              String(input) === `${url}.acl`
                ? Promise.resolve(new Response(null, { status: 404 }))
                : http(input, { ...init, cache: "no-store" }),
            );
            const removed = await http(`${url}.acl`, {
              method: "DELETE",
              headers: { "if-match": etag as string },
            });
            if (removed.ok) return;
          }
        }
      }
    } catch (cause) {
      throw new NoteMoveBlockedError(url, { cause });
    }
    throw new NoteMoveBlockedError(url);
  }

  async purgeTrash(olderThanDays = 30): Promise<{ deleted: string[]; failed: NoteFailure[] }> {
    if (!Number.isFinite(olderThanDays) || olderThanDays < 0)
      throw new RangeError("Retention days must be nonnegative and finite");
    const cutoff = this.now().getTime() - olderThanDays * 86_400_000;
    const deleted: string[] = [];
    const failed: NoteFailure[] = [];
    for (const note of await this.readFolder("trashed")) {
      if (note.trashedAt === undefined || !(Date.parse(note.trashedAt) < cutoff)) continue;
      try {
        await this.deleteForever(note.url, note.etag);
        deleted.push(note.url);
      } catch (error) {
        failed.push({ url: note.url, error });
      }
    }
    return { deleted, failed };
  }

  private async labels(
    change: (notes: readonly StoredNote[]) => StoredNote[],
  ): Promise<NoteFailure[]> {
    const notes = [...(await this.readFolder("active")), ...(await this.readFolder("archived"))];
    const changed = change(notes);
    const failed: NoteFailure[] = [];
    for (const [index, note] of changed.entries()) {
      if (note === notes[index]) continue;
      try {
        await this.save(note, { labels: note.labels }, note.etag);
      } catch (error) {
        failed.push({ url: note.url, error });
      }
    }
    return failed;
  }

  renameLabelEverywhere(from: string, to: string): Promise<NoteFailure[]> {
    return this.labels((notes) => mergeLabels(notes, from, to));
  }
  deleteLabelEverywhere(label: string): Promise<NoteFailure[]> {
    return this.labels((notes) => deleteLabel(notes, label));
  }
}

export function createNotesStore(options: NotesStoreOptions): NotesStore {
  return new NotesStore(options);
}
