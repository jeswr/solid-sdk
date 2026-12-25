// AUTHORED-BY Claude Opus 5.6
import { type LiveMessage, type LivePerson, readMessage, writeMessage } from "./message";
import { type LivePlace, PlaceRefused } from "./place";

/** With company, words go out this far apart at the closest, and later on a slow server. */
export const TOGETHER_EVERY_MS = 200;
/** A device that is short of power or data, with company. */
export const SPARING_EVERY_MS = 1_000;
/** Someone who only reads is not known here, and may be looking: they are told now and then. */
export const ALONE_EVERY_MS = 3_000;
/** Between the windows of one browser, which costs no request. */
const TABS_EVERY_MS = 40;
/** The longest silence of a page that is open, with company and without. */
export const [BEAT_TOGETHER_MS, BEAT_ALONE_MS] = [10_000, 25_000];
/** How long somebody found here has to show that they still are. */
export const ANSWER_MS = 12_000;
/** A page in the background for this long has left, until it is looked at again. */
export const AWAY_MS = 30_000;
const LONGEST_WAIT_MS = 30_000;
/** More people than this are not followed. */
export const MOST_PEERS = 20;

/** Somebody else's open page. The same person can have several. */
export interface LivePeer extends LivePerson {
  readonly id: string;
  /** What the app of that page said last. Not checked beyond its size: it is another's input. */
  readonly state: Readonly<Record<string, unknown>>;
}

export interface LiveRoomOptions {
  /** Where the pages meet: they must share exactly this. */
  room: string;
  /** Leaves word in a pod. Without it only the windows of this browser meet. */
  place?: LivePlace;
  person: LivePerson;
  /** Whether this person may write in the place. Someone who may not leaves no trace there. */
  writes: boolean;
  /** What to tell the others now. Called just before it is sent. */
  say(): { state: Record<string, unknown>; data?: Uint8Array | undefined };
  /** Somebody said something: where they are, and the bytes that their app sent along. */
  heard(peer: LivePeer, data: Uint8Array | undefined): void;
  left?(peer: LivePeer): void;
  /** Default: the browser's own, where it has one. */
  channel?: (name: string) => Pick<BroadcastChannel, "onmessage" | "postMessage" | "close">;
  /** Whether to go easy on the battery or the connection. */
  sparing?: () => boolean;
}

interface Known {
  readonly id: string;
  /** Their file, or undefined for another window of this browser. */
  readonly url: string | undefined;
  peer: LivePeer | undefined;
  turn: number;
  within: number;
  version: string | null;
  heardAt: number;
  /** Whether they have said anything since this page came. */
  here: boolean;
  reading: boolean;
  again: boolean;
  stop: () => void;
}

const ENDING = ".json";

/** The browser says so where it can; a battery is only known where it tells. */
export function sparingDevice(): () => boolean {
  let low = false;
  const device = navigator as {
    connection?: { saveData?: boolean };
    getBattery?: () => Promise<{ charging: boolean; level: number } & EventTarget>;
  };
  void device
    .getBattery?.()
    .then((battery) => {
      const read = () => {
        low = !battery.charging && battery.level <= 0.2;
      };
      read();
      battery.addEventListener("chargingchange", read);
      battery.addEventListener("levelchange", read);
    })
    .catch(() => {});
  return () => low || device.connection?.saveData === true;
}

/**
 * The pages that have one thing open, and what they say to each other. README.md tells how.
 * Everything here is short-lived: what must be kept is saved elsewhere, by the app.
 */
