// AUTHORED-BY Claude Opus 5.6
import { Awareness } from "y-protocols/awareness";
import { Doc } from "yjs";
import { podPlace } from "@/lib/live/place";
import { type LivePeer, LiveRoom } from "@/lib/live/room";
import type { PodSession } from "@/lib/session/pod-session";
import type { CollaborativeProvider } from "./collaboration";
import { type LiveWords, liveFolder, readWords } from "./live-words";

/** The part of the provider that this uses: the words of a document that is being written. */
export type LiveWriting = Pick<CollaborativeProvider, "words" | "hear" | "parted" | "onWords">;

export interface DocumentLiveOptions {
  session: PodSession;
  /** The container of the document's update log. */
  log: string;
  /** Absent for someone who may only read, and leaves nothing in the pod. */
  writing?: LiveWriting;
  /** Read what others have saved. */
  follow: () => Promise<unknown>;
  /** In place of `writing`: what a reader does with what somebody types and where they are. */
  reader?: {
    hear(peer: LivePeer, said: LiveWords | undefined, update: Uint8Array | undefined): void;
    left(peer: LivePeer): void;
  };
  room?: (options: ConstructorParameters<typeof LiveRoom>[0]) => LiveRoom;
}

/**
 * The others who have a document open now: their cursors, and their words as they type them. Words
 * are also saved in the update log, by whoever typed them, and what is said here is never the only
 * copy: this only shortens the way to the others' screens.
 */
export class DocumentLive {
  /** Everybody's cursors, for the editor. The states come from other people. */
  readonly awareness: Awareness;
  private readonly room: LiveRoom;
  /** The editor knows people by number. These can't be the number of a real document. */
  private readonly numbers = new Map<string, number>();
  private next = 2 ** 40;
  private closed = false;

  constructor(private readonly options: DocumentLiveOptions) {
    const { session, log, writing } = options;
    this.awareness = new Awareness(new Doc());
    this.awareness.setLocalState({});
    const folder = liveFolder(log);
    const open = options.room ?? ((given) => new LiveRoom(given));
    this.room = open({
      room: folder,
      ...(session.mode !== "demo" && { place: podPlace(session, folder) }),
      person: { webId: session.webId, name: session.displayName || session.webId },
      writes: !!writing,
      say: () => {
        const { said, update } = writing?.words() ?? {};
        const cursor = this.awareness.getLocalState()?.cursor ?? null;
        return { state: { cursor, ...(said && { words: said }) }, data: update };
      },
      heard: (peer, data) => this.heard(peer, data),
      left: (peer) => {
        options.reader?.left(peer);
        this.show(peer, null);
        void writing?.parted(peer.id).catch(() => {});
      },
    });
    this.awareness.on("change", this.moved);
    if (writing) writing.onWords = (when) => this.room.changed(when);
  }

  private readonly moved = (_: unknown, origin: unknown) => {
    if (origin !== this) this.room.changed();
  };

  private heard(peer: LivePeer, data: Uint8Array | undefined) {
    const said = readWords(peer.state.words);
    const { reader, writing, follow } = this.options;
    if (reader) {
      this.show(peer, this.awareness.states.get(this.numbers.get(peer.id) ?? 0)?.cursor);
      return reader.hear(peer, said, data);
    }
    // Their words first: the cursor stands behind them.
    const take = () => !said || !writing || writing.hear(peer.id, said, data);
    try {
      if (!take())
        void follow()
          .then(() => !this.closed && take())
          .catch(() => {});
    } catch {
      // Not a part of this document: whatever else it is, it is not shown.
      return;
    }
    this.show(peer, peer.state.cursor);
  }

  /** Somebody's place in the document, or null for none. Someone who has left goes. */
  show(peer: LivePeer, cursor: unknown) {
    const { awareness } = this;
    const here = this.room.peers.some(({ id }) => id === peer.id);
    const known = this.numbers.get(peer.id);
    const number = known ?? this.next++;
    if (here) {
      this.numbers.set(peer.id, number);
      const { webId, name } = peer;
      const before = awareness.states.get(number);
      const state = { user: { webId, name }, cursor: cursor ?? null };
      if (before && JSON.stringify(before) === JSON.stringify(state)) return;
      awareness.states.set(number, state);
    } else {
      this.numbers.delete(peer.id);
      if (!awareness.states.delete(number)) return;
    }
    const change = {
      added: here && known === undefined ? [number] : [],
      updated: here && known !== undefined ? [number] : [],
      removed: here ? [] : [number],
    };
    awareness.emit("change", [change, this]);
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    const { writing } = this.options;
    if (writing) writing.onWords = undefined;
    this.awareness.off("change", this.moved);
    this.awareness.destroy();
    this.awareness.doc.destroy();
    await this.room.close();
  }
}
