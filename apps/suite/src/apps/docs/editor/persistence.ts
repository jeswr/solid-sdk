// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6

import { RdfFetchError } from "@jeswr/fetch-rdf";
import {
  addedChipRefs,
  type ChipRef,
  htmlChipRefs,
  notifySavedChips,
} from "@jeswr/suite-sdk/chips";
import { toast } from "@jeswr/suite-ui";
import { type SolidPersistence, SolidUpdateStore } from "@jeswr/y-solid";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import {
  type Editor,
  generateHTML,
  getHTMLFromFragment,
  getSchema,
  type JSONContent,
} from "@tiptap/react";
import {
  prosemirrorJSONToYDoc,
  updateYFragment,
  yDocToProsemirrorJSON,
  ySyncPluginKey,
} from "@tiptap/y-tiptap";
import { IndexeddbPersistence, storeState } from "y-indexeddb";
import {
  applyUpdate,
  Doc,
  encodeStateAsUpdate,
  encodeStateVector,
  mergeUpdates,
  UndoManager,
} from "yjs";
import { appFolderFetch } from "@/lib/app-folder";
import { type LocalEdits, watchLocalEdits } from "@/lib/live/local";
import { registerOpenCopy, signedOutHere } from "@/lib/session/open-copies";
import type { PodSession } from "@/lib/session/pod-session";
import { createSolidDriveClient } from "../../drive/lib/client/client";
import { chipPeople } from "../lib/editor/chip-people";
import {
  embedFootnotes,
  footnoteMap,
  footnotesOf,
  withFootnotes,
  writeFootnotes,
} from "../lib/editor/footnotes";
import { deriveTitle, type SaveState, wordCount } from "../lib/editor/logic";
import {
  embeddedPageSetup,
  embedPageSetup,
  type PageSetup,
  pageMap,
  pageSetup,
  readPageSetup,
  writePageSetup,
} from "../lib/editor/page-setup";
import { parseDocumentHtml } from "../lib/editor/parse-html";
import {
  acknowledgeTitle,
  editTitle,
  mergeTitle,
  observeTitle,
  resolveTitle,
  type TitleState,
} from "../lib/editor/title-merge";
import { AutomaticVersions } from "../lib/editor/versions";
import {
  type BuildDocumentInput,
  type CreatePreparation,
  createDocsStore,
  type DocsStore,
  docContainerUrls,
  documentUpdateLocation,
  isDirectChild,
  ResourceReadError,
  ResourceWriteError,
  type StoredDocument,
  TitleConflictError,
} from "../lib/model";
import { isRefusal } from "../lib/model/errors";
import {
  DocumentReplacedError,
  incarnationMirror,
  sameIncarnation,
} from "../lib/model/incarnation";
import { DocumentVersionStore } from "../lib/model/versions";
import { CollaborativeProvider, documentServices, type Services } from "./collaboration";
import { copyDocument } from "./copy";
import { documentEdit } from "./document-edit";
import { documentScopedFetch } from "./document-fetch";
import { claimDraftStorage, draftMirrorName, placeDraft, withDraftLock } from "./drafts";
import { baseExtensions } from "./extensions";
import { hasUnconfirmedLocalState, loadPersistedLocalState } from "./local-state";
import { updateMirrorMetadata } from "./mirror-metadata";
import {
  hasTitleIntent,
  mergePendingEdits,
  type PendingEdit,
  pendingEditMetadata,
  pendingEdits,
} from "./pending-edits";
import { imageAddresses, resumePictures } from "./pending-pictures";
import { pictureOwner } from "./picture-queue";
import { letGoOfPictures } from "./picture-uploads";
import { DocumentProvider } from "./provider";
import { DocumentUpdateStore, InactiveLogError } from "./update-store";

class InvalidSnapshotError extends Error {}

interface PendingRecovery {
  key: string;
  title: string;
  source: StoredDocument;
  json: JSONContent;
  page?: PageSetup;
  reservation?: StoredDocument;
  update?: number[];
}

