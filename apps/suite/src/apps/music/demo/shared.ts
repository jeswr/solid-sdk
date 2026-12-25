// AUTHORED-BY Claude Opus 5.6
/** The playlist that one of the demo's friends shares, kept in the friends' own pod. */

import { serializeMusic } from "../lib/model";
import { LIST_FILE, sharedFolder } from "../lib/shared/address";
import { type SharedList, writeList } from "../lib/shared/list";
import { type DemoSong, songMarker } from "./songs/spec";

export const FRIENDS_LIST = { id: "songs-for-the-road", name: "Songs for the road" } as const;

const SONGS: readonly (DemoSong & { title: string; artist: string; album: string })[] = [
  {
    title: "Harbour Lights",
    artist: "Juniper Coast",
    album: "Out of Season",
    style: "saltwater",
    seed: 4101,
    seconds: 128,
  },
  {
    title: "Two Lane Morning",
    artist: "Marlow & Finch",
    album: "Out of Season",
    style: "sunroom",
    seed: 4102,
    seconds: 141,
  },
  {
    title: "Rest Stop",
    artist: "Echo Orchard",
    album: "Postcards",
    style: "golden",
    seed: 4103,
    seconds: 117,
  },
  {
    title: "Last Bend Before Home",
    artist: "Mira & the Tides",
    album: "Postcards",
    style: "evening",
    seed: 4104,
    seconds: 152,
  },
];
export interface FriendsFile {
  /** Below the friends' storage. */
  readonly path: string;
  readonly body: string | Uint8Array;
  readonly type: string;
}
export async function friendsList(storage: string): Promise<FriendsFile[]> {
  const folder = sharedFolder(storage, FRIENDS_LIST.id);
  const titles = [...new Set(SONGS.map(({ album }) => album))];
  const list: SharedList = {
    kind: "playlist",
    name: FRIENDS_LIST.name,
    description: "For the drive to the coast. Add your own!",
    order: SONGS.map((_song, index) => `song-${index + 1}`),
    songs: SONGS.map(({ title, artist, album, seconds }, index) => ({
      key: `song-${index + 1}`,
      title,
      artists: [artist],
      album: `album-${titles.indexOf(album) + 1}`,
      seconds,
      audio: `song-${index + 1}.wav`,
    })),
    albums: titles.map((title, index) => ({
      key: `album-${index + 1}`,
      title,
      artists: [...new Set(SONGS.filter(({ album }) => album === title).map((s) => s.artist))],
    })),
  };
  const path = folder.slice(storage.length);
  return [
    {
      path: `${path}${LIST_FILE}`,
      body: await serializeMusic(writeList(folder, list)),
      type: "text/turtle",
    },
    ...SONGS.map(({ style, seed, seconds }, index) => ({
      path: `${path}song-${index + 1}.wav`,
      body: songMarker({ style, seed, seconds }),
      type: "audio/wav",
    })),
  ];
}
