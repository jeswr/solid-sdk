// AUTHORED-BY Claude Opus 5.6
// biome-ignore-all assist/source/organizeImports: Establish the DOM before Radix imports.
// Changes to music that fail once the person has left Music.
import { act, h, mount } from "./drive-ui-dom";
import { afterEach, expect, it, vi } from "vitest";
import { createDocument, musicRoot, provision } from "../src/apps/music/lib/data/library";
import { Album, Artist, Store, Track } from "../src/apps/music/lib/model";
import { MusicProvider, useMusic } from "../src/apps/music/state/music-context";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import type { PodSession } from "../src/lib/session/pod-session";
import { ownUnsaved } from "../src/shell/lib/unsaved";
import { clearMessages, messages, shown, tryAgain } from "./unsaved-toasts";

afterEach(clearMessages);
const root = "https://closed.test/";
const base = musicRoot(root);
const track = (name: string) => `${base}tracks/${name}.ttl#it`;
type Music = ReturnType<typeof useMusic>;

async function setup() {
  const pod = createDemoPod({ root });
  await provision(pod.fetch, root, { webId: `${root}profile#me`, mode: "demo" });
  for (const name of ["One", "Two"]) {
    const url = `${base}tracks/${name}.ttl`;
    const dataset = new Store();
    const artist = `${url}#artist`;
    const album = `${url}#album`;
    new Artist(artist, dataset).stampType().title = `Artist ${name}`;
    const record = new Album(album, dataset).stampType();
    record.title = `Album ${name}`;
    record.setArtist(artist);
    const song = new Track(`${url}#it`, dataset).stampType();
    song.title = name;
    song.setArtist(artist);
    song.setAlbum(album);
    await createDocument(pod.fetch, root, url, dataset);
  }
  const at = { mode: "online" as "online" | "offline" | "answer lost" };
  const session: PodSession = {
    mode: "demo",
    reset: async () => {},
    webId: `${root}profile#me`,
    displayName: "Listener",
    storageUrl: root,
    fetch: async (input, init) => {
      const writes = !["GET", "HEAD", undefined].includes(init?.method);
      if (at.mode === "offline" && writes) throw new TypeError("offline");
      const response = await pod.fetch(input, init);
      if (at.mode === "answer lost" && writes) throw new TypeError("lost");
      return response;
    },
    subscribe: () => () => {},
  };
  let music!: Music;
  function Probe() {
    music = useMusic();
    return null;
  }
  const open = async () => {
    const view = await mount(h(MusicProvider, { session, children: h(Probe) }));
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(music.status).toBe("ready");
      expect(music.saving).toBe(false);
    });
    return view;
  };
  /** Make changes, leave at once, and wait for what is said. */
  const leave = async (change: (music: Music) => void, said: string[], mode = "offline") => {
    const view = await open();
    at.mode = mode as typeof at.mode;
    await act(async () => {
      change(music);
      await view.unmount();
    });
    await vi.waitFor(() => expect(messages().sort()).toEqual([...said].sort()));
    at.mode = "online";
  };
  const now = async () => {
    const view = await open();
    const { snapshot } = music;
    if (!snapshot) throw new Error("Music did not open");
    await view.unmount();
    return snapshot;
  };
  return { leave, now, session, open, at, music: () => music };
}
const settled = (...said: string[]) =>
  vi.waitFor(() => expect(messages().sort()).toEqual([...said].sort()));

it("names what wasn't saved after leaving, and saves it on another try, in order", async () => {
  const { leave, now, session } = await setup();
  const signOut = ownUnsaved(() => session);
  await leave(
    (music) => {
      music.like(track("One"), true);
      music.like(track("One"), false);
      music.like(track("One"), true);
      music.artwork(true);
      void music.create("Road trip", "Songs");
    },
    [
      "We couldn't save your song One.",
      "We couldn't save your artwork preference.",
      "We couldn't save your playlist Road trip.",
    ],
  );
  tryAgain("song One");
  tryAgain("artwork");
  tryAgain("Road trip");
  await settled(
    "Saved your song One",
    "Saved your artwork preference",
    "Saved your playlist Road trip",
  );
  const saved = await now();
  expect(saved.library.tracks.find(({ id }) => id === track("One"))?.loved).toBe(true);
  expect(saved.preferences.value.artwork).toBe("hot-link");
  expect(saved.playlists.map(({ name }) => name)).toContain("Road trip");
  clearMessages();
  const again = ownUnsaved(() => session);
  await leave((music) => music.artwork(false), ["We couldn't save your artwork preference."]);
  signOut();
  again();
  expect(messages()).toEqual([]);
});