/** How often a document that refuses its writer is asked again whether it takes the changes. */
export const REFUSED_RETRY_MS = 30_000;
/** Someone who types without a pause for this long has a file made meanwhile. */
const LONGEST_DRAFT_MS = 15_000;
/** One owner for the CRDT, mirrors and serial snapshot queue, independent of React mounts. */
/** A reconnect pending this long is presumed hung and no longer shared. */
export const RECONNECT_STALE_MS = 120_000;
export class DocumentPersistence {
  doc = new Doc();
  private readonly automaticVersions = new AutomaticVersions();
  recoveredCopy: string | undefined;
  switchingLog = false;
  private mirrorRestart: Promise<void> | undefined;
  private mirrorGeneration = 0;
  readonly store: DocsStore;
  local: IndexeddbPersistence | undefined;
  provider: SolidPersistence | CollaborativeProvider | undefined;
  private services?: Services;
  get notifyAgents() {
    return this.services?.notifyAgents ?? false;
  }
  get collaboration() {
    return this.provider instanceof CollaborativeProvider ? this.provider : undefined;
  }
  stored: StoredDocument | undefined;
  private readonly addedMentions = new Map<string, ChipRef>();
  private titleState: TitleState | undefined;
  title = "";
  /**
   * What the editor shows, as HTML and as JSON. Each is worked out when it is first asked for:
   * doing it for every letter made typing in a long document slow.
   */
  get body(): string {
    this.html ??= this.drawn
      ? getHTMLFromFragment(this.drawn.content, this.drawn.type.schema)
      : "<p></p>";
    return this.html;
  }
  set body(body: string) {
    this.tree = this.json;
    this.drawn = undefined;
    this.html = body;
  }
  get json(): JSONContent {
    this.tree ??= (this.drawn?.toJSON() as JSONContent | undefined) ?? {
      type: "doc",
      content: [{ type: "paragraph" }],
    };
    return this.tree;
  }
  set json(json: JSONContent) {
    this.html = this.body;
    this.drawn = undefined;
    this.tree = json;
  }
  /** The editor's document; `html` and `tree` are what has been made of it, or stand alone. */
  private drawn: ProseMirrorNode | undefined;
  private html: string | undefined;
  private tree: JSONContent | undefined;
  /** The HTML this session saved last. */
  private savedBody: string | undefined;
  state: SaveState = "saving";
  lastSaved = Date.now();
  conflict: TitleConflictError | undefined;
  /** Reading was refused too: only the changes kept on this device can still be saved. */
  closedToReader = false;
  /** A document that had stopped taking changes takes them again: open it afresh. */
  writableAgain = false;
  /** Keep the server snapshot separate until the user handles the local draft. */
  accessConflict: StoredDocument | undefined;
  readOnly = false;
  /**
   * The pod no longer takes this account's changes. They stay on this device, and are sent when
   * it does; until then the person can keep them as a document of their own.
   */
  refused = false;
  /** Set while a refused document is asked again, the only time anything is sent to it. */
  private asking = false;
  private keeping = false;
  online = true;
  trashed = false;
  private creation: "draft" | "creating" | "created" = "draft";
  private draftMirror: IndexeddbPersistence | undefined;
  private readonly previousMirrors = new Set<IndexeddbPersistence>();
  private readonly mirrorChannels = new WeakMap<IndexeddbPersistence, LocalEdits>();
  private pendingEdit: PendingEdit | undefined;
  private pendingSource: IndexeddbPersistence | undefined;
  private readonly observedPending = new WeakMap<IndexeddbPersistence, string>();
  private pendingRecovery: PendingRecovery | undefined;
  private readonly editOwner = crypto.randomUUID();
  private offlineCopy = false;
  private destroyed: Promise<void> | undefined;
  private backgroundCleanup: (() => void) | undefined;
  private version = 0;
  private savedVersion = 0;
  /** The saved edit that version history has been offered. */
  private offeredVersion = 0;
  /** How many updates the document held when it opened: the same count means nothing was edited. */
  private openedUpdates = -1;
  private localVersion = -1;
  private localGeneration = -1;
  private localUpdates = -1;
  private localEdit: string | undefined;
  private localFailure = false;
  get localState(): SaveState {
    if (
      this.localVersion === this.version &&
      this.localGeneration === this.mirrorGeneration &&
      this.localUpdates === this.updates
    )
      return "saved";
    return this.localFailure ? "retrying" : "saving";
  }
  get hasUnsavedChanges(): boolean {
    return !this.readOnly && this.version > 0 && this.localState !== "saved";
  }
  /** Whether the document itself lacks something written here. */
  get hasUnsentChanges(): boolean {
    return this.version !== this.savedVersion;
  }
  private draftedAt: number | undefined;
  private dirtySince: number | undefined;
  /** A new document whose title is still being typed: nothing but a pause or the person saves it. */
  private naming = false;
  private invalidVersion: number | undefined;
  private tail: Promise<void> | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** The reconnect in flight and when it started; callers share it (single flight). */
  private reconnecting: { run: Promise<void>; started: number } | undefined;
  private stopped = false;
  private opened = false;
  /** The address this document was opened by; it may be in the pod of whoever shared it. */
  private address: string | undefined;
  private needsFullState = false;
  private providerError: Error | undefined;
  private updates = 0;
  private compactionUpdates = 0;
  private bytes = 0;
  notify = () => {};
  onCreated: (url: string) => void = () => {};
  /** Only the mounted editor knows whether it can open sharing. */
  shareFromFolder: (() => void) | undefined;
  constructor(
    readonly session: PodSession,
    readonly draftId: string = crypto.randomUUID(),
    private readonly capabilities?: Parameters<typeof documentServices>[1],
    private readonly draftDefaults?: { paper: PageSetup; folder?: string },
  ) {
    const keepaliveFetch: typeof fetch = (input, init) => {
      const body = init?.body;
      const fits =
        typeof body === "string" && new TextEncoder().encode(body).byteLength <= 60 * 1024;
      return session.fetch(input, {
        ...init,
        ...(fits && init?.method === "PUT" ? { keepalive: true } : {}),
      });
    };
    this.store = createDocsStore({
      podRoot: session.storageUrl,
      webId: session.webId,
      fetchImpl: appFolderFetch(session, "docs", keepaliveFetch),
      opened: () => this.address,
    });
    this.trackUpdates();
  }
  private trackUpdates() {
    this.doc.on("update", (update: Uint8Array) => {
      this.updates++;
      this.compactionUpdates++;
      this.bytes += update.byteLength;
    });
    // A page-only edit, including Undo or Redo, does not change the editor's text.
    pageMap(this.doc).observe((_event, transaction) => {
      if (
        transaction.local &&
        this.opened &&
        !this.readOnly &&
        (transaction.origin === ySyncPluginKey || transaction.origin instanceof UndoManager)
      )
        this.markDirty();
    });
    // The editor reports what changes in the text. A note is written beside it.
    footnoteMap(this.doc).observeDeep((_events, transaction) => {
      if (transaction.local && this.opened && !this.readOnly) this.markDirty();
    });
  }
  private createMirror(name: string) {
    const generation = this.mirrorGeneration;
    const mirror = new IndexeddbPersistence(name, this.doc);
    const channel = watchLocalEdits(
      `suite.docs:${JSON.stringify([this.session.webId, name])}`,
      () => {
        if (
          !this.opened ||
          this.readOnly ||
          this.stopped ||
          (mirror !== this.local && !this.previousMirrors.has(mirror))
        )
          return;
        void this.refreshLocalState()
          .then(() => {
            if (this.stopped || this.session.active?.() === false) return;
            this.notify();
            return this.naming ? undefined : this.flush();
          })
          .catch((error: unknown) => {
            if (this.stopped || this.session.active?.() === false) return;
            this.state = error instanceof InvalidSnapshotError ? "failed" : "retrying";
            if (this.state === "retrying") this.scheduleRetry();
            this.notify();
          });
      },
      () => this.session.active?.() !== false,
    );
    if (channel) {
      this.mirrorChannels.set(mirror, channel);
      const destroy = mirror.destroy.bind(mirror);
      mirror.destroy = () => {
        channel.close();
        return destroy();
      };
    }
    // Test doubles of the copy may have no database.
    void mirror._db?.then(
      (database) =>
        database?.addEventListener("versionchange", ({ newVersion }) => {
          if (newVersion === null) this.copyDeleted();
        }),
      () => {},
    );
    const save = mirror._storeUpdate;
    this.doc.off("update", save);
    mirror._storeUpdate = (update, origin: unknown) => {
      try {
        save(update, origin);
      } catch (error) {
        if (!(error instanceof DOMException && error.name === "InvalidStateError")) throw error;
        if (generation !== this.mirrorGeneration || mirror !== this.local) return;
        // Let the remaining Yjs listeners (including the pod provider) receive
        // this edit. Reopening seeds the mirror from the still-live Y.Doc.
        void this.restartMirror(mirror)
          .then(() => (generation === this.mirrorGeneration ? this.writePending() : undefined))
          .catch(() => {
            if (generation !== this.mirrorGeneration) return;
            this.state = "retrying";
            this.scheduleRetry();
            this.notify();
          });
      }
    };
    this.doc.on("update", mirror._storeUpdate);
    return mirror;
  }
  /**
   * A copy deleted while its account is signed in is made again (`restartMirror`), so nothing
   * unsaved is lost. After signing out, "Discard" is what deletes a copy with unsaved words: this
   * page may still have the document in memory, and must not put them back.
   */
  private copyDeleted() {
    if (this.session.active?.() !== false || !signedOutHere(this.session.webId)) return;
    void this.destroy().catch(() => {});
  }
  private restartMirror(mirror: IndexeddbPersistence) {
    if (mirror !== this.local) return Promise.resolve();
    const generation = this.mirrorGeneration;
    this.mirrorRestart ??= (async () => {
      await mirror.destroy();
      if (this.stopped || generation !== this.mirrorGeneration || mirror !== this.local) return;
      this.local = this.createMirror(mirror.name);
      await this.local.whenSynced;
      await storeState(this.local, true);
    })().finally(() => {
      this.mirrorRestart = undefined;
    });
    return this.mirrorRestart;
  }
  private async withMirror<T>(
    action: (mirror: IndexeddbPersistence) => Promise<T>,
  ): Promise<T | undefined> {
    const generation = this.mirrorGeneration;
    await this.mirrorRestart;
    if (generation !== this.mirrorGeneration) return undefined;
    const mirror = this.local;
    if (!mirror) return undefined;
    try {
      const result = await action(mirror);
      return generation === this.mirrorGeneration ? result : undefined;
    } catch (error) {
      if (generation !== this.mirrorGeneration) return undefined;
      if (!(error instanceof DOMException && error.name === "InvalidStateError")) throw error;
      await this.restartMirror(mirror);
      return generation === this.mirrorGeneration && this.local ? action(this.local) : undefined;
    }
  }
  /** What each open copy on this device has certainly stored, as a Yjs state vector. */
  private readonly storedIn = new WeakMap<IndexeddbPersistence, Uint8Array>();
  private async writePending(transfer = false) {
    const edit = this.pendingEdit;
    const encodedEdit = JSON.stringify(edit);
    if (this.localState === "saved" && this.localEdit === encodedEdit) return;
    const generation = this.mirrorGeneration;
    const version = this.version;
    const updates = this.updates;
    let committed: boolean | undefined;
    let written: IndexeddbPersistence | undefined;
    const state = encodeStateVector(this.doc);
    try {
      committed = await this.withMirror((mirror) => {
        written = mirror;
        return updateMirrorMetadata(
          mirror,
          (current) => {
            if (!edit) return {};
            return mergePendingEdits(
              current,
              edit,
              this.editOwner,
              transfer || (this.pendingSource !== undefined && this.pendingSource !== this.local),
            );
          },
          () => generation === this.mirrorGeneration,
          undefined,
          // Only what the copy lacks: the whole of a long document for each letter filled the
          // copy with hundreds of them, and every save read them all.
          { localUpdate: encodeStateAsUpdate(this.doc, this.storedIn.get(mirror)) },
        );
      });
    } catch (error) {
      if (generation === this.mirrorGeneration && version === this.version)
        this.localFailure = true;
      throw error;
    }
    if (committed && written) this.storedIn.set(written, state);
    // Request success and Yjs' fire-and-forget writes do not establish durability.
    // Only this transaction's commit covers both the body and pending title intent.
    if (
      committed &&
      generation === this.mirrorGeneration &&
      version === this.version &&
      updates === this.updates
    ) {
      this.pendingSource = this.local;
      this.localVersion = version;
      this.localGeneration = generation;
      this.localUpdates = updates;
      this.localEdit = encodedEdit;
      this.localFailure = false;
      this.notify();
    }
    if (edit && !this.stopped && generation === this.mirrorGeneration && this.local)
      this.mirrorChannels.get(this.local)?.saved();
  }
  private async clearPending(title: string, confirmed: Uint8Array, copiedInstead = false) {
    const generation = this.mirrorGeneration;
    // The copy is emptied then, so it holds nothing that a later change could build on.
    if (copiedInstead && this.local) this.storedIn.delete(this.local);
    let cleared = await this.withMirror((mirror) =>
      updateMirrorMetadata(
        mirror,
        (current) => {
          const edits = pendingEdits(current);
          if (!edits.length) return pendingEditMetadata([]);
          if (!edits.some((edit) => edit.title === title)) return undefined;
          return pendingEditMetadata(edits.filter((edit) => edit.title !== title));
        },
        () => generation === this.mirrorGeneration,
        confirmed,
        { copiedInstead },
      ),
    );
    for (const mirror of this.previousMirrors) {
      const acknowledged = await updateMirrorMetadata(
        mirror,
        (current) => {
          const edits = pendingEdits(current);
          // This tab's own earlier title was replaced by the one just saved. Left behind, it
          // came back on the next visit as a clash between the author's own two titles.
          const remaining = edits.filter(
            (edit) => edit.title !== title && edit.owner !== this.editOwner && hasTitleIntent(edit),
          );
          if (remaining.length === edits.length && remaining.length) return undefined;
          return {
            ...pendingEditMetadata(remaining),
            ...(mirror === this.draftMirror
              ? { promoted: (this.stored as StoredDocument).url }
              : {}),
          };
        },
        () => generation === this.mirrorGeneration,
        confirmed,
        { copiedInstead },
      );
      if (acknowledged) {
        if (mirror === this.draftMirror) this.draftMirror = undefined;
      } else cleared = false;
    }
    return cleared;
  }
  private captureDoc() {
    this.json = yDocToProsemirrorJSON(this.doc) as JSONContent;
    try {
      this.body = generateHTML(this.json, baseExtensions(this.session.fetch));
    } catch {
      throw new InvalidSnapshotError(
        "The document contains unsupported content and couldn't be saved",
      );
    }
  }
  /** All publishers refresh the same durable state, including retired draft mirrors. */
  private async refreshLocalState(adoptPending = true) {
    const before = this.updates;
    await this.loadPreviousMirrors();
    const changed = await this.withMirror((mirror) => loadPersistedLocalState(this.doc, mirror));
    const followPending = () =>
      adoptPending &&
      (this.version === this.savedVersion || this.pendingEdit?.owner !== this.editOwner);
    if (followPending()) await this.readPending(false);
    let merged = changed;
    for (const mirror of this.previousMirrors) {
      merged = (await loadPersistedLocalState(this.doc, mirror)) || merged;
    }
    if (merged || this.updates !== before) {
      this.captureDoc();
      this.version++;
      this.needsFullState = true;
      this.state = "saving";
    }
  }
  /**
   * Let go of a previous mirror whose database was deleted ("Clear saved copies" closes it). It
   * held nothing unsaved, and this document has all it held, so it is not made again.
   */
  private async dropDeletedMirrors() {
    let dropped = false;
    for (const mirror of [...this.previousMirrors]) {
      try {
        await mirror.get("previousMirrors");
      } catch (error) {
        if (!(error instanceof DOMException && error.name === "InvalidStateError")) throw error;
        this.previousMirrors.delete(mirror);
        if (this.draftMirror === mirror) this.draftMirror = undefined;
        await mirror.destroy();
        dropped = true;
      }
    }
    if (dropped) await this.recordPreviousMirrors();
  }
  private async loadPreviousMirrors() {
    await this.dropDeletedMirrors();
    const mirrors = [this.local, ...this.previousMirrors];
    const seen = new Set(mirrors.map((mirror) => mirror?.name));
    for (const parent of mirrors) {
      const names = this.parseMetadata<unknown>(
        await (parent === this.local
          ? this.withMirror((mirror) => mirror.get("previousMirrors"))
          : parent?.get("previousMirrors")),
      );
      if (!Array.isArray(names)) continue;
      for (const name of names) {
        if (typeof name !== "string" || seen.has(name)) continue;
        seen.add(name);
        const mirror = this.createMirror(name);
        this.previousMirrors.add(mirror);
        mirrors.push(mirror);
        await mirror.whenSynced;
      }
    }
  }
  private async rememberPreviousMirrors() {
    await this.loadPreviousMirrors();
    await this.recordPreviousMirrors();
  }
  private async recordPreviousMirrors() {
    await this.withMirror((mirror) =>
      mirror.set(
        "previousMirrors",
        JSON.stringify(Array.from(this.previousMirrors, (previous) => previous.name)),
      ),
    );
  }
  private mirrorName(url: string, container: string) {
    return incarnationMirror(
      { url, data: { instanceId: this.stored?.data.instanceId } },
      container,
      this.session.webId,
    );
  }
  private accountMirror(url: string) {
    return `suite.docs.root:${JSON.stringify([this.session.webId, url])}`;
  }
  /** Old chains were keyed only by URL. Inspect them on a detached Doc and
   * adopt only generations whose cached metadata names this WebID and URL. */
  private async legacyMirror(url: string) {
    const seen = new Set<string>();
    let name = url;
    while (!seen.has(name)) {
      seen.add(name);
      const probe = new Doc();
      const legacy = new IndexeddbPersistence(name, probe);
      try {
        await legacy.whenSynced;
        const cached = this.parseMetadata<{ webId: string; document: StoredDocument }>(
          await legacy.get("stored"),
        );
        if (cached) {
          if (cached.webId !== this.session.webId || cached.document?.url !== url) return;
          if (await legacy.get("pending")) return name;
        }
        const next: unknown = await legacy.get("nextMirror");
        if (typeof next !== "string") return cached ? name : undefined;
        name = next;
      } finally {
        await legacy.destroy();
        probe.destroy();
      }
    }
  }
  private async linkMirror(url: string, target: string) {
    // Keep a forward chain so offline reopens can find each generation. Stop
    // at pending edits when opening, before following a retired mirror's link.
    const seen = new Set<string>();
    let name = this.accountMirror(url);
    while (name !== target && !seen.has(name)) {
      seen.add(name);
      const doc = new Doc();
      const mirror = new IndexeddbPersistence(name, doc);
      try {
        await mirror.whenSynced;
        const next: unknown = await mirror.get("nextMirror");
        if (typeof next === "string") name = next;
        else {
          await mirror.set("nextMirror", target);
          return;
        }
      } finally {
        await mirror.destroy();
        doc.destroy();
      }
    }
  }
  private async recoverRetiredMirrors() {
    if (this.creation !== "created" || !this.stored || !this.local) return;
    // The first promotion has not finished linking or caching its own mirror.
    // Only a hydrated publisher can distinguish it from retired generations.
    if (!(await this.metadata("stored"))) return;
    const url = this.stored.url;
    const seen = new Set<string>();
    const names = [this.accountMirror(url)];
    // A retired tab can write after recovery has finished. Walk the durable
    // forward chain on every publisher, even when no broadcast reached us.
    for (const name of names) {
      if (name === this.local.name || seen.has(name)) continue;
      seen.add(name);
      const doc = new Doc();
      const mirror = new IndexeddbPersistence(name, doc);
      let pending: boolean;
      let next: unknown;
      let previous: unknown;
      try {
        await mirror.whenSynced;
        pending = await this.mirrorHasPending(mirror);
        next = await mirror.get("nextMirror");
        previous = this.parseMetadata<unknown>(await mirror.get("previousMirrors"));
      } finally {
        await mirror.destroy();
        doc.destroy();
      }
      if (pending && !Array.from(this.previousMirrors).some((mirror) => mirror.name === name)) {
        // Reuse the opener's incarnation checks and durable recovery reservation
        // on a separate Y.Doc: retired histories must not seed the active log.
        const recovery = new DocumentPersistence(this.session);
        try {
          await recovery.open(url);
          if (recovery.accessConflict) throw new Error("This document is read-only");
          if (recovery.conflict) throw recovery.conflict;
          if (recovery.recoveredCopy) {
            this.recoveredCopy = recovery.recoveredCopy;
            await this.cacheStored();
          }
        } finally {
          recovery.online = false;
          await recovery.destroy();
        }
      }
      if (typeof next === "string") names.push(next);
      if (Array.isArray(previous))
        for (const parent of previous) if (typeof parent === "string") names.push(parent);
    }
  }
  private async mirrorHasPending(mirror: IndexeddbPersistence) {
    if (await mirror.get("pending")) return true;
    return hasUnconfirmedLocalState(mirror, async () => {
      const cached = this.parseMetadata<{ webId: string; document: StoredDocument }>(
        await mirror.get("stored"),
      );
      const document =
        cached?.webId === this.session.webId
          ? cached.document
          : mirror === this.local || this.previousMirrors.has(mirror)
            ? this.stored
            : undefined;
      if (!document) return undefined;
      try {
        const store = new DocumentUpdateStore(
          documentUpdateLocation(document),
          this.session.fetch,
          async () => {},
          false,
          document.data.instanceId,
        );
        return mergeUpdates((await store.loadUpdates()).map(({ update }) => update));
      } catch {
        // An unavailable log cannot prove the cached edits were acknowledged.
        return undefined;
      }
    });
  }
  private async readPending(assertOpen = true, mirror = this.local): Promise<boolean> {
    const marked = Boolean(await mirror?.get("pending"));
    const pending = marked || (mirror ? await this.mirrorHasPending(mirror) : false);
    if (assertOpen) this.assertActive();
    if (pending) {
      const cached = this.parseMetadata<{ webId: string; document: StoredDocument }>(
        await mirror?.get("stored"),
      );
      const persistedTitle = await mirror?.get("title");
      const bodyTitle =
        cached?.webId === this.session.webId ? cached.document.data.title : persistedTitle;
      const edit = marked
        ? this.parseMetadata<PendingEdit>(await mirror?.get("edit"))
        : typeof bodyTitle === "string"
          ? {
              owner: this.editOwner,
              title: bodyTitle,
              baseTitle: bodyTitle,
              localTitle: null,
              baseModified: cached?.document.data.modified,
            }
          : undefined;
      const observed = JSON.stringify([
        edit?.owner,
        edit?.title,
        edit?.baseTitle,
        edit?.localTitle,
        persistedTitle,
      ]);
      // Acknowledgement mutates our title baseline, not the durable intent we
      // followed. Re-reading that same intent must not stage it again.
      if (!assertOpen && mirror && this.observedPending.get(mirror) === observed) return pending;
      if (mirror) this.observedPending.set(mirror, observed);
      this.pendingEdit = edit;
      this.pendingSource = mirror;
      // The last pending edit may belong to another tab. Its owner is not
      // necessarily the one that already reserved this incarnation's copy.
      const recoveryKey: unknown = await mirror?.get("activeRecovery");
      this.pendingRecovery ??= this.parseMetadata<PendingRecovery>(
        await mirror?.get(
          typeof recoveryKey === "string" && recoveryKey
            ? recoveryKey
            : `recovery:${this.pendingEdit?.owner ?? this.editOwner}`,
        ),
      );
      const title = this.pendingEdit?.title ?? persistedTitle;
      if (typeof title === "string") {
        this.titleState = {
          base: this.pendingEdit?.baseTitle,
          local:
            this.pendingEdit?.localTitle !== undefined
              ? this.pendingEdit.localTitle
              : title === this.pendingEdit?.baseTitle
                ? null
                : title,
          // A separate recovery copy follows the durable draft title even
          // if the original was renamed after the edit.
          remote: this.accessConflict || this.keeping ? title : (this.stored?.data.title ?? title),
          sequence: (this.titleState?.sequence ?? 0) + 1,
        };
        this.title = mergeTitle(this.titleState).title;
      }
      this.version++;
      this.needsFullState = true;
    } else if (mirror === this.local) {
      for (const previous of this.previousMirrors) {
        const pending = await this.readPending(assertOpen, previous);
        if (pending) return pending;
      }
    }
    return pending;
  }
  private wholeJson() {
    return withFootnotes(yDocToProsemirrorJSON(this.doc) as JSONContent, this.doc);
  }
  private async preserveRetiredEdits(remote: StoredDocument) {
    await this.refreshLocalState();
    while (this.version !== this.savedVersion) {
      await this.refreshLocalState();
      const version = this.version;
      const source = this.stored ?? remote;
      const json = this.wholeJson();
      const confirmed = encodeStateAsUpdate(this.doc);
      // A reservation carries its title. A late rename needs a new copy or
      // we would acknowledge an intent that the first copy never included.
      const prior =
        (this.accessConflict || this.keeping) && this.pendingRecovery?.title !== this.title
          ? undefined
          : this.pendingRecovery;
      this.pendingRecovery = {
        key: prior?.key ?? `recovery:${this.pendingEdit?.owner ?? this.editOwner}`,
        title: this.title,
        source: {
          ...source,
          data: { ...source.data, title: `Recovered edits — ${this.title}`.slice(0, 190) },
        },
        json,
        page: readPageSetup(this.doc),
        ...(prior?.reservation ? { reservation: prior.reservation } : {}),
        ...(prior?.update ? { update: prior.update } : {}),
      };
      const recovery = this.pendingRecovery;
      const remember = () =>
        this.withMirror(async (mirror) => {
          await mirror.set(recovery.key, JSON.stringify(recovery));
          await mirror.set("activeRecovery", recovery.key);
        });
      await remember();
      const copy = await copyDocument(this.store, recovery.source, this.session, recovery.json, {
        ...(recovery.page ? { page: recovery.page } : {}),
        recovery: {
          update: recovery.update,
          onUpdate: async (update) => {
            recovery.update = update;
            await remember();
          },
        },
        reservation: recovery.reservation,
        onReserved: async (reserved) => {
          recovery.reservation = reserved;
          await remember();
        },
      });
      this.recoveredCopy = copy.url;
      recovery.reservation = copy;
      await remember();
      await this.withMirror((mirror) => mirror.set("recoveredCopy", copy.url));
      await this.refreshLocalState();
      if (this.version !== version) continue;
      if (this.title !== recovery.title) continue;
      if (JSON.stringify(this.wholeJson()) !== JSON.stringify(recovery.json)) continue;
      if (JSON.stringify(readPageSetup(this.doc)) !== JSON.stringify(recovery.page)) continue;
      // Compare the persisted updates and clear the marker in one transaction;
      // a closed tab's late write must stay pending until it too is recovered.
      const copiedInstead = !!this.accessConflict || this.keeping;
      if (!(await this.clearPending(this.title, confirmed, copiedInstead))) {
        await this.readPending();
        continue;
      }
      if (this.version !== version) continue;
      this.pendingRecovery = undefined;
      // The copy has its own of every picture that never got here.
      await letGoOfPictures(imageAddresses(recovery.json), pictureOwner(this.session, source));
      await this.withMirror(async (mirror) => {
        await mirror.set(recovery.key, "");
        await mirror.set("activeRecovery", "");
      });
      this.savedVersion = version;
      this.offeredVersion = version;
      this.pendingEdit = undefined;
    }
  }
  private async replaceLog(remote: StoredDocument) {
    remote = await this.identify(remote);
    const targetMirror = incarnationMirror(
      remote,
      remote.data.updateLog ?? docContainerUrls(remote.url).updateLog,
      this.session.webId,
    );
    this.switchingLog = true;
    this.notify();
    try {
      this.provider?.destroy();
      await this.provider?.flush();
      await this.preserveRetiredEdits(remote);
      await this.withMirror(async (mirror) => {
        await mirror.destroy();
      });
      // The editor can emit another edit while the old connection is closing.
      // Reopen it if needed so that edit is copied before replacing its Y.Doc.
      if (this.version !== this.savedVersion) {
        if (this.local) await this.restartMirror(this.local);
        await this.preserveRetiredEdits(remote);
      }
      this.mirrorGeneration++;
      for (const mirror of this.previousMirrors) await mirror.destroy();
      this.previousMirrors.clear();
      this.doc.destroy();
      this.doc = new Doc();
      this.trackUpdates();
      this.stored = remote;
      this.title = remote.data.title;
      this.titleState = undefined;
      this.conflict = undefined;
      this.needsFullState = false;
      this.local = this.createMirror(targetMirror);
      await this.local.whenSynced;
      await this.readPending();
      this.checkTitleConflict();
      await this.attachProvider(this.updateContainer(), false);
      await this.provider?.whenSynced;
      if (this.providerError) throw this.providerError;
      this.recordIdentity();
      const extensions = baseExtensions(this.session.fetch);
      this.json = yDocToProsemirrorJSON(this.doc) as JSONContent;
      this.body = generateHTML(this.json, extensions);
      // Also repair a stale snapshot written while the log pointer was changing.
      if (this.wholeBody !== remote.data.body) this.markDirty();
      await this.linkMirror(remote.url, this.local.name);
      this.notify();
    } finally {
      this.switchingLog = false;
      this.notify();
    }
  }

