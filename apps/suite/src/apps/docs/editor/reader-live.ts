// AUTHORED-BY Claude Opus 5.6
import { type Editor, getSchema } from "@tiptap/react";
import {
  absolutePositionToRelativePosition,
  initProseMirrorDoc,
  relativePositionToAbsolutePosition,
  ySyncPluginKey,
} from "@tiptap/y-tiptap";
import { applyUpdate, createRelativePositionFromJSON, Doc } from "yjs";
import type { LivePeer } from "@/lib/live/room";
import { oneAtATime } from "@/lib/one-at-a-time";
import { mapConcurrent } from "@/lib/parallel";
import { liveCursor } from "../lib/editor/live-cursor";
import { readPageSetup } from "../lib/editor/page-setup";
import { assertUpdateIdentities, DocumentUpdateStore } from "../lib/model/update-store";
import { documentScopedFetch } from "./document-fetch";
import { baseExtensions } from "./extensions";
import { fits, type LiveWords } from "./live-words";
import type { DocumentPersistence } from "./persistence";

/** The page is drawn at most this often, and in a long document less. */
const DRAW_EVERY_MS = 50;

/**
 * A document that is open to read while others write in it. What is saved for readers is only as
 * new as the writer's last pause, and says nothing of where anybody is. So once a writer is here,
 * the page follows the document's log and the writers' own words. It never writes anything.
 */
export class ReaderLive {
  private readonly doc = new Doc();
  private readonly store: DocumentUpdateStore;
  private readonly read = new Set<string>();
  private readonly heard = new Map<string, LivePeer>();
  private readonly takenTo = new Map<string, number>();
  private readonly schema;
  private drawn: ReturnType<typeof initProseMirrorDoc> | undefined;
  private changed = true;
  private ready = false;
  private closed = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private drawAt = 0;

  constructor(
    private readonly runtime: DocumentPersistence,
    log: string,
    private readonly editor: Editor,
    private readonly show: (peer: LivePeer, cursor: unknown) => void,
  ) {
    const http = documentScopedFetch(runtime.session, () => runtime.stored?.url);
    const instance = runtime.stored?.data.instanceId;
    this.store = new DocumentUpdateStore(log, http, async () => {}, false, instance);
    this.schema = getSchema(baseExtensions(runtime.session.fetch));
    this.doc.on("update", () => {
      this.changed = true;
    });
  }

  /** What others have saved, read once more after a change that comes while it is being read. */
  readonly refresh: () => Promise<void> = oneAtATime(async () => {
    for (let attempt = 0; attempt < 3 && !this.closed; attempt++) {
      const urls = await this.store.listUpdateUrls({ revalidate: true });
      const added = urls.filter((url) => !this.read.has(url));
      let updates: Uint8Array[];
      try {
        updates = await mapConcurrent(added, (url) => this.store.readUpdate(url), 8);
      } catch (error) {
        // Put together with others while it was being read. It is in the next list.
        if (attempt < 2 && error instanceof Error && !("status" in error)) continue;
        throw error;
      }
      if (this.closed) return;
      assertUpdateIdentities(updates, this.runtime.stored?.data.instanceId);
      for (const update of updates) applyUpdate(this.doc, update);
      for (const url of added) this.read.add(url);
      if (!this.ready && urls.length) {
        this.ready = true;
        this.runtime.readerLog = this;
      }
      this.draw();
      return;
    }
  });

  hear(peer: LivePeer, said: LiveWords | undefined, update: Uint8Array | undefined): void {
    this.heard.set(peer.id, peer);
    if (!this.ready || (said && !this.take(peer.id, said, update)))
      void this.refresh()
        .then(() => {
          if (said && this.ready) this.take(peer.id, said, update);
          this.draw();
        })
        // Someone who may read the document but not its log sees who is here, and no more.
        .catch(() => this.show(peer, null));
    this.draw();
  }

  /** Gives false when the log has to be read first. */
  private take(from: string, said: LiveWords, update: Uint8Array | undefined): boolean {
    const known = this.takenTo.get(from) ?? 0;
    if (said.to <= known) return true;
    if (!update) {
      if (said.from > said.to) this.takenTo.set(from, said.to);
      return false;
    }
    try {
      if (!fits(this.doc, update)) return false;
      assertUpdateIdentities([update], this.runtime.stored?.data.instanceId);
      applyUpdate(this.doc, update);
    } catch {
      // Not a part of this document.
      return true;
    }
    this.takenTo.set(from, said.to);
    return said.from <= known + 1;
  }

  private draw() {
    if (this.closed || !this.ready) return;
    this.timer ??= setTimeout(
      () => {
        this.timer = undefined;
        this.drawNow();
      },
      Math.max(0, this.drawAt - Date.now()),
    );
  }

  private drawNow() {
    const { editor, runtime } = this;
    if (this.closed || editor.isDestroyed) return;
    const began = Date.now();
    const fragment = this.doc.getXmlFragment("prosemirror");
    if (this.changed || !this.drawn) {
      this.changed = false;
      const next = initProseMirrorDoc(fragment, this.schema);
      try {
        next.doc.check();
      } catch {
        return;
      }
      this.drawn = next;
      runtime.showToReader(next.doc, readPageSetup(this.doc));
    }
    const { mapping } = this.drawn;
    const binding = ySyncPluginKey.getState(editor.state);
    // This page's own copy of the document counts its letters differently.
    const here = (position: object) => {
      const at = relativePositionToAbsolutePosition(
        this.doc,
        fragment,
        createRelativePositionFromJSON(position),
        mapping,
      );
      return at === null || !binding?.binding
        ? undefined
        : absolutePositionToRelativePosition(at, binding.type, binding.binding.mapping);
    };
    for (const peer of this.heard.values()) {
      const cursor = liveCursor(peer.state.cursor);
      const [anchor, head] = [cursor && here(cursor.anchor), cursor && here(cursor.head)];
      this.show(peer, anchor && head ? { anchor, head } : null);
    }
    const now = Date.now();
    this.drawAt = now + Math.max(DRAW_EVERY_MS, 3 * (now - began));
  }

  left(peer: LivePeer): void {
    this.heard.delete(peer.id);
    this.takenTo.delete(peer.id);
  }

  close(): void {
    this.closed = true;
    clearTimeout(this.timer);
    if (this.runtime.readerLog === this) this.runtime.readerLog = undefined;
    this.doc.destroy();
  }
}
