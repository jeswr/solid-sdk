// AUTHORED-BY Claude Opus 5.6
// biome-ignore-all assist/source/organizeImports: Establish the DOM before the player is loaded.
import "./drive-ui-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AudioStatus } from "../src/apps/music/lib/browser/audio";
import type { MusicTrack } from "../src/apps/music/lib/data/library";
import { queueKey, queueMemory } from "../src/apps/music/playback/memory";
import { createPlayer, type Player } from "../src/apps/music/playback/player";
import { createPlaybackStore } from "../src/apps/music/playback/store";
import type { PodSession } from "../src/lib/session/pod-session";

const audio = vi.hoisted(() => ({
  prime: vi.fn(),
  seek: vi.fn(),
  load: vi.fn(),
  restart: vi.fn(),
  play: vi.fn(),
  pause: vi.fn(),
  stop: vi.fn(),
  volume: vi.fn(),
  dispose: vi.fn(),
  update: (_status: Partial<AudioStatus>) => {},
  ended: () => {},
}));
vi.mock("../src/apps/music/lib/browser/audio", () => ({
  createAudioEngine: (
    _fetch: unknown,
    _root: string,
    update: (status: AudioStatus) => void,
    ended: () => void,
  ) => {
    audio.update = (status) =>
      update({
        elapsed: 0,
        duration: 100,
        listened: 0,
        playing: true,
        wantsPlay: true,
        loading: false,
        error: "",
        ...status,
      });
    audio.ended = ended;
    return audio;
  },
  mediaSession: () => () => {},
  mediaPlaybackState: () => {},
}));
vi.mock("@jeswr/suite-ui", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const account = { webId: "https://a.test/profile#me", storageUrl: "https://a.test/" };
const other = { webId: "https://b.test/profile#me", storageUrl: "https://b.test/" };
const session = { ...account, mode: "demo", fetch: vi.fn() } as unknown as PodSession;
const song = (name: string, file = true) =>
  ({
    id: `https://a.test/music/tracks/${name}.ttl#it`,
    title: name,
    artist: "Artist",
    albumId: "https://a.test/music/albums/a.ttl#it",
    ...(file ? { contentUrl: `https://a.test/music/files/${name}.wav` } : {}),
  }) as unknown as MusicTrack;
const list = ["a", "b", "c", "d"].map((name) => song(name));
const titles = (player: Player) =>
  player.getState().queue.entries.map((entry) => entry.track.title);
let players: Player[] = [];
function open(memory = queueMemory(account)): Player {
  const player = createPlayer({ session: () => session, memory, onListen: () => {} });
  players.push(player);
  return player;
}
beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
});
afterEach(() => {
  for (const player of players) player.dispose();
  players = [];
  vi.useRealTimers();
});

