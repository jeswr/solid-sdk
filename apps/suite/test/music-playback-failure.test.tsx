// AUTHORED-BY Codex GPT-6
// biome-ignore-all assist/source/organizeImports: Establish the DOM before the player and Radix.
import { act, click, deferred, h, mount } from "./drive-ui-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { getByRole } from "@testing-library/dom";
import { MusicPlayer } from "../src/apps/music/components/player";
import { createPlayer, type Player } from "../src/apps/music/playback/player";
import { createPlaybackStore, PlaybackContext } from "../src/apps/music/playback/store";
import { sampleWav } from "./music-wav";

vi.mock("../src/apps/music/state/music-context", () => ({ useMusic: () => ({}) }));
vi.mock("../src/apps/music/components/artwork", () => ({ Artwork: () => null }));
vi.stubGlobal("HTMLFormElement", window.HTMLFormElement);

const root = "https://music.test/";
const song = {
  id: `${root}music/tracks/a.ttl#it`,
  title: "River",
  artist: "Ava",
  artistId: `${root}music/artists/a.ttl#it`,
  albumId: `${root}music/albums/river.ttl#it`,
  albumTitle: "Night",
  contentUrl: `${root}music/files/123.wav`,
  durationSeconds: 4,
  loved: false,
} as Parameters<Player["playTracks"]>[0][number];