it("does nothing twice when only the answer was lost", async () => {
  const { leave, now } = await setup();
  await leave(
    (music) => void music.create("Road trip", ""),
    ["We couldn't save your playlist Road trip."],
    "answer lost",
  );
  tryAgain("Road trip");
  await settled("Saved your playlist Road trip");
  clearMessages();
  const [playlist] = (await now()).playlists.filter(({ name }) => name === "Road trip");
  if (!playlist) throw new Error("The playlist was not made");
  await leave(
    (music) => void music.edit(playlist, { kind: "add", tracks: [track("One")] }),
    ["We couldn't save your playlist Road trip."],
    "answer lost",
  );
  tryAgain("Road trip");
  await settled("Saved your playlist Road trip");
  const { playlists } = await now();
  expect(playlists.filter(({ name }) => name === "Road trip").map(({ tracks }) => tracks)).toEqual([
    [track("One")],
  ]);
});

it("never replaces a playlist, album, artist or song that has changed since", async () => {
  const { leave, now, open, music } = await setup();
  const view = await open();
  await act(async () => {
    await music().create("Road trip", "");
  });
  const playlist = music().snapshot?.playlists.find(({ name }) => name === "Road trip");
  const album = music().snapshot?.library.albums.find(({ title }) => title === "Album One");
  const artist = music().snapshot?.library.artists.find(({ name }) => name === "Artist One");
  if (!playlist || !album || !artist) throw new Error("Missing music");
  await view.unmount();
  const details = { artist: "Artist Two", album: "Album Two", genre: "" };
  const said = [
    "We couldn't save your playlist Road trip.",
    "We couldn't delete your playlist Road trip.",
    "We couldn't save your album Album One.",
    "We couldn't save your artist Artist One.",
    "We couldn't save your song Two.",
    "We couldn't delete your song Two.",
    "We couldn't delete your 2 songs.",
  ];
  clearMessages();
  await leave((music) => {
    void music.edit(playlist, { kind: "rename", name: "Mine" });
    void music.remove(playlist);
    void music.editAlbum(album.id, { title: "Mine", artist: album.artist, year: 2001 });
    void music.renameArtist(artist.id, "Mine");
    void music.editTrack(track("Two"), { ...details, title: "Mine" });
    void music.removeTracks([track("Two")]);
    void music.removeTracks([track("One"), track("Two")]);
  }, said);
  const other = await open();
  await act(async () => {
    await music().edit(playlist, { kind: "rename", name: "Theirs" });
    await music().editAlbum(album.id, { title: "Theirs", artist: album.artist, year: undefined });
    await music().renameArtist(artist.id, "Theirs");
    await music().editTrack(track("Two"), { ...details, title: "Theirs" });
  });
  await other.unmount();
  for (const text of said) {
    tryAgain(text);
    await vi.waitFor(() =>
      expect(shown(text.replace(/\.$/, " because it was changed somewhere else."))).toBeDefined(),
    );
  }
  const after = await now();
  expect(after.playlists.map(({ name }) => name)).toContain("Theirs");
  expect(after.library.tracks).toHaveLength(2);
  expect(JSON.stringify([after.library.albums, after.library.artists])).not.toContain("Mine");
});

it("tells of moves in a playlist that an earlier failure cancelled", async () => {
  const { leave, now, open, music } = await setup();
  const view = await open();
  let id: string | undefined;
  await act(async () => {
    id = await music().create("Road trip", "");
  });
  const find = () => {
    const found = music().snapshot?.playlists.find((entry) => entry.id === id);
    if (!found) throw new Error("Missing playlist");
    return found;
  };
  await act(async () => {
    await music().edit(find(), { kind: "add", tracks: [track("One"), track("Two")] });
  });
  await view.unmount();
  clearMessages();
  await leave(() => {
    const first = find();
    void music().edit(first, { kind: "move", from: 0, to: 1 });
    void music().edit(
      { ...first, tracks: [...first.tracks].reverse() },
      { kind: "remove", position: 0 },
    );
  }, ["We couldn't save your playlist Road trip."]);
  tryAgain("Road trip");
  await settled("Saved your playlist Road trip");
  const { playlists } = await now();
  expect(playlists.find((entry) => entry.id === id)?.tracks).toEqual([track("One")]);
});

it("saves both a like and new details of one song on another try", async () => {
  const { leave, now } = await setup();
  await leave(
    (music) => {
      music.like(track("One"), true);
      void music.editTrack(track("One"), {
        title: "Uno",
        artist: "Artist One",
        album: "Album One",
        genre: "",
      });
    },
    ["We couldn't save your song One."],
  );
  tryAgain("song One");
  await settled("Saved your song One");
  const song = (await now()).library.tracks.find(({ id }) => id === track("One"));
  expect(song).toMatchObject({ title: "Uno", loved: true });
});