describe("the player", () => {
  it("plays a list from the chosen song and carries on through the rest of it", () => {
    const player = open();
    player.playTracks(list, { from: 2 });
    expect(titles(player)).toEqual(["a", "b", "c", "d"]);
    expect(player.getState().current?.title).toBe("c");
    expect(audio.prime).toHaveBeenCalledOnce();
    audio.ended();
    expect(player.getState().current?.title).toBe("d");
    expect(audio.load).toHaveBeenLastCalledWith(list[3]?.contentUrl);
  });

  it("leaves songs without a file out and still starts at the chosen one", () => {
    const player = open();
    player.playTracks([song("x", false), ...list], { from: 2 });
    expect(titles(player)).toEqual(["a", "b", "c", "d"]);
    expect(player.getState().current?.title).toBe("b");
    player.playTracks([song("y", false)]);
    expect(player.getState().current?.title).toBe("b");
  });

  it("shuffles every song in, beginning with the one that plays", () => {
    const player = open();
    player.playTracks(list, { shuffle: true });
    expect(titles(player).toSorted()).toEqual(["a", "b", "c", "d"]);
    expect(player.getState().current?.title).toBe(titles(player)[0]);
  });

  it("jumps within the queue without changing it", () => {
    const player = open();
    player.playTracks(list);
    const last = player.getState().queue.entries[3];
    player.jump(last?.id ?? "");
    expect(player.getState().current?.title).toBe("d");
    expect(titles(player)).toEqual(["a", "b", "c", "d"]);
    player.jump("nowhere");
    expect(player.getState().current?.title).toBe("d");
  });

  it("stops after the current song when asked to", () => {
    const player = open();
    player.playTracks(list);
    player.setSleep({ kind: "song" });
    audio.load.mockClear();
    audio.ended();
    expect(player.getState().current?.title).toBe("a");
    expect(player.getState().sleep).toEqual({ kind: "off" });
    expect(audio.load).not.toHaveBeenCalled();
    expect(audio.restart).not.toHaveBeenCalled();
  });

  it("fades out and pauses when the sleep timer runs out, then puts the volume back", () => {
    vi.useFakeTimers();
    const player = open();
    player.playTracks(list);
    audio.update({});
    player.setSleep({ kind: "time", until: Date.now() + 60_000 });
    vi.advanceTimersByTime(59_000);
    expect(audio.pause).not.toHaveBeenCalled();
    audio.volume.mockClear();
    vi.advanceTimersByTime(5_000);
    expect(audio.pause).not.toHaveBeenCalled();
    expect(audio.volume.mock.lastCall?.[0]).toBeLessThan(0.6);
    vi.advanceTimersByTime(10_000);
    expect(audio.pause).toHaveBeenCalledOnce();
    expect(audio.volume).toHaveBeenLastCalledWith(0.8, false);
    expect(player.getState().sleep).toEqual({ kind: "off" });
  });

  it("offers the last queue again, paused where it stopped, without loading anything", () => {
    const first = open();
    first.playTracks(list, { from: 1 });
    audio.update({ elapsed: 42.7 });
    first.dispose();
    audio.load.mockClear();

    const again = open();
    const saved = queueMemory(account).load();
    expect(saved).toMatchObject({ index: 1, elapsed: 42, repeat: "off" });
    // One song has left the library since.
    again.restore(saved as NonNullable<typeof saved>, [list[0], list[1], list[3]] as MusicTrack[]);
    expect(titles(again)).toEqual(["a", "b", "d"]);
    expect(again.getState()).toMatchObject({ started: false, active: false });
    expect(again.getElapsed()).toBe(42);
    expect(audio.load).not.toHaveBeenCalled();
    again.toggle();
    expect(audio.load).toHaveBeenCalledWith(list[1]?.contentUrl, { at: 42 });
  });

  it("does not replace what is playing with an older queue", () => {
    const player = open();
    player.playTracks([song("z")]);
    player.restore({ tracks: [list[0]?.id ?? ""], index: 0, elapsed: 5, repeat: "off" }, list);
    expect(titles(player)).toEqual(["z"]);
  });

  it("forgets everything when it is cleared, and closing it writes nothing back", () => {
    const player = open();
    player.playTracks(list);
    expect(localStorage.getItem(queueKey(account))).toContain("a.ttl");
    player.clear();
    expect(audio.stop).toHaveBeenCalled();
    expect(player.getState().current).toBeUndefined();
    player.dispose();
    expect(localStorage.length).toBe(0);
  });
});

describe("the remembered queue", () => {
  it("belongs to one account", () => {
    queueMemory(account).save({ tracks: ["x"], index: 0, elapsed: 1, repeat: "all" });
    expect(queueMemory(other).load()).toBeUndefined();
    queueMemory(other).clear();
    expect(queueMemory(account).load()).toEqual({
      tracks: ["x"],
      index: 0,
      elapsed: 1,
      repeat: "all",
    });
  });
  it("keeps the current song when the queue is very long", () => {
    const tracks = Array.from({ length: 2_000 }, (_, index) => `t${index}`);
    for (const index of [0, 900, 1_999]) {
      queueMemory(account).save({ tracks, index, elapsed: 0, repeat: "off" });
      const saved = queueMemory(account).load();
      expect(saved?.tracks).toHaveLength(500);
      expect(saved?.tracks[saved.index]).toBe(`t${index}`);
    }
  });
  it("ignores what it cannot read", () => {
    for (const text of ["{", "null", "[]", '{"tracks":[1],"index":0,"elapsed":0,"repeat":"off"}']) {
      localStorage.setItem(queueKey(account), text);
      expect(queueMemory(account).load()).toBeUndefined();
    }
  });
});

describe("the store between pages and player", () => {
  const fake = (started: boolean) => ({ getState: () => ({ started }) }) as unknown as Player;
  it("hands over what was asked before the player arrived", () => {
    const store = createPlaybackStore();
    const work = vi.fn();
    store.run(work);
    store.want();
    store.run(work);
    const player = fake(false);
    store.attach(player);
    expect(work).toHaveBeenCalledExactlyOnceWith(player);
  });
  it("never gives one account's request to the next account's player", () => {
    const store = createPlaybackStore();
    store.want();
    const [mine, theirs] = [fake(true), fake(false)];
    store.attach(mine);
    store.detach(mine);
    const work = vi.fn();
    store.attach(theirs);
    expect(work).not.toHaveBeenCalled();
    store.detach(mine);
    expect(store.player).toBe(theirs);
  });
  it("lets the player go when Music closes, unless something has been played", () => {
    for (const started of [false, true]) {
      const store = createPlaybackStore();
      store.want();
      store.attach(fake(started));
      store.release();
      expect(store.wanted).toBe(started);
    }
  });
});