  private assertActive() {
    if (this.stopped) throw new DOMException("Document closed", "AbortError");
  }
  private async identify(stored: StoredDocument, recover = false) {
    if (stored.data.instanceId || stored.url.startsWith(this.store.legacyContainer)) return stored;
    return this.store.claimIdentity(stored, undefined, { requireHistory: true, recover });
  }
  /**
   * Record in this device's copies what the document's log holds, so a document that was only
   * read here, or whose edits all arrived, is known to have nothing unsaved. Records nothing
   * while anything is still to be written. Never rejects.
   */
  private async confirmSynced() {
    const provider = this.provider;
    if (this.readOnly || !provider?.synced) return;
    try {
      const confirmed = encodeStateAsUpdate(this.doc);
      await provider.flush();
      const settled = () =>
        provider === this.provider &&
        !provider.destroyed &&
        this.version === this.savedVersion &&
        !this.pendingEdit &&
        !this.providerError &&
        !this.needsFullState;
      if (!settled()) return;
      for (const mirror of [this.local, ...this.previousMirrors])
        if (mirror)
          await updateMirrorMetadata(
            mirror,
            (current) => (current.pending ? undefined : {}),
            settled,
            confirmed,
          );
    } catch {
      /* The copy stays counted as unsaved until a later save or open confirms it. */
    }
  }
  /** Signing out closes this document before it looks at the copies on the device. */
  private closed = () => {};
  // A paper preview on a new, blank page is not an edit, even in another tab.
  private initialPaper: PageSetup | undefined;
  get blankPaper() {
    return this.initialPaper && this.creation === "draft" && !pageMap(this.doc).size
      ? this.initialPaper
      : undefined;
  }
  async open(url?: string, recover = false): Promise<void> {
    this.assertActive();
    this.address = url;
    this.closed();
    this.closed = registerOpenCopy(this.session.webId, () => this.destroy());
    // Snapshot repair would write to the original. If access has dropped,
    // inspect the account's mirror and offer recovery to a separate document.
    const repairTarget = recover && url ? await this.store.read(url) : undefined;
    this.assertActive();
    if (recover && url && !repairTarget) throw new Error("not-found");
    // Repair adds a folder beside the log, which only the document's owner can be sure to keep
    // private; a guest reopens the shared copy instead.
    if (repairTarget && (repairTarget.readOnly || !url?.startsWith(this.session.storageUrl)))
      recover = false;
    let pending: unknown;
    let cached: { webId: string; document: StoredDocument } | undefined;
    if (!recover || !url) {
      this.local = this.createMirror(
        url ? this.accountMirror(url) : draftMirrorName(this.session.webId, this.draftId),
      );
      await this.local.whenSynced;
      this.assertActive();
      if (!url) {
        await claimDraftStorage(
          this.local,
          this.session.storageUrl,
          this.store.container,
          this.draftDefaults?.folder,
        );
        this.assertActive();
      }
      if (url && !(await this.local.get("nextMirror"))) {
        const legacy = await this.legacyMirror(url);
        this.assertActive();
        if (legacy) await this.local.set("nextMirror", legacy);
      }
      await this.loadPreviousMirrors();
      this.assertActive();
      if (!url) {
        const promoted: unknown = await this.local.get("promoted");
        if (typeof promoted === "string") {
          await this.local.destroy();
          this.mirrorGeneration++;
          this.doc.destroy();
          this.doc = new Doc();
          this.trackUpdates();
          await this.open(promoted);
          this.onCreated(promoted);
          return;
        }
      }
      pending = await this.readPending();
      const seen = new Set<string>();
      while (url && !pending && !seen.has(this.local.name)) {
        seen.add(this.local.name);
        const next: unknown = await this.local.get("nextMirror");
        if (typeof next !== "string") break;
        await this.local.destroy();
        for (const mirror of this.previousMirrors) await mirror.destroy();
        this.previousMirrors.clear();
        this.mirrorGeneration++;
        this.doc.destroy();
        this.doc = new Doc();
        this.trackUpdates();
        this.local = this.createMirror(next);
        await this.local.whenSynced;
        this.assertActive();
        await this.loadPreviousMirrors();
        this.assertActive();
        pending = await this.readPending();
      }
      if (!url) {
        const creating = await this.metadata<StoredDocument>("creating");
        this.assertActive();
        if (creating) {
          this.stored = creating;
          this.creation = "creating";
        } else if (!pending && !this.doc.getXmlFragment("prosemirror").length)
          this.initialPaper = this.draftDefaults?.paper;
        this.json = yDocToProsemirrorJSON(this.doc) as JSONContent;
        this.body = generateHTML(this.json, baseExtensions(this.session.fetch));
        await this.writePending();
        this.opened = true;
        return;
      }
      cached = await this.metadata<{ webId: string; document: StoredDocument }>("stored");
      this.assertActive();
    }
    try {
      this.stored = repairTarget ?? (await this.store.read(url));
    } catch (error) {
      this.assertActive();
      if (
        !recover &&
        pending &&
        isRefusal(error) &&
        cached?.webId === this.session.webId &&
        cached.document.url === url
      ) {
        // Nothing of the document is shown, but what was written here is still the writer's own.
        this.stored = cached.document;
        this.accessConflict = cached.document;
        this.creation = "created";
        this.readOnly = true;
        this.closedToReader = true;
        this.captureDoc();
        this.state = "failed";
        this.opened = true;
        return;
      }
      // Authorization and missing resources must still surface, even with a cache.
      if (
        recover ||
        !cached ||
        cached.webId !== this.session.webId ||
        cached.document.url !== url ||
        (error instanceof RdfFetchError && error.status !== undefined && error.status < 500)
      )
        throw error;
      this.stored = cached.document;
      this.online = false;
      this.offlineCopy = true;
    }
    // Only a failed remote read can use an offline snapshot. An identity or
    // history validation failure must never turn a stale cache authoritative.
    if (this.stored && !this.offlineCopy && !this.stored.readOnly)
      this.stored = await this.identify(this.stored, recover);
    this.assertActive();
    if (!this.stored) throw new Error("not-found");
    this.creation = "created";
    if (!pending) this.title = this.stored.data.title;
    this.body = this.stored.data.body;
    this.lastSaved = Date.parse(this.stored.data.modified ?? new Date().toISOString());
    this.readOnly = !!this.stored.readOnly || url.startsWith(this.store.legacyContainer);
    const layout = docContainerUrls(url);
    let container = this.updateContainer();
    if (recover) {
      container = `${layout.container}updates-${Date.now()}/`;
      await this.local?.destroy();
      this.assertActive();
      await createSolidDriveClient({
        storageUrl: this.session.storageUrl,
        fetch: this.session.fetch,
        webId: this.session.webId,
      }).createFolder(container, { kind: "inherit-verified" });
      this.assertActive();
      // Recovery is an explicit creation state: make its base update durable
      // before advertising the new log to other clients.
      this.seedSnapshot();
      this.recordIdentity();
      await this.checkLog(this.updateContainer());
      this.assertActive();
      await new SolidUpdateStore({ container, fetch: this.session.fetch }).appendUpdate(
        encodeStateAsUpdate(this.doc),
      );
      this.assertActive();
      this.stored = await this.store.save(
        this.stored,
        {
          updateLog: container,
          instanceId: this.recordIdentity(),
          revisionLabel: "Recovered last saved copy",
        },
        { regenerate: () => ({ body: this.body, format: "text/html" }) },
      );
      this.assertActive();
    }
    if (
      !recover &&
      !this.readOnly &&
      !this.offlineCopy &&
      ((cached?.document.data.updateLog ?? layout.updateLog) !== container ||
        (cached
          ? !sameIncarnation(cached.document, this.stored)
          : this.doc.getXmlFragment("prosemirror").length > 0 &&
            this.doc.getMap("document").get("instanceId") !== this.stored.data.instanceId))
    ) {
      const remote = this.stored;
      if (cached) this.stored = cached.document;
      await this.replaceLog(remote);
      pending = this.version !== this.savedVersion;
    }
    if (!recover && !this.readOnly && !this.offlineCopy) {
      const name = this.mirrorName(url, container);
      if (this.local?.name !== name) {
        const previous = this.local;
        this.mirrorGeneration++;
        this.local = this.createMirror(name);
        await this.local.whenSynced;
        if (pending) await this.writePending(true);
        else pending = await this.readPending();
        await storeState(this.local, true);
        if (previous) {
          if (pending) this.previousMirrors.add(previous);
          else await previous.destroy();
        }
        await this.rememberPreviousMirrors();
      }
      await this.linkMirror(url, name);
    }
    if (!this.readOnly) this.checkTitleConflict();
    if (!this.readOnly && !this.offlineCopy && !this.provider) {
      const provider = await this.attachProvider(container, false);
      // Keep the editor unmounted until the initial CRDT merge finishes. Replaying
      // the log must not race the first keyboard selection or a pending local edit.
      await provider.whenSynced;
      this.assertActive();
      if (this.providerError) throw this.providerError;
    }
    if (!this.readOnly && !this.offlineCopy) this.recordIdentity();
    // Legacy snapshots are view-only. Existing writable documents must hydrate
    // from their CRDT log, including when its visible content is empty.
    if (this.readOnly) {
      // A commenter can have Append on annotations but only Read on the
      // document. Discover mention support without connecting a Yjs writer.
      if (
        this.capabilities &&
        this.capabilities.notifyAgents !== false &&
        !this.offlineCopy &&
        !url.startsWith(this.store.legacyContainer)
      ) {
        try {
          this.services = await documentServices(this.session, this.capabilities, this.address);
        } catch {
          // Capability discovery is optional for a read-only snapshot.
        }
        this.assertActive();
      }
      if (pending && this.stored.readOnly) {
        this.accessConflict = this.stored;
        if (cached?.webId === this.session.webId && cached.document.url === url)
          this.stored = cached.document;
        this.captureDoc();
        this.state = "failed";
        this.opened = true;
        return;
      }
      await this.showReadOnlySnapshot(this.stored);
    }
    if (recover) {
      this.local = this.createMirror(this.mirrorName(url, container));
      await this.local.whenSynced;
      this.assertActive();
      await this.linkMirror(url, this.local.name);
    }
    this.recoveredCopy ??= (await this.local?.get("recoveredCopy")) as string | undefined;
    await this.cacheStored();
    this.assertActive();
    if (!this.readOnly) {
      await this.refreshLocalState();
      if (this.version !== this.savedVersion) this.captureDoc();
    }
    if (this.offlineCopy) this.scheduleRetry();
    if (!this.readOnly) await this.writePending();
    this.state = this.conflict
      ? "failed"
      : this.version !== this.savedVersion || (this.provider && !this.provider.synced)
        ? "saving"
        : "saved";
    if (
      !this.readOnly &&
      this.version === this.savedVersion &&
      this.hasContent(yDocToProsemirrorJSON(this.doc) as JSONContent)
    )
      this.automaticVersions.opened(this.doc, this.lastSaved);
    this.openedUpdates = this.updates;
    this.opened = true;
    void this.confirmSynced();
    if (!this.readOnly && !this.accessConflict && !this.trashed && !this.refused) {
      await resumePictures(
        this.session,
        this.store,
        this.stored,
        imageAddresses(yDocToProsemirrorJSON(this.doc) as JSONContent),
        () => this.stopped,
      );
    }
  }
  private async showReadOnlySnapshot(remote: StoredDocument) {
    await this.local?.destroy();
    for (const mirror of this.previousMirrors) await mirror.destroy();
    this.previousMirrors.clear();
    this.local = undefined;
    this.mirrorGeneration++;
    this.stored = remote;
    this.title = remote.data.title;
    this.body = remote.data.body;
    this.doc.destroy();
    this.doc = new Doc();
    this.seedSnapshot();
    this.json = yDocToProsemirrorJSON(this.doc) as JSONContent;
    this.accessConflict = undefined;
    this.state = "saved";
  }
  /** A reader sees what the writers saved, without losing the place or the selection. */
  private async refreshReader() {
    const remote = await this.activeDocument();
    if (this.accessConflict) {
      this.writableAgain = !remote.readOnly;
      return;
    }
    if (this.trashed) {
      // It is back from Trash, or the server had only lost it for a moment.
      this.trashed = false;
      this.state = "saved";
    }
    if (!remote.readOnly || this.stopped) return;
    // Without an ETag nothing says that it is unchanged.
    if (remote.etag && remote.etag === this.stored?.etag) return;
    this.stored = remote;
    this.title = remote.data.title;
    this.body = remote.data.body;
    const extensions = baseExtensions(this.session.fetch);
    const content = parseDocumentHtml(this.body, extensions);
    const next = getSchema(extensions).nodeFromJSON(content);
    writeFootnotes(this.doc, footnotesOf(content));
    this.doc.transact(() =>
      updateYFragment(this.doc, this.doc.getXmlFragment("prosemirror"), next, {
        mapping: new Map(),
        isOMark: new Map(),
      }),
    );
    writePageSetup(this.doc, embeddedPageSetup(this.body));
    this.json = yDocToProsemirrorJSON(this.doc) as JSONContent;
  }
  async resolveAccessConflict(saveCopy: boolean) {
    const remote = this.accessConflict;
    if (!remote) return;
    this.assertActive();
    if (saveCopy) await this.preserveRetiredEdits(remote);
    // Viewing without copying leaves the pending marker intact for next time.
    await this.showReadOnlySnapshot(remote);
    this.notify();
  }
  /**
   * Put the changes a refused document didn't take in a document of the writer's own, and give its
   * address. Undefined when the document took them after all.
   */
  async keepChangesAsCopy(): Promise<string | undefined> {
    await this.reconnecting?.run;
    await this.tail;
    this.assertActive();
    if (!this.refused || !this.stored) return undefined;
    this.keeping = true;
    try {
      await this.writePending();
      await this.preserveRetiredEdits(this.stored);
      this.providerGeneration++;
      this.provider?.destroy();
      this.provider = undefined;
      this.readOnly = true;
      this.refused = false;
      if (this.timer) clearTimeout(this.timer);
      await this.showReadOnlySnapshot(this.stored);
      return this.recoveredCopy;
    } finally {
      this.keeping = false;
    }
  }
  private turnedAway() {
    this.refused = true;
    this.needsFullState = true;
    // It would send every letter; asking again attaches a new one.
    this.provider?.destroy();
    this.state = "failed";
    this.scheduleRetry();
  }
  private seedSnapshot() {
    const extensions = baseExtensions(this.session.fetch);
    const content = parseDocumentHtml(this.body || "<p></p>", extensions);
    const seed = prosemirrorJSONToYDoc(getSchema(extensions), content, "prosemirror");
    writeFootnotes(seed, footnotesOf(content));
    applyUpdate(this.doc, encodeStateAsUpdate(seed));
    seed.destroy();
    writePageSetup(this.doc, embeddedPageSetup(this.body));
    if (this.stored?.data.instanceId)
      this.doc.getMap("document").set("instanceId", this.stored.data.instanceId);
  }
  private updateContainer() {
    return documentUpdateLocation(this.stored as StoredDocument);
  }
  private recordIdentity(): string {
    const identity =
      this.stored?.data.instanceId ??
      (this.doc.getMap("document").get("instanceId") as string | undefined) ??
      crypto.randomUUID();
    if (this.doc.getMap("document").get("instanceId") !== identity) {
      this.doc.getMap("document").set("instanceId", identity);
      this.needsFullState = true;
    }
    return identity;
  }
  private currentTitleState(): TitleState {
    return (
      this.titleState ?? {
        base: this.pendingEdit ? this.pendingEdit.baseTitle : this.stored?.data.title,
        local:
          this.pendingEdit?.localTitle !== undefined
            ? this.pendingEdit.localTitle
            : this.pendingEdit && this.title !== this.pendingEdit.baseTitle
              ? this.title
              : null,
        remote: this.stored?.data.title ?? "",
        sequence: 0,
      }
    );
  }
  private checkTitleConflict() {
    if (!this.stored) return;
    this.titleState = observeTitle(this.currentTitleState(), this.stored.data.title);
    const merged = mergeTitle(this.titleState);
    this.title = merged.title;
    this.conflict = merged.conflict
      ? new TitleConflictError(this.stored.url, this.title, this.titleState.remote)
      : undefined;
    if (this.pendingEdit) {
      this.pendingEdit.title = this.title;
      this.pendingEdit.baseTitle = this.titleState.base;
      this.pendingEdit.localTitle = this.titleState.local;
    }
  }
  private async metadata<T>(key: string): Promise<T | undefined> {
    const raw = await this.withMirror((mirror) => mirror.get(key));
    return this.parseMetadata<T>(raw);
  }
  private parseMetadata<T>(raw: unknown): T | undefined {
    if (typeof raw !== "string") return undefined;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return undefined;
    }
  }
  private async cacheStored() {
    await this.withMirror(async (mirror) => {
      if (this.recoveredCopy) await mirror.set("recoveredCopy", this.recoveredCopy);
      if (this.stored)
        await mirror.set(
          "stored",
          JSON.stringify({ webId: this.session.webId, document: this.stored }),
        );
    });
  }

  private pauseLog(error: Error) {
    this.providerError = error;
    this.needsFullState = true;
    this.provider?.destroy();
    this.state = "retrying";
    this.scheduleRetry();
    this.notify();
  }
  private async activeDocument() {
    const owner = this.providerGeneration;
    let remote: StoredDocument | undefined;
    try {
      remote = await this.store.read((this.stored as StoredDocument).url);
    } catch (error) {
      if (!(error instanceof RdfFetchError && [404, 410].includes(error.status ?? 0))) throw error;
    }
    if (owner !== this.providerGeneration) throw new InactiveLogError("Provider replaced");
    if (!remote) {
      this.trashed = true;
      const error = new InactiveLogError("This document was moved to trash");
      this.pauseLog(error);
      throw error;
    }
    return remote;
  }
  private async checkLog(container: string, expected = this.stored as StoredDocument) {
    const remote = await this.activeDocument();
    if (remote.readOnly) throw new Error("This document is read-only");
    const active = remote.data.updateLog ?? docContainerUrls(remote.url).updateLog;
    if (active !== container || !sameIncarnation(expected, remote)) {
      const error = new InactiveLogError("The document has a new update log");
      this.pauseLog(error);
      throw error;
    }
  }
  private async lostWriteAccess(remote: StoredDocument) {
    this.providerGeneration++;
    this.provider?.destroy();
    this.provider = undefined;
    this.readOnly = true;
    this.refused = false;
    this.conflict = undefined;
    // A title conflict can remain after the body was acknowledged.
    if (this.pendingEdit && this.version === this.savedVersion) this.version++;
    if (this.version !== this.savedVersion) {
      this.accessConflict = remote;
      this.state = "failed";
    } else await this.showReadOnlySnapshot(remote);
    this.notify();
  }
  private async reconcileProvider(allowStopped = false) {
    const remote = await this.activeDocument();
    if (remote.readOnly) return this.lostWriteAccess(remote);
    const previous = this.provider?.store.container ?? this.updateContainer();
    const active = remote.data.updateLog ?? docContainerUrls(remote.url).updateLog;
    if (previous !== active || !sameIncarnation(this.stored as StoredDocument, remote)) {
      await this.replaceLog(remote);
      this.offlineCopy = false;
      this.trashed = false;
      return;
    }
    this.stored = remote;
    this.checkTitleConflict();
    this.offlineCopy = false;
    const container = this.updateContainer();
    if (
      this.provider?.destroyed ||
      this.provider?.store.container !== container ||
      !this.provider.synced
    ) {
      this.state = "saving";
      this.notify();
      this.provider?.destroy();
      await this.provider?.flush();
      this.needsFullState = true;
      const provider = await this.attachProvider(container, false, allowStopped);
      await this.syncContent(provider, () => provider.whenSynced, allowStopped);
      if (this.providerError) throw this.providerError;
    }
    this.trashed = false;
  }
  private providerGeneration = 0;
  private async attachProvider(container: string, allowEmpty = true, allowStopped = false) {
    const generation = ++this.providerGeneration;
    if (!allowStopped) this.assertActive();
    this.provider?.destroy();
    this.providerError = undefined;
    const expected = this.stored as StoredDocument;
    if (this.capabilities && !this.services) {
      // Legacy Solid pods without discovery still support the validated fetch log.
      try {
        const services = await documentServices(this.session, this.capabilities, this.address);
        if (generation === this.providerGeneration) this.services = services;
      } catch {
        /* poll */
      }
      if (!allowStopped) this.assertActive();
    }
    const current = () => {
      if (generation !== this.providerGeneration) throw new InactiveLogError("Provider replaced");
    };
    current();
    const check = async () => {
      current();
      await this.checkLog(container, expected);
      current();
    };
    const store = new DocumentUpdateStore(
      container,
      this.session.fetch,
      check,
      allowEmpty,
      expected.data.instanceId,
    );
    this.provider = this.services
      ? new CollaborativeProvider(
          this.doc,
          store,
          this.services,
          check,
          allowEmpty,
          expected.data.instanceId,
          () => {
            if (generation === this.providerGeneration) this.notify();
          },
        )
      : new DocumentProvider({ doc: this.doc, store });
    this.provider.on("error", (error) => {
      if (generation !== this.providerGeneration) return;
      this.providerError = error;
      this.needsFullState = true;
      if (isRefusal(error) && this.creation === "created") this.turnedAway();
      else {
        this.state = "retrying";
        this.scheduleRetry();
      }
      this.notify();
    });
    return this.provider;
  }
  capture(body: string, json: JSONContent) {
    this.body = body;
    this.json = json;
  }
  change(body: string, json: JSONContent, localMentions = true) {
    this.changed(() => this.capture(body, json), localMentions);
  }
  /** The same with the editor's own document, which costs next to nothing for a key. */
  draw(document: ProseMirrorNode, localMentions = true) {
    this.changed(() => {
      this.html = undefined;
      this.tree = undefined;
      this.drawn = document;
    }, localMentions);
  }
  /** `before` is what the person saw: only what they changed is written. */
  setPage(next: PageSetup, before: PageSetup, editor?: Editor | null) {
    if (this.readOnly) return;
    if (this.blankPaper && JSON.stringify(pageSetup(next)) === JSON.stringify(before)) return;
    if (
      documentEdit(this.doc, editor, () =>
        writePageSetup(this.doc, next, this.blankPaper ? {} : before),
      )
    )
      void this.flush();
  }
  private people(): readonly ChipRef[] {
    return this.drawn ? chipPeople(this.drawn) : htmlChipRefs(this.body);
  }
  private changed(take: () => void, localMentions: boolean) {
    if (this.readOnly) return;
    const before = localMentions ? this.people() : [];
    take();
    const refs = this.people();
    if (localMentions)
      for (const ref of addedChipRefs(before, refs)) this.addedMentions.set(ref.iri, ref);
    for (const iri of this.addedMentions.keys())
      if (!refs.some((ref) => ref.iri === iri)) this.addedMentions.delete(iri);
    if (this.creation === "draft" && !this.title) {
      try {
        this.title = deriveTitle(this.json);
      } catch {
        this.title = "Untitled document";
      }
    }
    // The editor reports its first drawing of a document as a change.
    if (this.matchesStored()) {
      // The device's copy still has to take in whatever reached the shared document.
      void this.writePending().catch(() => this.scheduleRetry());
      return;
    }
    this.markDirty();
  }
  /** Whether nothing waits to be saved and the words are the ones in the pod: reading is no edit. */
  private matchesStored(): boolean {
    if (this.creation !== "created" || !this.stored) return false;
    if (this.version !== this.savedVersion || this.pendingEdit) return false;
    if (this.title !== this.stored.data.title) return false;
    // The editor made this HTML, so the same HTML is the same document.
    if (this.stored.data.body === this.savedBody) return this.wholeBody === this.savedBody;
    try {
      const extensions = baseExtensions(this.session.fetch);
      const schema = getSchema(extensions);
      const drawn = schema.nodeFromJSON(this.json);
      const same = (preserveWhitespace: boolean) =>
        drawn.eq(
          schema.nodeFromJSON(
            parseDocumentHtml((this.stored as StoredDocument).data.body, extensions, {
              preserveWhitespace,
            }),
          ),
        );
      // HTML shows a run of spaces as one. That reading only counts while nothing was edited:
      // afterwards it would hide a space added or taken out.
      return same(true) || (this.updates === this.openedUpdates && same(false));
    } catch {
      return false;
    }
  }
  stageTitle(title: string) {
    if (this.readOnly) return;
    this.titleState = editTitle(this.currentTitleState(), title.slice(0, 200));
    this.title = mergeTitle(this.titleState).title;
    // Typing creates this tab's intent even if it adopted another tab's pending title.
    this.markDirty(this.editOwner);
  }
  rename(title: string) {
    this.stageTitle(title);
    void this.flush();
  }
  private async recordTitleSave(
    stored: StoredDocument,
    writtenTitle: string | undefined,
    sequence: number,
  ) {
    this.titleState =
      writtenTitle === stored.data.title
        ? acknowledgeTitle(this.currentTitleState(), stored.data.title, sequence)
        : observeTitle(this.currentTitleState(), stored.data.title);
    this.checkTitleConflict();
    if (this.pendingEdit) {
      this.pendingEdit.baseModified = stored.data.modified;
      await this.writePending();
    }
  }
  private markDirty(titleOwner = this.pendingEdit?.owner ?? this.editOwner) {
    const paper = this.blankPaper;
    this.initialPaper = undefined;
    if (paper) writePageSetup(this.doc, paper);
    const state = this.currentTitleState();
    // Direct title assignment is used when seeding drafts; body edits preserve title intent.
    this.titleState = this.title === mergeTitle(state).title ? state : editTitle(state, this.title);
    this.pendingEdit = {
      owner: titleOwner,
      title: this.title,
      baseTitle: this.titleState.base,
      localTitle: this.titleState.local,
      baseModified: this.pendingEdit?.baseModified ?? this.stored?.data.modified,
    };
    this.checkTitleConflict();
    this.version++;
    this.localFailure = false;
    this.state = this.conflict || this.refused ? "failed" : this.trashed ? "retrying" : "saving";
    void this.writePending().catch(() => {
      this.state = "retrying";
      this.scheduleRetry();
      this.notify();
    });
    this.notify();
    // The device has it; a document that refuses it is asked again in its own time.
    if (this.refused) return;
    if (this.timer) clearTimeout(this.timer);
    if (this.stopped) return;
    // A new document's file is named after its title once, so it waits for a pause in the typing.
    // Until then the words are a draft on this device; someone who never pauses still gets a file.
    if (this.creation === "draft") {
      this.draftedAt ??= Date.now();
      // Words from a time without a connection go to the pod as soon as it is back.
      this.naming = this.online;
    }
    // Continuous typing must also reach people who only see snapshots.
    this.dirtySince ??= Date.now();
    const by =
      this.creation === "draft" && this.draftedAt !== undefined
        ? this.draftedAt + LONGEST_DRAFT_MS
        : this.dirtySince + 3000;
    const wait = Math.min(2000, Math.max(0, by - Date.now()));
    this.timer = setTimeout(() => void this.flush(), wait);
  }
  async forceSave() {
    if (this.readOnly || (!this.stored && this.version === 0)) return;
    this.markDirty();
    await (this.refused ? this.reconnect() : this.flush());
  }
  async flush(need?: "picture"): Promise<void> {
    this.dirtySince = undefined;
    const held = this.refused && !this.asking;
    this.naming = false;
    if (this.timer && !held) clearTimeout(this.timer);
    if (this.readOnly) return;
    try {
      await this.writePending();
    } catch {
      this.state = "retrying";
      this.scheduleRetry();
      this.notify();
      return;
    }
    if (!this.online || held || this.keeping || this.session.active?.() === false) return;
    if (this.tail) return this.tail;
    if (this.invalidVersion === this.version) return;
    const write = () => this.write(0, need === "picture");
    this.tail = (
      this.creation === "created"
        ? write()
        : withDraftLock(draftMirrorName(this.session.webId, this.draftId), write)
    ).finally(() => {
      this.tail = undefined;
    });
    return this.tail;
  }
  /** Keep the exact address before the first PUT. The next attempt may have a
   * different title, a different first line or a different choice of free names.
   * Only a matching document identity can acknowledge the earlier write. */
  private async createDraft(input: BuildDocumentInput) {
    const address = await this.metadata<string>("allocatedUrl");
    if (address && input.instanceId && isDirectChild(address, this.store.container)) {
      try {
        const saved = await this.store.read(address);
        if (saved?.data.instanceId === input.instanceId) {
          if (saved.readOnly) throw new ResourceWriteError(address, 403);
          return saved;
        }
      } catch (error) {
        if (!(error instanceof RdfFetchError && error.status === 404)) throw error;
      }
    }
    const generation = this.mirrorGeneration;
    const preparation: CreatePreparation = {
      prepare: async () => {
        // Closing an opened editor still drains the active account's pending save.
        if (this.session.active?.() === false)
          throw new DOMException("Account closed", "AbortError");
        const reserved = preparation.reservation;
        if (this.local && reserved) {
          const kept = await this.withMirror((mirror) =>
            updateMirrorMetadata(
              mirror,
              () => ({ allocatedUrl: JSON.stringify(reserved.url) }),
              () => generation === this.mirrorGeneration,
            ),
          );
          if (!kept) throw new Error("The draft changed while reserving its address");
        }
        if (this.session.active?.() === false)
          throw new DOMException("Account closed", "AbortError");
        return {
          body: input.body ?? "",
          format: input.format ?? "text/html",
          wordCount: input.wordCount,
        };
      },
    };
    return this.store.create(input, this.fileName(input.title), preparation);
  }

  /** The title may still be behind its line; the file is named after what the line says now. */
  private fileName(title: string): string {
    try {
      const line = deriveTitle(this.json);
      return line.startsWith(title) ? line : title;
    } catch {
      return title;
    }
  }
  private hasContent(json = this.json) {
    return (
      this.doc.getXmlFragment("prosemirror").length > 0 &&
      (wordCount(json).words > 0 || /<(?:img|hr|table|ul|ol|pre|blockquote)\b/.test(this.body))
    );
  }
  /** What is saved for readers: the words and their footnotes, and how the pages are printed. */
  private get wholeBody() {
    return embedPageSetup(embedFootnotes(this.body, this.doc), readPageSetup(this.doc));
  }
  private snapshot() {
    try {
      // The editor's own document has its schema already; reading it again held up long ones.
      if (this.drawn) {
        this.drawn.check();
        return {
          body: this.wholeBody,
          format: "text/html",
          wordCount: wordCount(this.json).words,
        };
      }
      // A title can be saved before the editor creates its initial empty paragraph.
      const json =
        this.json.type === "doc" && !this.json.content?.length
          ? { type: "doc", content: [{ type: "paragraph" }] }
          : this.json;
      getSchema(baseExtensions(this.session.fetch)).nodeFromJSON(json).check();
      return { body: this.wholeBody, format: "text/html", wordCount: wordCount(json).words };
    } catch {
      throw new InvalidSnapshotError(
        "The document contains unsupported content and couldn't be saved",
      );
    }
  }
  private async write(replacements = 0, needsAddress = false): Promise<void> {
    let writingSnapshot = false;
    try {
      await this.mirrorRestart;
      await this.refreshLocalState();
      // Normally wait until the writer has finished the title. A picture needs
      // an address now, including while keystrokes keep postponing that pause.
      if (
        this.creation === "draft" &&
        ((this.naming && !needsAddress) || this.version === this.savedVersion)
      )
        return;
      if (this.creation === "created") await this.reconcileProvider(this.stopped);
      if (this.readOnly) return;
      await this.recoverRetiredMirrors();
      if (this.savedVersion === this.version) {
        await this.persistUpdates();
        await this.cacheStored();
      }
      while (this.savedVersion !== this.version) {
        await this.refreshLocalState();
        const version = this.version;
        this.checkTitleConflict();
        const titleSequence = this.currentTitleState().sequence;
        const titleMerge = this.stored
          ? mergeTitle(this.currentTitleState())
          : { conflict: false, snapshotTitle: this.title };
        const title = titleMerge.conflict
          ? titleMerge.snapshotTitle
          : titleMerge.snapshotTitle || "Untitled document";
        const writtenTitle =
          !titleMerge.conflict &&
          (this.currentTitleState().local !== null || title !== this.stored?.data.title)
            ? title
            : undefined;
        const snapshot = this.snapshot();
        const mentions = new Map(this.addedMentions);
        this.state = "saving";
        this.notify();
        if (this.creation !== "created") {
          if (this.creation === "draft") {
            // A second opener may have promoted this same draft while this
            // writer waited for the promotion lock. Join that reservation.
            let allocation = await this.metadata<BuildDocumentInput>("allocation");
            if (!allocation) {
              allocation = { ...snapshot, title, instanceId: crypto.randomUUID() };
              await this.withMirror((mirror) =>
                mirror.set("allocation", JSON.stringify(allocation)),
              );
            }
            const creating = await this.metadata<StoredDocument>("creating");
            this.stored = creating ?? (await this.createDraft(allocation));
            if (!creating) await this.recordTitleSave(this.stored, writtenTitle, titleSequence);
            this.creation = "creating";
            if (creating) {
              // Joining another tab's promotion does not establish a pod base
              // for the title this tab typed while it still held a blank draft.
              this.checkTitleConflict();
              if (this.conflict) throw this.conflict;
            }
            await this.local?.set("creating", JSON.stringify(this.stored));
          }
          const stored = this.stored as StoredDocument;
          if (stored.data.instanceId)
            this.doc.getMap("document").set("instanceId", stored.data.instanceId);
          const mirrorName = incarnationMirror(stored, this.updateContainer(), this.session.webId);
          if (this.local?.name !== mirrorName) {
            this.draftMirror = this.local;
            if (this.draftMirror) this.previousMirrors.add(this.draftMirror);
            this.local = this.createMirror(mirrorName);
          }
          await this.local.whenSynced;
          // A tab can keep editing the draft after promotion. Retain its
          // mirror and lineage so reconnects and reloads still discover it.
          await this.rememberPreviousMirrors();
          // Transfer the acknowledged baseline and pending intent to the promoted
          // mirror without treating the local title as a new pod observation.
          await this.writePending(true);
          if (!this.provider?.synced) {
            const provider = await this.attachProvider(this.updateContainer(), true, this.stopped);
            await this.syncContent(provider, () => provider.whenSynced, this.stopped);
          }
          await this.refreshLocalState();
          await this.persistFullState();
          this.creation = "created";
          await this.linkMirror(stored.url, this.local.name);
          if (this.draftMirror)
            await placeDraft(
              this.session,
              this.store,
              this.draftMirror,
              stored.url,
              this.folderAction(stored.url),
            );
          this.onCreated(stored.url);
          if (stored.data.body !== snapshot.body || stored.data.title !== title) {
            writingSnapshot = true;
            this.stored = await this.store.save(
              stored,
              { ...snapshot, title },
              {
                regenerate: () => this.snapshot(),
              },
            );
            writingSnapshot = false;
            await this.recordTitleSave(this.stored, writtenTitle, titleSequence);
          }
        } else {
          writingSnapshot = true;
          this.stored = await this.store.save(
            this.stored as StoredDocument,
            { ...snapshot, title, instanceId: this.recordIdentity() },
            {
              regenerate: () => this.snapshot(),
            },
          );
          writingSnapshot = false;
          await this.recordTitleSave(this.stored, writtenTitle, titleSequence);
        }
        if (this.title === title) this.title = (this.stored as StoredDocument).data.title;
        // A concurrent snapshot/recovery may have changed the pointer during save.
        await this.reconcileProvider(this.stopped);
        if (this.readOnly) return;
        const confirmed = await this.persistUpdates();
        await this.withMirror((mirror) => storeState(mirror, true));
        await this.cacheStored();
        const saved = this.stored as StoredDocument;
        const savedRefs = mentions.size
          ? htmlChipRefs(saved.data.body).filter((ref) => mentions.has(ref.iri))
          : [];
        void notifySavedChips(this.session, saved.url, [], savedRefs, saved.data.title).catch(
          () => {},
        );
        for (const [iri, ref] of mentions)
          if (this.addedMentions.get(iri) === ref) this.addedMentions.delete(iri);
        this.savedVersion = version;
        this.savedBody = snapshot.body;
        this.lastSaved = Date.now();
        if (this.version === version) {
          if (!confirmed) throw new Error("Document updates were not persisted");
          const cleared =
            !this.conflict &&
            (await this.clearPending((this.stored as StoredDocument).data.title, confirmed));
          if (cleared) this.pendingEdit = undefined;
          else {
            await this.refreshLocalState(false);
            const current = encodeStateAsUpdate(this.doc);
            if (
              this.version === this.savedVersion &&
              (current.length !== confirmed.length ||
                current.some((byte, index) => byte !== confirmed[index]))
            ) {
              this.captureDoc();
              this.version++;
              this.needsFullState = true;
            }
          }
        }
      }
      this.refused = false;
      this.state = this.conflict ? "failed" : "saved";
      // Only a save is worth a version: opening a document reaches this point too.
      const wrote = this.savedVersion !== this.offeredVersion;
      if (this.state === "saved" && wrote && this.stored && !this.stopped) {
        this.offeredVersion = this.savedVersion;
        void this.automaticVersions.afterSave(
          new DocumentVersionStore(
            docContainerUrls(this.stored.url).versions,
            documentScopedFetch(this.session, () => this.stored?.url),
          ),
          this.doc,
          this.hasContent(),
          this.session.webId,
        );
      }
      if (this.provider && (this.compactionUpdates >= 200 || this.bytes >= 2 * 1024 * 1024)) {
        this.compactionUpdates = 0;
        this.bytes = 0;
        const provider = this.provider;
        void this.syncContent(provider, () => provider.compact()).catch((error: unknown) =>
          console.warn(
            "Document log compaction failed",
            error instanceof Error ? error.name : "unknown",
          ),
        );
      }
    } catch (failure) {
      let error = failure;
      if (error instanceof DocumentReplacedError && replacements < 3) {
        try {
          await this.reconcileProvider();
          if (this.readOnly) return;
          return await this.write(replacements + 1);
        } catch (cause) {
          error = cause;
        }
      }
      if (error instanceof TitleConflictError) {
        this.titleState = observeTitle(this.currentTitleState(), error.remoteTitle);
        this.conflict = error;
        if (writingSnapshot && this.creation === "created") return this.write(replacements);
        this.state = "failed";
      } else if (this.creation === "created" && isRefusal(error)) this.turnedAway();
      else {
        if (error instanceof InvalidSnapshotError) this.invalidVersion = this.version;
        this.state =
          error instanceof InvalidSnapshotError ||
          (error instanceof ResourceWriteError && [403, 413, 507].includes(error.status))
            ? "failed"
            : "retrying";
        if (this.state === "retrying" && !this.stopped) this.scheduleRetry();
      }
    }
    this.notify();
  }
  private async persistFullState() {
    const provider = this.provider;
    const updates = this.updates;
    const error = this.providerError;
    await provider?.persistFullState();
    // This acknowledgement covers only the state captured before the PUT.
    // New edits, provider replacements and later failures retain their retry
    // intent, including incremental writes racing either promotion or reconnect.
    if (provider === this.provider && updates === this.updates && error === this.providerError) {
      this.providerError = undefined;
      this.needsFullState = false;
    }
  }
  private async persistUpdates() {
    await this.recoverRetiredMirrors();
    await this.refreshLocalState();
    // Upgrade identity-free logs only on save, retaining an existing snapshot
    // identity (or the log's identity when migrating an older snapshot).
    if (this.stored?.data.instanceId) this.recordIdentity();
    const confirmed = encodeStateAsUpdate(this.doc);
    await this.provider?.flush();
    if (this.providerError || this.needsFullState) {
      // Failed or retired incremental writes remain in IndexedDB. Merge the
      // entire local state into the active log before clearing pending edits.
      await this.persistFullState();
    }
    await this.provider?.flush();
    if (this.providerError) throw this.providerError;
    if (this.provider) await this.checkLog(this.provider.store.container);
    return this.provider ? confirmed : undefined;
  }
  async resolveTitle(keepMine: boolean) {
    if (!this.stored || !this.conflict) return;
    await this.refreshLocalState();
    const remote = await this.store.read(this.stored.url);
    if (!remote) return;
    if (remote.readOnly) return this.lostWriteAccess(remote);
    if (
      !sameIncarnation(this.stored, remote) ||
      (remote.data.updateLog ?? docContainerUrls(remote.url).updateLog) !== this.updateContainer()
    ) {
      await this.replaceLog(remote);
      await this.flush();
      return;
    }
    this.titleState = resolveTitle(
      observeTitle(this.currentTitleState(), remote.data.title),
      keepMine,
    );
    this.title = mergeTitle(this.titleState).title;
    const localTitle = this.titleState.local;
    // Apply the explicit title choice to every mirror carrying that intent.
    // Otherwise a retained draft marker would reintroduce the rejected title.
    const rejectedTitle = this.conflict.localTitle;
    for (const mirror of [this.local, ...this.previousMirrors]) {
      if (!mirror) continue;
      await updateMirrorMetadata(
        mirror,
        (current) => {
          const edits = pendingEdits(current);
          if (!edits.some((edit) => edit.title === rejectedTitle)) return undefined;
          return pendingEditMetadata(
            edits.map((edit) =>
              edit.title === rejectedTitle
                ? {
                    ...edit,
                    title: this.title,
                    baseTitle: remote.data.title,
                    localTitle,
                    baseModified: remote.data.modified,
                  }
                : edit,
            ),
          );
        },
        () => true,
      );
    }
    this.stored = remote;
    this.pendingEdit = undefined;
    this.conflict = undefined;
    this.markDirty();
    await this.flush();
  }
  private scheduleRetry() {
    if (this.stopped) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.reconnect(), this.refused ? REFUSED_RETRY_MS : 4000);
  }
  private async syncContent(
    provider: SolidPersistence | CollaborativeProvider | undefined,
    sync: () => Promise<unknown>,
    allowStopped = false,
  ) {
    const updates = this.updates;
    await sync();
    if ((!this.stopped || allowStopped) && provider === this.provider && this.updates !== updates) {
      this.captureDoc();
      if (!this.matchesStored()) this.markDirty();
    }
  }
  /**
   * Single flight: the retry timer, the `online` event and poll merging share one
   * run, so two provider reconciliations never race. A run pending longer than
   * RECONNECT_STALE_MS is presumed hung (a stalled fetch) and a fresh one starts.
   */
  reconnect(): Promise<void> {
    const now = Date.now();
    const current = this.reconnecting;
    if (current && now - current.started < RECONNECT_STALE_MS) return current.run;
    const flight = {
      started: now,
      run: this.reconnectOnce().finally(() => {
        if (this.reconnecting === flight) this.reconnecting = undefined;
      }),
    };
    this.reconnecting = flight;
    return flight.run;
  }
  get log(): string | undefined {
    return this.stored && this.creation === "created" ? this.updateContainer() : undefined;
  }
  /** Whether this page added this entry to the update log. */
  wrote(url: string): boolean {
    return this.collaboration?.store.written.has(url) ?? false;
  }
  /**
   * Take in what others added to the update log. This happens every few seconds while they type,
   * so unlike `reconnect` it saves nothing itself: that waits for a pause as usual.
   */
  async follow(): Promise<void> {
    await this.reconnecting?.run;
    if (this.stopped) return;
    const provider = this.provider;
    if (!provider?.synced || provider.destroyed || this.providerError || this.trashed)
      return this.reconnect();
    try {
      await this.syncContent(provider, () => provider.sync());
    } catch {
      if (this.stopped || provider !== this.provider) return;
      // As in `reconnectOnce`: only a fresh provider replays what this one may have passed over.
      provider.destroy();
      return this.reconnect();
    }
  }
  private async reconnectOnce() {
    if (this.stopped) return;
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      this.online = false;
      await this.flush();
      this.scheduleRetry();
      this.notify();
      return;
    }
    this.online = true;
    if (this.readOnly) {
      // Without an answer the reader keeps what is on the screen, and it is asked for again.
      await this.refreshReader().catch(() => {});
      this.notify();
      return;
    }
    if (this.keeping) return;
    this.asking = this.refused;
    try {
      await this.refreshLocalState();
      if (this.creation === "created") await this.reconcileProvider();
      if (this.readOnly) return;
      const provider = this.provider;
      try {
        await this.syncContent(provider, async () => provider?.sync());
      } catch (error) {
        // sync() can advance its known-URL cursor before applying the batch.
        // A fresh provider must replay the complete log on the next attempt.
        provider?.destroy();
        throw error;
      }
      this.assertActive();
      if (this.provider && this.version !== this.savedVersion) this.needsFullState = true;
      if (!this.naming) await this.flush();
      await this.confirmSynced();
    } catch (error: unknown) {
      if (this.stopped) return;
      if (this.creation === "created" && isRefusal(error)) this.turnedAway();
      else {
        this.state = error instanceof InvalidSnapshotError ? "failed" : "retrying";
        if (this.state === "retrying") this.scheduleRetry();
      }
      this.notify();
    } finally {
      this.asking = false;
    }
  }
  private folderAction(url: string) {
    if (!this.shareFromFolder) return undefined;
    // Permissions and even the open document may change before the notice is clicked.
    return () => {
      if (this.session.active?.() === false) return;
      if (this.stored?.url === url && this.shareFromFolder) this.shareFromFolder();
      else toast("Open the document and choose Share.");
    };
  }
  /** Release the editor while pending writes retain their reconnect/retry owner. */
  release() {
    this.collaboration?.leave();
    this.onCreated = () => {};
    this.shareFromFolder = undefined;
    this.notify = () => {
      if (
        !this.opened ||
        this.readOnly ||
        this.state === "failed" ||
        (this.state === "saved" && this.version === this.savedVersion)
      )
        void this.destroy();
    };
    this.notify();
    if (this.stopped || this.backgroundCleanup) return;
    const online = () => void this.reconnect();
    const offline = () => {
      this.online = false;
    };
    window.addEventListener("online", online);
    window.addEventListener("offline", offline);
    this.backgroundCleanup = () => {
      window.removeEventListener("online", online);
      window.removeEventListener("offline", offline);
    };
    void this.flush().then(() => {
      this.notify();
      if (!this.stopped) this.scheduleRetry();
    });
  }
  destroy(): Promise<void> {
    if (this.destroyed) return this.destroyed;
    this.stopped = true;
    if (this.session.active?.() === false) this.collaboration?.destroy();
    else this.collaboration?.leave();
    this.backgroundCleanup?.();
    this.backgroundCleanup = undefined;
    this.notify = () => {};
    this.onCreated = () => {};
    this.shareFromFolder = undefined;
    if (this.timer) clearTimeout(this.timer);
    this.destroyed = (async () => {
      // An incomplete open must never allocate resources after this teardown.
      try {
        await this.mirrorRestart;
        await this.tail;
        if (this.opened) await this.flush();
        await this.provider?.flush().catch(() => {});
        await this.confirmSynced();
      } finally {
        this.provider?.destroy();
        await this.local?.destroy();
        await this.draftMirror?.destroy();
        for (const mirror of this.previousMirrors) await mirror.destroy();
        this.doc.destroy();
        this.closed();
      }
    })();
    return this.destroyed;
  }
}

/** Shared non-editor loader: validate the incarnation and replay its durable log. */
export async function loadDocument(
  resource: string,
  session: PodSession,
  expected?: StoredDocument,
): Promise<{ json: JSONContent; page: PageSetup }> {
  const runtime = new DocumentPersistence(session);
  try {
    await runtime.open(resource);
    // List exports and ordinary copies represent the original document.
    // Only the conflict action may copy an unshared local draft.
    if (runtime.closedToReader) throw new ResourceReadError(resource, 403);
    if (runtime.accessConflict) await runtime.resolveAccessConflict(false);
    if (expected && !sameIncarnation(expected, runtime.stored as StoredDocument))
      throw new DocumentReplacedError();
    return {
      json: withFootnotes(yDocToProsemirrorJSON(runtime.doc) as JSONContent, runtime.doc),
      page: readPageSetup(runtime.doc),
    };
  } finally {
    runtime.online = false;
    await runtime.destroy();
  }
}
/** The words of a document, without opening it in an editor. */
export async function loadDocumentContent(...from: Parameters<typeof loadDocument>) {
  return (await loadDocument(...from)).json;
}
