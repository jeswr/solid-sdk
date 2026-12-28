// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
// biome-ignore-all assist/source/organizeImports: Establish the DOM before the player is loaded.
import "./drive-ui-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "@jeswr/suite-ui";
import type { AudioStatus } from "../src/apps/music/lib/browser/audio";
import type { MusicTrack } from "../src/apps/music/lib/data/library";
import { announceSignOut, queueKey, queueMemory } from "../src/apps/music/playback/memory";
import { createPlayer, type Player } from "../src/apps/music/playback/player";
import { syncQueue } from "../src/apps/music/playback/resume";
import type { QueueVersion, PodQueue } from "../src/apps/music/playback/pod-queue";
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
  prepare: vi.fn(),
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
  mediaPosition: () => {},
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

  it("goes on shuffling when a song is picked while shuffle is on, and gives the list's own order back", () => {
    const player = open();
    player.playTracks(list, { shuffle: true });
    player.playTracks(list, { from: 2 });
    expect(player.getState().current?.title).toBe("c");
    expect(titles(player)[0]).toBe("c");
    expect(player.getState().queue.unshuffledOrder).not.toBeNull();
    player.dispatch({ type: "shuffle", enabled: false, seed: 0 });
    expect(titles(player)).toEqual(["a", "b", "c", "d"]);
    // Play on an album plays it in order, whatever came before.
    player.playTracks(list, { shuffle: true });
    player.playTracks(list);
    expect(titles(player)).toEqual(["a", "b", "c", "d"]);
  });

  it("clears what comes next without stopping the song, and puts it back", () => {
    const player = open();
    player.playTracks(list, { from: 1 });
    audio.load.mockClear();
    const undo = player.keepCurrent();
    expect(titles(player)).toEqual(["b"]);
    player.enqueue(song("e"), false);
    undo();
    expect(titles(player)).toEqual(["a", "b", "c", "d", "e"]);
    expect(player.getState().current?.title).toBe("b");
    expect(audio.load).not.toHaveBeenCalled();
    expect(audio.stop).not.toHaveBeenCalled();
    // Once another list plays, the old one stays gone.
    const late = player.keepCurrent();
    player.playTracks([song("z")]);
    late();
    expect(titles(player)).toEqual(["z"]);
    player.dispatch({ type: "shuffle", enabled: true, seed: 1 });
    player.enqueue([song("x"), song("y")], false);
    const shuffled = player.keepCurrent();
    player.enqueue(song("w"), false);
    shuffled();
    player.dispatch({ type: "shuffle", enabled: false, seed: 0 });
    expect(titles(player)).toEqual(["z", "x", "y", "w"]);
  });

  it("starts as loud as it was left on this device, and Unmute always brings sound", () => {
    const first = open();
    first.setVolume(0.35);
    expect(open().getState().volume).toBe(0.35);
    expect(audio.volume).toHaveBeenLastCalledWith(0.35, false);
    first.setVolume(0);
    first.setMuted(false);
    expect(first.getState()).toMatchObject({ volume: 0.8, muted: false });
    localStorage.setItem("music:volume", "loud");
    expect(open().getState().volume).toBe(0.8);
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
    player.setSleep({ kind: "time", until: Date.now() + 60_000, minutes: 1 });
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

  // Shuffle used to look switched off after a reload, and the list's own order was lost.
  it("remembers that the queue was shuffled, and the order from before", () => {
    const first = open();
    first.playTracks(list, { from: 1 });
    first.dispatch({ type: "shuffle", enabled: true, seed: 5 });
    const shuffled = titles(first);
    first.dispose();
    const saved = queueMemory(account).load();
    const again = open();
    again.restore(saved as NonNullable<typeof saved>, list);
    expect(titles(again)).toEqual(shuffled);
    again.dispatch({ type: "shuffle", enabled: false, seed: 0 });
    expect(titles(again)).toEqual(["a", "b", "c", "d"]);
    // An order that does not fit the songs is left out; the songs are still there.
    const key = queueKey(account);
    localStorage.setItem(key, JSON.stringify({ ...saved, order: [0, 0, 1, 9] }));
    expect(queueMemory(account).load()?.order).toBeUndefined();
    const long = Array.from({ length: 600 }, (_, i) => `song-${i}`);
    const order = long.map((_, i) => 599 - i);
    queueMemory(account).save({ tracks: long, index: 550, elapsed: 0, repeat: "off", order });
    expect(queueMemory(account).load()).toMatchObject({
      index: 450,
      order: order.slice(0, 500).map((i) => i - 100),
    });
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

describe("the end of the queue", () => {
  it("keeps the last song, paused at its start, and adds to the queue instead of replacing it", () => {
    const player = open();
    player.playTracks(list, { from: 3 });
    audio.update({ elapsed: 99 });
    audio.load.mockClear();
    // The browser pauses the element just before it says that the song has ended.
    audio.update({ elapsed: 100, playing: false });
    audio.ended();
    expect(player.getState()).toMatchObject({ active: false, current: { title: "d" } });
    expect(player.getElapsed()).toBe(0);
    expect(queueMemory(account).load()).toMatchObject({ index: 3, elapsed: 0 });
    player.enqueue(song("e"), false);
    expect(titles(player)).toEqual(["a", "b", "c", "d", "e"]);
    expect(audio.load).not.toHaveBeenCalled();
    player.toggle();
    expect(audio.restart).toHaveBeenCalledOnce();
  });
  it("ignores Next on the last song", () => {
    const player = open();
    player.playTracks(list, { from: 3 });
    audio.update({ elapsed: 30 });
    audio.load.mockClear();
    player.next();
    expect(player.getState()).toMatchObject({ active: true, current: { title: "d" } });
    expect(player.getElapsed()).toBe(30);
    expect(audio.load).not.toHaveBeenCalled();
  });
});

describe("a queue whose songs go", () => {
  const paused = (from: number) => {
    const player = open();
    player.playTracks(list, { from });
    audio.update({});
    audio.update({ playing: false, wantsPlay: false });
    audio.load.mockClear();
    return player;
  };
  const id = (player: Player, title: string) =>
    player.getState().queue.entries.find((entry) => entry.track.title === title)?.id ?? "";

  // It used to start the next song, or the one before when the last was removed.
  it.each([
    [1, "c"],
    [3, "c"],
  ])("stays paused when the current song %i is removed", (from, next) => {
    const player = paused(from);
    player.dispatch({ type: "remove", id: player.getState().queue.currentId ?? "" });
    expect(player.getState().current?.title).toBe(next);
    expect(audio.load).not.toHaveBeenCalled();
    expect(audio.stop).toHaveBeenCalled();
    player.toggle();
    expect(audio.load).toHaveBeenCalledExactlyOnceWith(
      list.find((track) => track.title === next)?.contentUrl,
    );
  });
  it("goes on with the next song while playing, and stops when there is none", () => {
    const player = open();
    player.playTracks(list, { from: 2 });
    audio.update({});
    player.dispatch({ type: "remove", id: id(player, "c") });
    expect(audio.load).toHaveBeenLastCalledWith(list[3]?.contentUrl);
    audio.load.mockClear();
    player.dispatch({ type: "remove", id: id(player, "d") });
    expect(player.getState().current?.title).toBe("b");
    expect(audio.load).not.toHaveBeenCalled();
  });

  const library = (tracks: MusicTrack[], albums: unknown[] = []) =>
    ({ tracks, albums }) as unknown as Parameters<Player["follow"]>[0];
  it("drops the songs that left the library, also from the order before shuffling", () => {
    const player = open();
    player.playTracks(list, { from: 1 });
    audio.update({});
    player.dispatch({ type: "shuffle", enabled: true, seed: 3 });
    audio.load.mockClear();
    player.follow(library([list[1], list[3]] as MusicTrack[]));
    expect(player.getState().current?.title).toBe("b");
    expect(audio.load).not.toHaveBeenCalled();
    player.dispatch({ type: "shuffle", enabled: false, seed: 0 });
    expect(titles(player)).toEqual(["b", "d"]);
    // The song that is playing is deleted: the next one follows.
    player.follow(library([list[3]] as MusicTrack[]));
    expect(player.getState().current?.title).toBe("d");
    expect(audio.load).toHaveBeenCalledExactlyOnceWith(list[3]?.contentUrl);
    player.follow(library([]));
    expect(player.getState().current).toBeUndefined();
    expect(localStorage.length).toBe(0);
  });
  // Undo used to put a deleted song back into the queue, where it can't play.
  it("puts a cleared queue back without the songs that were deleted meanwhile", () => {
    const player = open();
    player.playTracks(list, { from: 1 });
    player.dispatch({ type: "shuffle", enabled: true, seed: 3 });
    const undo = player.keepCurrent();
    const renamed = { ...(list[3] as MusicTrack), title: "D, renamed" };
    player.follow(library([list[0], list[1], renamed] as MusicTrack[]));
    expect(titles(player)).toEqual(["b"]);
    undo();
    player.dispatch({ type: "shuffle", enabled: false, seed: 0 });
    expect(titles(player)).toEqual(["a", "b", "D, renamed"]);
    // Undone already: the next change of the library is about the queue alone.
    player.follow(library([list[1]] as MusicTrack[]));
    expect(titles(player)).toEqual(["b"]);
  });
  it("takes new details without touching the music, and keeps each song's album", () => {
    const player = open();
    const other = { ...song("b"), albumId: "https://a.test/music/albums/b.ttl#it" };
    player.playTracks([song("a"), other]);
    audio.update({ elapsed: 12 });
    audio.load.mockClear();
    const renamed = { ...song("a"), title: "A, renamed" };
    const [first, second] = [song("b"), { ...other, artist: "Someone" }];
    player.follow(library([renamed, first], [{ tracks: [renamed, first] }, { tracks: [second] }]));
    expect(titles(player)).toEqual(["A, renamed", "b"]);
    expect(player.getState().current?.title).toBe("A, renamed");
    expect(player.getState().queue.entries[1]?.track).toEqual(second);
    expect(player.getElapsed()).toBe(12);
    expect(audio.load).not.toHaveBeenCalled();
    const { queue } = player.getState();
    player.follow(library([{ ...renamed, loved: true }, first], [{ tracks: [second] }]));
    expect(player.getState().queue).toBe(queue);
  });
});

describe("going on by itself", () => {
  const broken = { playing: false, wantsPlay: false, error: "No", broken: true } as const;
  const loaded = () => audio.load.mock.calls.at(-1)?.[0];

  it("asks for a long recording in parts even when cued in advance or resuming", () => {
    const player = open();
    const concert = { ...song("concert"), durationSeconds: 3600 };
    player.playTracks([song("intro"), concert]);
    audio.update({ elapsed: 3 });
    expect(audio.prepare).toHaveBeenLastCalledWith(concert.contentUrl, true);
    player.next();
    expect(audio.load).toHaveBeenLastCalledWith(concert.contentUrl, { long: true, at: 0 });
    audio.update({ elapsed: 610, playing: false, wantsPlay: false, error: "Disconnected" });
    player.toggle();
    expect(audio.load).toHaveBeenLastCalledWith(concert.contentUrl, { long: true, at: 610 });
  });

  it("withdraws a song at once when the queue or sleep timer changes near the end", () => {
    const player = open();
    player.playTracks(list);
    audio.update({ elapsed: 99.5 });
    expect(audio.prepare).toHaveBeenLastCalledWith(list[1]?.contentUrl);
    player.setSleep({ kind: "song" });
    expect(audio.prepare).toHaveBeenLastCalledWith(undefined);
    player.setSleep({ kind: "off" });
    expect(audio.prepare).toHaveBeenLastCalledWith(list[1]?.contentUrl);
    player.enqueue(song("instead"), true);
    expect(audio.prepare).toHaveBeenLastCalledWith(song("instead").contentUrl);
    player.keepCurrent();
    expect(audio.prepare).toHaveBeenLastCalledWith(undefined);
  });

  it("fetches the next song while this one plays, and only the one that will follow", () => {
    const player = open();
    player.playTracks(list);
    audio.update({ elapsed: 1 });
    expect(audio.prepare).not.toHaveBeenCalled();
    audio.update({ elapsed: 3 });
    expect(audio.prepare).toHaveBeenLastCalledWith(list[1]?.contentUrl);
    player.dispatch({ type: "remove", id: player.getState().queue.entries[1]?.id as string });
    audio.update({ elapsed: 4 });
    expect(audio.prepare).toHaveBeenLastCalledWith(list[2]?.contentUrl);
    player.setSleep({ kind: "song" });
    audio.update({ elapsed: 5 });
    expect(audio.prepare).toHaveBeenLastCalledWith(undefined);
    player.setSleep({ kind: "off" });
    player.dispatch({ type: "repeat", mode: "one" });
    audio.update({ elapsed: 6 });
    expect(audio.prepare).toHaveBeenLastCalledWith(undefined);
  });

  it("passes over a song that can't be played instead of falling silent", () => {
    const player = open();
    player.playTracks(list);
    audio.update({});
    audio.ended();
    audio.update(broken);
    expect(loaded()).toBe(list[2]?.contentUrl);
    expect(toast.error).toHaveBeenCalledWith("“b” can’t be played, so it was skipped.");
    for (const status of [{}, broken, {}, broken]) audio.update(status);
    // Nothing is left after the last one, so it stays and says what is wrong.
    expect(player.getState().current?.title).toBe("d");
    expect(player.getState().audio.error).toBe("No");
  });

  it("stays on a song that someone asked for, and ends a queue in which none can be played", () => {
    const player = open();
    player.playTracks(list, { from: 1 });
    audio.update(broken);
    expect(player.getState().current?.title).toBe("b");
    player.dispatch({ type: "repeat", mode: "all" });
    player.next();
    for (let i = 0; i < 10; i++) audio.update({ ...broken, error: `No ${i}` });
    expect(toast.error).toHaveBeenCalledTimes(3);
  });
});

it("tries a song again from where it was to begin", () => {
  const player = open();
  player.restore({ tracks: [list[0]?.id ?? ""], index: 0, elapsed: 42, repeat: "off" }, list);
  player.toggle();
  audio.update({ elapsed: 42, playing: false, wantsPlay: false, error: "Couldn't load" });
  audio.load.mockClear();
  player.toggle();
  expect(audio.load).toHaveBeenCalledExactlyOnceWith(list[0]?.contentUrl, { at: 42 });
});

describe("the remembered queue", () => {
  function connected(songs: MusicTrack[] = list) {
    const { webId: owner } = session;
    const source = { ...session, subscribe: () => () => {} };
    const tracks = ["b", "c", "b", "d"].map((name) => song(name).id);
    const saved = { tracks, repeat: "all", index: 2, elapsed: 47, order: [1, 3, 0, 2] } as const;
    let latest: QueueVersion = {
      change: { version: 1, owner, id: "previous", queue: saved },
      etag: '"previous"',
    };
    const write = vi.fn<PodQueue["write"]>(async (change) => {
      latest = { change, etag: `"${change.id}"` };
      return latest;
    });
    const resume = syncQueue(() => source, { read: async () => latest, write });
    const player = createPlayer({ session: () => source, resume, onListen: () => {} });
    players.push(player);
    player.follow({ tracks: songs, albums: [] });
    return {
      player,
      resume,
      write,
      elsewhere() {
        latest = { change: { version: 1, owner, id: "another", queue: saved }, etag: '"another"' };
        resume.refresh();
      },
    };
  }

  it("restores repeated songs and their previous order, waits for Play, and resumes at the chosen occurrence", async () => {
    const { player, resume, write } = connected([song("b"), song("d")]);
    await vi.waitFor(() => expect(resume.getSnapshot().status).toBe("saved"));
    expect(titles(player)).toEqual(["b", "b", "d"]);
    const { queue } = player.getState();
    expect(queue.currentId).toBe(queue.entries[1]?.id);
    expect(queue.repeat).toBe("all");
    expect(queue.unshuffledOrder).toEqual([
      queue.entries[2]?.id,
      queue.entries[0]?.id,
      queue.entries[1]?.id,
    ]);
    expect(player.getElapsed()).toBe(47);
    expect(audio.prime).not.toHaveBeenCalled();
    expect(audio.load).not.toHaveBeenCalled();
    window.dispatchEvent(new window.Event("pagehide"));
    expect(write).not.toHaveBeenCalled();
    player.toggle();
    expect(audio.load).toHaveBeenCalledExactlyOnceWith(song("b").contentUrl, { at: 47 });
  });

  it("only resolves song IDs in the open library and retries a missing current song without skipping to another", async () => {
    const { player, resume, write } = connected([song("b", false), song("d")]);
    await vi.waitFor(() => expect(resume.getSnapshot().status).toBe("missing"));
    expect(player.getState().current).toBeUndefined();
    expect(write).not.toHaveBeenCalled();
    player.follow({ tracks: [{ ...song("b"), durationSeconds: 40 }], albums: [] });
    await vi.waitFor(() => expect(resume.getSnapshot().status).toBe("saved"));
    expect(player.getState().current?.title).toBe("b");
    expect(player.getElapsed()).toBe(0);
    expect(audio.load).not.toHaveBeenCalled();
  });

  it("asks before stopping a song, never bounces the stop back to the pod, and forgets only this device at sign-out", async () => {
    const { player, resume, write, elsewhere } = connected();
    await vi.waitFor(() => expect(resume.getSnapshot().status).toBe("saved"));
    player.playTracks([song("d")]);
    audio.update({ elapsed: 11 });
    await vi.waitFor(() => expect(resume.getSnapshot().status).toBe("saved"));
    write.mockClear();
    elsewhere();
    await vi.waitFor(() => expect(resume.getSnapshot().status).toBe("changed"));
    expect(player.getState()).toMatchObject({ active: true, current: { title: "d" } });
    audio.stop.mockImplementationOnce(() =>
      audio.update({ elapsed: 0, playing: false, wantsPlay: false }),
    );
    resume.takeSaved(resume.getSnapshot());
    expect(player.getState()).toMatchObject({
      started: false,
      active: false,
      current: { title: "b" },
    });
    expect(player.getElapsed()).toBe(47);
    expect(write).not.toHaveBeenCalled();
    player.signOut();
    expect(player.getState().current).toBeUndefined();
    expect(queueMemory(account).load()).toBeUndefined();
    expect(write).not.toHaveBeenCalled();
  });

  it("never stores another person's song addresses, including in a mixed shuffled queue", () => {
    const player = open();
    const friend = { ...song("private"), shared: "https://friend.test/list/" };
    player.playTracks([friend]);
    expect(queueMemory(account).load()).toBeUndefined();
    player.playTracks([song("a"), friend, song("c")]);
    player.dispatch({ type: "shuffle", enabled: true, seed: 7 });
    const saved = queueMemory(account).load();
    expect(saved?.tracks.toSorted()).toEqual([song("a").id, song("c").id]);
    expect(saved?.order?.toSorted()).toEqual([0, 1]);
    expect(localStorage.getItem(queueKey(account))).not.toContain("private");
  });

  it("survives a page that closes before the library has loaded", () => {
    const saved = { tracks: ["x"], index: 0, elapsed: 9, repeat: "off" } as const;
    queueMemory(account).save(saved);
    open();
    window.dispatchEvent(new window.Event("pagehide"));
    expect(queueMemory(account).load()).toEqual(saved);
  });
  it("is not written down again after a sign-out in another tab", () => {
    const player = open();
    player.playTracks(list);
    const elsewhere = (key: string | null) => {
      const event = new window.Event("storage");
      Object.defineProperty(event, "key", { value: key });
      window.dispatchEvent(event);
    };
    // What the other tab writes, as this one hears of it.
    const keys: string[] = [];
    const set = vi.spyOn(Object.getPrototypeOf(localStorage), "setItem");
    announceSignOut(account);
    announceSignOut(other);
    for (const [key] of set.mock.calls) keys.push(String(key));
    set.mockRestore();
    expect(keys).toHaveLength(2);
    elsewhere(queueKey(account));
    elsewhere(keys[1] ?? "");
    expect(player.getState().current).toBeDefined();
    elsewhere(keys[0] ?? "");
    expect(player.getState().current).toBeUndefined();
    audio.update({ elapsed: 50 });
    window.dispatchEvent(new window.Event("pagehide"));
    player.dispose();
    expect(localStorage.length).toBe(0);
  });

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
  it("asks for the player again on Retry, or when something is asked of it", () => {
    const store = createPlaybackStore();
    const heard = vi.fn();
    store.want();
    store.subscribe(heard);
    store.fail();
    expect(store.failed).toBe(true);
    store.retry();
    expect(store.failed).toBe(false);
    store.fail();
    const work = vi.fn();
    store.run(work);
    expect(store.failed).toBe(false);
    expect(heard).toHaveBeenCalledTimes(4);
    store.attach(fake(false));
    expect(work).toHaveBeenCalledOnce();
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