export class LiveRoom {
  readonly id: string = crypto.randomUUID();
  private readonly known = new Map<string, Known>();
  private readonly tabs: ReturnType<NonNullable<LiveRoomOptions["channel"]>> | undefined;
  private readonly sparing: () => boolean;
  private readonly url: string | undefined;
  private turn = 0;
  private writes: boolean;
  /** The server tells of changes here. Until then nothing is written. */
  private told = false;
  private stopWatch = () => {};
  /** Something waits to be said: at the next chance, or some time. */
  private news: "soon" | "later" | undefined;
  private writing: Promise<void> | undefined;
  private written = false;
  private writtenAt = Number.NEGATIVE_INFINITY;
  /** Not before this. */
  private writeAt = 0;
  private failures = 0;
  private writeTimer: ReturnType<typeof setTimeout> | undefined;
  private writeDue = 0;
  private tabTimer: ReturnType<typeof setTimeout> | undefined;
  private awayTimer: ReturnType<typeof setTimeout> | undefined;
  /** To the other windows of this browser. */
  private saidAt = 0;
  private round: ReturnType<typeof setInterval> | undefined;
  private open = false;
  private closed = false;

  constructor(private readonly options: LiveRoomOptions) {
    const { place, room, person } = options;
    this.writes = options.writes;
    this.url = place && `${place.folder}${this.id}${ENDING}`;
    this.sparing = options.sparing ?? sparingDevice();
    const channel =
      options.channel ??
      (typeof BroadcastChannel === "function" && ((name: string) => new BroadcastChannel(name)));
    // Windows signed in as someone else hear of each other through the pod alone.
    if (channel) this.tabs = channel(`suite.live:${JSON.stringify([person.webId, room])}`);
    if (this.tabs) this.tabs.onmessage = ({ data }) => this.fromTab(data);
    document.addEventListener("visibilitychange", this.looked);
    addEventListener("pagehide", this.gone);
    addEventListener("pageshow", this.looked);
    if (!document.hidden) this.enter();
  }

  /** Who else is here now. */
  get peers(): LivePeer[] {
    return [...this.known.values()].flatMap(({ here, peer }) => (here && peer ? [peer] : []));
  }

  /** There is something to say. `later` is for what nobody waits for: it goes along, or in a second. */
  changed(when: "soon" | "later" = "soon"): void {
    if (this.closed || !this.open) return;
    if (this.news !== "soon") this.news = when;
    if (this.windows)
      this.tabTimer ??= setTimeout(() => {
        this.tabTimer = undefined;
        this.toTabs();
      }, TABS_EVERY_MS);
    this.plan();
  }

  /** Leave for good. Settles when this page's word is taken back, or could not be. */
  async close(): Promise<void> {
    if (this.closed) return;
    const alone = !this.known.size;
    const leaving = this.leave();
    this.closed = true;
    document.removeEventListener("visibilitychange", this.looked);
    removeEventListener("pagehide", this.gone);
    removeEventListener("pageshow", this.looked);
    clearTimeout(this.awayTimer);
    this.tabs?.close();
    const { place } = this.options;
    // The last one out takes the folder along. A server keeps one that is not empty after all.
    if ((await leaving) && alone && place) await place.remove(place.folder).catch(() => {});
  }

  private readonly looked = () => {
    clearTimeout(this.awayTimer);
    this.awayTimer = undefined;
    if (document.hidden) this.awayTimer = setTimeout(this.gone, AWAY_MS);
    else this.enter();
  };
  private readonly gone = () => void this.leave();

  private enter() {
    if (this.open || this.closed) return;
    this.open = true;
    this.round = setInterval(() => this.look(), 1_000);
    const { place } = this.options;
    if (place)
      this.stopWatch = place.watch(place.folder, {
        on: () => void this.arrive(place),
        changed: (url, gone) => {
          const known = this.known.get(url);
          // What somebody known here says is told by the watch on their own file.
          if (known && gone) this.forget(known);
          else if (!known && !gone && url !== place.folder) void this.meet(url, true);
        },
        never: () => {
          this.told = false;
          this.takeBack().catch(() => {});
        },
      });
    this.tabs?.postMessage({ from: this.id, who: true, text: this.message() });
  }