let player: Player;
let webId: string;
const sound = () => new Response(sampleWav(), { headers: { "content-type": "audio/wav" } });
const fetch = vi.fn<typeof globalThis.fetch>(async () => sound());
beforeEach(() => {
  webId = `${root}profile#me`;
  fetch.mockReset();
  vi.spyOn(window.HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
  vi.spyOn(window.HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
  vi.spyOn(window.HTMLMediaElement.prototype, "load").mockImplementation(() => {});
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:music");
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  player = createPlayer({
    session: () => ({
      mode: "demo",
      displayName: "Listener",
      storageUrl: root,
      webId,
      subscribe: () => () => {},
      reset: async () => {},
      fetch,
    }),
    onListen: () => {},
  });
});
afterEach(() => {
  player.dispose();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function start() {
  const store = createPlaybackStore();
  store.attach(player);
  const view = await mount(h(PlaybackContext, { value: store }, h(MusicPlayer)));
  await act(() => player.playTracks([song]));
  return view;
}

async function unsupported() {
  const view = await start();
  const audio = document.querySelector("audio") as HTMLAudioElement;
  await vi.waitFor(() => expect(audio.src).toBe("blob:music"));
  Object.defineProperty(audio, "error", { value: { code: 4 } });
  await act(() => audio.dispatchEvent(new Event("error")));
  return view;
}

it("offers the original song after a decoder error", async () => {
  const view = await unsupported();
  expect(player.getState().audio).toMatchObject({
    playing: false,
    loading: false,
    error: expect.stringContaining("audio format"),
  });
  expect(getByRole(view.host, "alert").textContent).toContain("This browser can't play this song.");
  const save = vi.spyOn(window.HTMLAnchorElement.prototype, "click").mockReturnValue();
  await click(getByRole(view.host, "button", { name: "Download song" }));
  await vi.waitFor(() => expect(save).toHaveBeenCalledOnce());
  expect(save.mock.contexts[0]).toMatchObject({ download: "River.wav", href: "blob:music" });
  expect(view.host.textContent).toContain("Open in another app");
});

it.each([
  "NotAllowedError",
  "NotSupportedError",
])("lets the person retry after play rejects with %s", async (name) => {
  vi.mocked(window.HTMLMediaElement.prototype.play).mockRejectedValue(
    new DOMException("Playback didn't start", name),
  );
  const view = await start();
  await vi.waitFor(() => expect(player.getState().audio.error).not.toBe(""));
  expect(player.getState().audio.error).toContain("couldn't start");
  expect(getByRole(view.host, "alert").textContent).toBe(
    "This browser can't play this song. If playback was blocked, try again.",
  );
  expect(getByRole(view.host, "button", { name: "Retry playback" })).toBeTruthy();
  expect(view.host.textContent).toContain("Download song");
  expect(view.host.textContent).toContain("Open in another app");
});

it.each([
  403, 404, 410,
])("keeps a failed read (%s) distinct from a playback error", async (status) => {
  fetch.mockImplementation(async () => new Response(null, { status }));
  const view = await start();
  await vi.waitFor(() => expect(player.getState().audio.error).not.toBe(""));
  const message = getByRole(view.host, "alert");
  expect(message.textContent).not.toContain("This browser can't play");
  expect(message.textContent).toContain("Retry playback");
  expect(view.host.textContent).not.toContain("Download song");
  expect(view.host.textContent).not.toContain("Open in another app");
});

it.each([
  "another track",
  "another account",
])("discards a late save on switching to %s", async (change) => {
  const view = await unsupported();
  const save = vi.spyOn(window.HTMLAnchorElement.prototype, "click").mockReturnValue();
  const pending = deferred<Response>();
  fetch.mockClear().mockReturnValueOnce(pending.promise);
  await click(getByRole(view.host, "button", { name: "Download song" }));
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce());
  const [url, init] = fetch.mock.calls[0] ?? [];
  expect(String(url)).toBe(song.contentUrl);
  if (change === "another account") webId = `${root}profile#someone-else`;
  else {
    await act(() =>
      player.playTracks([
        {
          ...song,
          title: "Lake",
          id: `${root}music/tracks/b.ttl#it`,
          contentUrl: `${root}music/files/456.wav`,
        },
      ]),
    );
    expect(view.host.textContent).not.toContain("Download song");
  }
  await act(() => pending.resolve(sound()));
  await vi.waitFor(() => expect(init?.signal?.aborted).toBe(true));
  expect(save).not.toHaveBeenCalled();
});

it("stops waiting for a silent decoder after the whole song has arrived", async () => {
  const pending = deferred<void>();
  vi.mocked(window.HTMLMediaElement.prototype.play).mockReturnValue(pending.promise);
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const view = await start();
  expect(player.getState().audio).toMatchObject({
    loading: false,
    playing: false,
    wantsPlay: true,
    error: "",
  });
  await act(() => vi.advanceTimersByTimeAsync(30_000));
  expect(player.getState().audio).toMatchObject({
    loading: false,
    playing: false,
    error: expect.stringContaining("play"),
  });
  expect(getByRole(view.host, "alert").textContent).toContain("This browser can't play this song.");
  expect(view.host.textContent).toContain("Download song");
  await act(() => pending.resolve());
  expect(getByRole(view.host, "alert").textContent).toContain("This browser can't play this song.");
  vi.mocked(window.HTMLMediaElement.prototype.play).mockImplementation(async function (
    this: HTMLMediaElement,
  ) {
    Object.defineProperty(this, "paused", { value: false, configurable: true });
    this.dispatchEvent(new Event("play"));
  });
  await click(getByRole(view.host, "button", { name: "Retry playback" }));
  await act(() => vi.advanceTimersByTimeAsync(30_000));
  expect(player.getState().audio).toMatchObject({ error: "", playing: true });
  expect(view.host.textContent).not.toContain("Download song");
});

it("does not count slow storage or time spent paused as a silent player", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const pending = deferred<Response>();
  fetch.mockReturnValueOnce(pending.promise);
  const view = await start();
  await act(() => vi.advanceTimersByTimeAsync(16_000));
  expect(view.host.textContent).toContain("Loading song");
  expect(view.host.textContent).not.toContain("Download song");
  await act(() => player.toggle());
  await act(() => pending.resolve(sound()));
  await act(() => vi.advanceTimersByTimeAsync(30_000));
  expect(player.getState().audio).toMatchObject({ error: "", playing: false, wantsPlay: false });
  expect(view.host.textContent).not.toContain("Download song");
});

it("identifies an unsupported file even if only play() rejects", async () => {
  vi.mocked(window.HTMLMediaElement.prototype.play).mockRejectedValue(
    new DOMException("Unsupported audio", "NotSupportedError"),
  );
  const view = await start();
  await vi.waitFor(() => expect(player.getState().audio.error).not.toBe(""));
  expect(getByRole(view.host, "alert").textContent).toContain("This browser can't play this song.");
});
