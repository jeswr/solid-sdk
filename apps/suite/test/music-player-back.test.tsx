// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
// biome-ignore-all assist/source/organizeImports: Establish the DOM before React and Radix imports.
import { act, click, h, mount } from "./drive-ui-dom";
import { BackLayerProvider } from "@jeswr/suite-ui";
import { expect, it, vi } from "vitest";
import { MusicPlayer } from "../src/apps/music/components/player";
import { MusicProvider, useMusic } from "../src/apps/music/state/music-context";
import { PlayerProvider, usePlayer } from "../src/apps/music/state/player-context";
import { createDocument, musicRoot, provision } from "../src/apps/music/lib/data/library";
import { Store, Track } from "../src/apps/music/lib/model";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { openSharedLayer } from "../src/shell/lib/back-layer";
import type { PodSession } from "../src/lib/session/pod-session";

vi.mock("../src/apps/music/lib/browser/audio", () => ({
  createAudioEngine: () => ({
    prime() {},
    seek() {},
    load() {},
    restart() {},
    play() {},
    pause() {},
    stop() {},
    volume() {},
    dispose() {},
  }),
  mediaSession: () => () => {},
  mediaPlaybackState: () => {},
  mediaPosition: () => {},
}));
vi.stubGlobal("HTMLFormElement", window.HTMLFormElement);
let player: ReturnType<typeof usePlayer>;
let music: ReturnType<typeof useMusic>;
function Probe() {
  player = usePlayer();
  music = useMusic();
  return h(MusicPlayer);
}

async function playing(root: string, hideVersion = () => false) {
  const pod = createDemoPod({ root });
  await provision(pod.fetch, root, { webId: `${root}profile#me`, mode: "demo" });
  const data = new Store();
  const track = new Track(`${musicRoot(root)}tracks/a.ttl#it`, data).stampType();
  track.title = "First";
  track.contentUrl = `${musicRoot(root)}files/0.wav`;
  await createDocument(pod.fetch, root, `${musicRoot(root)}tracks/a.ttl`, data);
  const session: PodSession = {
    mode: "demo",
    webId: `${root}profile#me`,
    storageUrl: root,
    displayName: "Listener",
    fetch: async (url, init) => {
      const response = await pod.fetch(url, init);
      if (String(url).endsWith("/playback/queue.json") && hideVersion())
        response.headers.delete("etag");
      return response;
    },
    subscribe: pod.subscribe,
    reset: async () => {},
  };
  await mount(
    h(
      BackLayerProvider,
      { value: openSharedLayer },
      h(MusicProvider, { session, children: h(PlayerProvider, { session, children: h(Probe) }) }),
    ),
  );
  await vi.waitFor(() => expect(music.status).toBe("ready"));
  await act(async () => player.playTracks(music.snapshot?.library.tracks ?? []));
  return { pod, root };
}

it("does not say a queue was untouched after a successful save the server could not version", async () => {
  let unversioned = true;
  const { pod, root } = await playing("https://queue.test/", () => unversioned);
  const status = () => document.querySelector(".mus-queue-status");
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(status()?.textContent).toContain("can’t confirm the saved queue or its version");
  });
  expect((await pod.fetch(`${musicRoot(root)}playback/queue.json`)).ok).toBe(true);
  unversioned = false;
  await click(status()?.querySelector("button") as Element);
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(status()).toBeNull();
  });
});

it("Back closes the full-screen player and leaves the page alone", async () => {
  await playing("https://player.test/");
  const address = window.location.href;
  const entries = window.history.length;
  const trigger = document.querySelector('.mus-player [aria-haspopup="dialog"]');
  await click(trigger as Element);
  await act(() => new Promise((resolve) => setTimeout(resolve, 30)));
  expect(document.querySelector(".mus-now")).not.toBeNull();
  expect(window.history.length).toBe(entries + 1);
  window.history.back();
  await act(() => new Promise((resolve) => setTimeout(resolve, 30)));
  await vi.waitFor(() => expect(document.querySelector(".mus-now")).toBeNull());
  expect(window.location.href).toBe(address);
});