  /** Whether this page had written something, which is gone now. */
  private async leave(): Promise<boolean> {
    if (!this.open) return false;
    this.open = false;
    this.told = false;
    this.stopWatch();
    clearInterval(this.round);
    clearTimeout(this.writeTimer);
    clearTimeout(this.tabTimer);
    this.writeTimer = undefined;
    this.tabTimer = undefined;
    this.tabs?.postMessage({ from: this.id, left: true });
    for (const known of [...this.known.values()]) this.forget(known);
    return this.takeBack().catch(() => false);
  }

  private async takeBack(): Promise<boolean> {
    const { url, writing } = this;
    if (!this.written || !url) return false;
    this.written = false;
    const remove = () => this.options.place?.remove(url);
    // At once, for a page that closes; and again if a write was still on its way.
    await remove();
    if (writing) {
      await writing;
      if (!this.open) await remove();
    }
    return true;
  }

  private async arrive(place: LivePlace) {
    const found = await place.list().catch(() => []);
    if (!this.open) return;
    // Read before this page shows itself, so that what they say to it is seen to be new.
    await Promise.all(found.slice(-MOST_PEERS).map((url) => this.meet(url, false)));
    if (!this.open) return;
    this.told = true;
    this.plan(0);
  }

  /** Follow a file: somebody's who has just come (`arrived`), or one that was found here. */
  private async meet(url: string, arrived: boolean): Promise<void> {
    const { place } = this.options;
    if (!place || url === this.url || !url.endsWith(ENDING) || this.known.size >= MOST_PEERS)
      return;
    const id = url.slice(place.folder.length, -ENDING.length);
    // Another window of this browser says everything directly.
    if (this.known.has(id) || this.known.has(url)) return;
    const known = this.remember(url, id, url);
    known.here = arrived;
    known.stop = place.watch(url, {
      // What was said while the watch was being set up.
      on: () => void this.read(known),
      changed: () => void this.read(known),
      never: () => {},
    });
    // So that they know who is here already.
    if (arrived) this.plan(0);
    await this.read(known);
  }

  private remember(key: string, id: string, url: string | undefined): Known {
    const known: Known = {
      id,
      url,
      peer: undefined,
      turn: 0,
      within: BEAT_ALONE_MS,
      version: null,
      heardAt: Date.now(),
      here: false,
      reading: false,
      again: false,
      stop: () => {},
    };
    this.known.set(key, known);
    return known;
  }

  private forget(known: Known) {
    known.stop();
    if (!this.known.delete(known.url ?? known.id)) return;
    if (known.here && known.peer) this.options.left?.(known.peer);
  }

  private async read(known: Known): Promise<void> {
    known.again = true;
    if (known.reading) return;
    known.reading = true;
    try {
      while (known.again && this.known.get(known.url as string) === known) {
        known.again = false;
        const found = await this.options.place?.read(known.url as string);
        if (this.known.get(known.url as string) !== known) return;
        if (!found) return this.forget(known);
        known.version = found.etag;
        const message = readMessage(found.text);
        if (message) this.hear(known, message);
      }
    } catch {
      // Asked again when they say more, or when they have been silent for too long.
    } finally {
      known.reading = false;
    }
  }

  private hear(known: Known, message: LiveMessage) {
    if (message.turn <= known.turn) return;
    // The first word found here may be from someone whose tab has crashed; the next is not.
    if (known.turn > 0) known.here = true;
    known.turn = message.turn;
    known.within = message.within;
    known.heardAt = Date.now();
    const { webId, name, state, data } = message;
    known.peer = { id: known.id, webId, name, state };
    if (known.here) this.options.heard(known.peer, data);
  }

  private fromTab(said: unknown) {
    if (!this.open || typeof said !== "object" || said === null) return;
    const { from, who, left, text } = said as Record<string, unknown>;
    if (typeof from !== "string" || from === this.id) return;
    const known = this.known.get(from);
    if (left) {
      if (known) this.forget(known);
      return;
    }
    const message = typeof text === "string" ? readMessage(text) : undefined;
    if (!message || (!known && this.known.size >= MOST_PEERS)) return;
    const { place } = this.options;
    const file = place && this.known.get(`${place.folder}${from}${ENDING}`);
    // Known by their file until now.
    file?.stop();
    if (file) this.known.delete(file.url as string);
    const window = known ?? this.remember(from, from, undefined);
    window.here = true;
    window.turn = Math.max(window.turn, file?.turn ?? 0);
    window.peer ??= file?.peer;
    this.hear(window, message);
    if (who) this.toTabs();
  }

  /** Once a second: who has been silent for too long, and whether it is time to say something. */
  private look() {
    const now = Date.now();
    for (const known of [...this.known.values()]) {
      const silent = now - known.heardAt;
      if (silent < (known.here ? known.within * 2.5 : ANSWER_MS)) continue;
      if (!known.url) this.forget(known);
      else if (!known.reading) void this.ask(known);
    }
    if (now - this.writtenAt >= this.beat) this.plan(0);
    if (this.windows && now - this.saidAt >= BEAT_TOGETHER_MS) this.toTabs();
  }

  /** The server may have failed to tell. Whoever has said nothing new has left without a word. */
  private async ask(known: Known) {
    const { turn } = known;
    await this.read(known);
    if (known.turn !== turn || this.known.get(known.url as string) !== known) return;
    this.forget(known);
    if (this.writes)
      await this.options.place
        ?.remove(known.url as string, known.version ?? undefined)
        .catch(() => {});
  }

  private get company() {
    return [...this.known.values()].some(({ here, url }) => here && url);
  }
  /** Whether another window of this browser has it open. */
  private get windows() {
    return [...this.known.values()].some(({ url }) => !url);
  }
  private get beat() {
    return this.company ? BEAT_TOGETHER_MS : BEAT_ALONE_MS;
  }

  private message(): string {
    const { person, say } = this.options;
    return writeMessage({
      ...person,
      turn: ++this.turn,
      within: this.beat,
      ...say(),
    } as LiveMessage);
  }

  private toTabs() {
    this.saidAt = Date.now();
    if (this.open) this.tabs?.postMessage({ from: this.id, text: this.message() });
  }

  /** Write when it is time to, or after `wait` at the soonest. */
  private plan(wait = this.news === "later" ? 1_000 : 0) {
    if (!this.told || !this.writes || this.writing || !this.open) return;
    const now = Date.now();
    const at = Math.max(now + wait, this.writeAt, this.company ? 0 : this.aloneAt());
    if (this.writeTimer !== undefined) {
      if (this.writeDue <= at) return;
      clearTimeout(this.writeTimer);
    }
    this.writeDue = at;
    this.writeTimer = setTimeout(() => {
      this.writeTimer = undefined;
      this.writing = this.write().finally(() => {
        this.writing = undefined;
        if (this.news) this.plan();
      });
    }, at - now);
  }
  private aloneAt() {
    return this.known.size ? 0 : this.writtenAt + ALONE_EVERY_MS;
  }

  private async write(): Promise<void> {
    const { place } = this.options;
    if (!place || !this.url) return;
    this.news = undefined;
    const began = Date.now();
    this.writtenAt = began;
    this.written = true;
    try {
      await place.write(this.url, this.message());
      this.failures = 0;
      const now = Date.now();
      const took = now - began;
      const apart = this.sparing() ? SPARING_EVERY_MS : TOGETHER_EVERY_MS;
      // Half as long as it took, at least: a slow server gets time for other things.
      this.writeAt = now + Math.max(apart - took, took / 2);
    } catch (error) {
      if (error instanceof PlaceRefused) this.writes = false;
      else {
        this.news ??= "soon";
        this.writeAt = Date.now() + Math.min(LONGEST_WAIT_MS, 1_000 * 2 ** this.failures++);
      }
    }
  }
}
