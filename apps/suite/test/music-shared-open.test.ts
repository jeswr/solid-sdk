// AUTHORED-BY Claude Opus 5.6
import { afterEach, describe, expect, it, vi } from "vitest";
import { importProblem } from "../src/apps/music/lib/data/import";
import { audience, audienceOf, canTell, tellPeople } from "../src/apps/music/lib/shared/access";
import { sharedHref } from "../src/apps/music/lib/shared/address";
import { filesToAdd } from "../src/apps/music/lib/shared/adopt";
import type { SharedList } from "../src/apps/music/lib/shared/list";
import {
  inDemo,
  limited,
  openSharedList,
  opensAtOnce,
  readWithAccount,
  sourceOf,
} from "../src/apps/music/lib/shared/open";
import { FRIENDS_ROOT } from "../src/lib/demo-pod/constants";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { seedFriendsPod } from "../src/lib/demo-pod/seed-friends";
import { encodeRef } from "../src/lib/refs";
import type { SharingState } from "../src/shell/share/types";
import { folderOf, library, run, share, storage as theirs } from "./music-sharing-fixtures";

const webId = "https://me.test/profile#me";
const storageUrl = "https://me.test/";
const refused: typeof fetch = async () => {
  throw new Error("Asked with the wrong sign-in");
};
const session = (fetch: typeof globalThis.fetch = refused) => ({
  webId,
  storageUrl,
  mode: "solid" as const,
  fetch,
});
const folder = `${theirs}music/shared/0123456789abcdef/`;
afterEach(() => {
  readWithAccount({ webId }, folder, false);
  vi.unstubAllGlobals();
});
const reasonOf = (reading: Promise<unknown>) =>
  reading.then(
    () => "opened",
    (error: { reason?: string }) => error.reason,
  );

describe("how files of a shared list are read", () => {
  it("keeps the sign-in for the person's own pod", () => {
    const own = session();
    expect(sourceOf(own, `${storageUrl}music/files/a.mp3`)).toEqual({ fetch: refused, storageUrl });
    // Not the address of a shared list: the caller's own scope refuses it.
    expect(sourceOf(own, "https://elsewhere.test/a.mp3").storageUrl).toBe(storageUrl);
  });
  it("sends no sign-in to a shared list until the person agrees, and none after that ends", async () => {
    const asked = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) => new Response("a"),
    );
    vi.stubGlobal("fetch", asked);
    const mine = vi.fn(async () => new Response("b"));
    const before = sourceOf(session(mine), `${folder}a.mp3`);
    expect(before.storageUrl).toBe(folder);
    expect(await (await before.fetch(`${folder}a.mp3`)).text()).toBe("a");
    expect(asked.mock.calls[0]?.[1]).toMatchObject({ credentials: "omit", redirect: "error" });
    expect(mine).not.toHaveBeenCalled();
    readWithAccount({ webId }, folder, true);
    const after = sourceOf(session(mine), `${folder}a.mp3`);
    expect(await (await after.fetch(`${folder}a.mp3`)).text()).toBe("b");
    // The same function each time, so that pictures are not asked for again.
    expect(sourceOf(session(mine), `${folder}a.mp3`).fetch).toBe(after.fetch);
    // Another account, and another list of the same person, are asked about separately.
    expect(
      sourceOf({ ...session(mine), webId: "https://other.test/#me" }, `${folder}a`).fetch,
    ).toBe(before.fetch);
    expect(sourceOf(session(mine), `${theirs}music/shared/fedcba9876543210/a.mp3`).fetch).toBe(
      before.fetch,
    );
  });
  it("opens at once only what is in this browser or on the person's own server", () => {
    const friend = `${FRIENDS_ROOT}music/shared/songs-for-the-road/`;
    expect(inDemo(friend, { mode: "demo" })).toBe(true);
    expect(inDemo(friend, { mode: "solid" })).toBe(false);
    expect(opensAtOnce(friend, { mode: "demo", storageUrl })).toBe(true);
    expect(opensAtOnce(folder, session())).toBe(false);
    expect(opensAtOnce("https://me.test/bob/music/shared/0123456789abcdef/", session())).toBe(true);
    expect(sourceOf({ webId, storageUrl, fetch: refused }, `${friend}a.wav`).storageUrl).toBe(
      friend,
    );
  });
  it("stops at a size that no song or picture has, and keeps where the answer came from", async () => {
    const answer = async (input: RequestInfo | URL) =>
      Object.defineProperty(new Response("0123456789"), "url", { value: String(input) });
    const small = limited(answer, { song: 20, other: 5 });
    const song = await small(`${folder}a.mp3`);
    expect(song.url).toBe(`${folder}a.mp3`);
    expect(await song.text()).toBe("0123456789");
    await expect((await small(`${folder}a.jpg`)).text()).rejects.toThrow("too large");
    const unnamed = limited(async () => new Response("0123456789"), { song: 20, other: 5 });
    await expect((await unnamed(`${folder}a.jpg`)).text()).rejects.toThrow("too large");
    const empty = new Response(null, { status: 404 });
    expect(await limited(async () => empty)(folder)).toBe(empty);
  });
});

describe("opening a shared list", () => {
  async function shared() {
    const theirsNow = await library();
    const url = await share(theirsNow, theirsNow.playlist.id);
    await run(theirsNow.http, theirsNow.playlist.id);
    return { ...theirsNow, url };
  }
  it("reads the description, and nothing outside its folder", async () => {
    const { http, url } = await shared();
    const asked: string[] = [];
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      asked.push(String(input));
      return http(input, init);
    });
    const list = await openSharedList(session(), url);
    expect(list).toMatchObject({ kind: "playlist", name: "Evening", description: "For later" });
    expect(list.order).toHaveLength(4);
    expect(asked).toEqual([`${url}list.ttl`]);
  });
  it("says why it can't be opened", async () => {
    const answer = (status: number, body = "") =>
      vi.stubGlobal(
        "fetch",
        async () => new Response(body, { status, headers: { "content-type": "text/turtle" } }),
      );
    const reason = () => reasonOf(openSharedList(session(), folder));
    for (const [status, why] of [
      [401, "private"],
      [403, "private"],
      [404, "missing"],
      [410, "missing"],
      [500, "unreachable"],
    ] as const) {
      answer(status);
      expect(await reason(), String(status)).toBe(why);
    }
    answer(200, "this is not a list");
    expect(await reason()).toBe("unreadable");
    answer(200, "<#it> a <https://schema.org/Thing> .");
    expect(await reason()).toBe("missing");
    // Bytes have no type of their own: what a server does not name is read as a list.
    const bytes = new TextEncoder().encode("<#it> a <https://schema.org/Thing> .");
    vi.stubGlobal("fetch", async () => new Response(bytes));
    expect(await reason()).toBe("missing");
    vi.stubGlobal("fetch", async () => {
      throw new TypeError("Failed to fetch");
    });
    expect(await reason()).toBe("unreachable");
    expect(await reasonOf(openSharedList(session(), `${theirs}drive/`))).toBe("missing");
  });
  it("tells a person whose account may not open it from one who hasn't used it", async () => {
    readWithAccount({ webId }, folder, true);
    const mine = session(async () => new Response(null, { status: 403 }));
    expect(await reasonOf(openSharedList(mine, folder))).toBe("denied");
  });
  it("opens the list of the demo's friend, whose songs are all there", async () => {
    const pod = createDemoPod({ root: FRIENDS_ROOT, seed: await seedFriendsPod(0) });
    const friend = `${FRIENDS_ROOT}music/shared/songs-for-the-road/`;
    const list = await openSharedList({ ...session(pod.fetch), mode: "demo" }, friend);
    expect(list.name).toBe("Songs for the road");
    expect(list.songs).toHaveLength(4);
    for (const { audio } of list.songs)
      expect((await pod.fetch(`${friend}${audio}`, { method: "HEAD" })).status).toBe(200);
  });
  it("has an address in Music", () => {
    expect(sharedHref(folder)).toBe(`/music/shared/${encodeRef(folder)}`);
  });
});

describe("adding shared songs to one's own music", () => {
  const list: SharedList = {
    kind: "playlist",
    name: "Mix",
    description: "",
    order: ["one", "two", "three", "one", "four"],
    songs: [
      {
        key: "one",
        title: "AC/DC night",
        artists: ["A", "B"],
        album: "sky",
        track: 3,
        disc: 2,
        audio: "a.mp3",
        lyrics: "a.lrc",
      },
      { key: "two", title: "Not here yet", artists: [] },
      { key: "three", title: "Plain", artists: [], audio: "c.flac" },
      { key: "four", title: "Odd", artists: ["A"], audio: "d.xyz" },
    ],
    albums: [{ key: "sky", title: "Sky", artists: ["A"], year: 2020, cover: "sky.jpg" }],
  };
  const source = (answer: (url: string) => Response) => {
    const asked: string[] = [];
    const fetch: typeof globalThis.fetch = async (input) => {
      asked.push(String(input).slice(folder.length));
      return answer(String(input));
    };
    return { asked, source: { fetch, storageUrl: folder } };
  };
  it("takes each playable song once, with what the list says about it", async () => {
    const { asked, source: from } = source((url) => new Response(url.slice(folder.length)));
    const files = filesToAdd(from, list);
    expect(files.map(({ path, type }) => [path, type])).toEqual([
      ["1/AC DC night.mp3", "audio/mpeg"],
      ["3/Plain.flac", "audio/flac"],
    ]);
    expect(files.map(({ tags }) => tags)).toEqual([
      {
        title: "AC/DC night",
        artist: "A, B",
        album: "Sky",
        albumArtist: "A",
        year: 2020,
        track: 3,
        disc: 2,
      },
      { title: "Plain", artist: null, album: null, track: null, disc: null },
    ]);
    const [first, second] = files;
    const text = async (bytes: Promise<ArrayBuffer> | undefined) =>
      new TextDecoder().decode(await bytes);
    // Its tags and its content are one download, not two.
    expect(await text(first?.read())).toBe("a.mp3");
    expect(await text(first?.read())).toBe("a.mp3");
    expect(asked).toEqual(["a.mp3"]);
    expect(await first?.lyrics?.()).toBe("a.lrc");
    const cover = await first?.cover?.();
    expect([cover?.type, new TextDecoder().decode(cover?.bytes)]).toEqual([
      "image/jpeg",
      "sky.jpg",
    ]);
    expect([second?.lyrics, second?.cover]).toEqual([undefined, undefined]);
  });
  it("takes one song alone, and asks again after a failure", async () => {
    let status = 503;
    const { source: from } = source(() => new Response("sound", { status }));
    const [only, ...others] = filesToAdd(from, list, new Set(["three"]));
    expect(others).toEqual([]);
    await expect(only?.read()).rejects.toThrow("503");
    status = 200;
    expect((await only?.read())?.byteLength).toBe(5);
  });
  it("says why a song can't be had, and gives it without words or picture that can't", async () => {
    let answer: (url: string) => Response = () => new Response(null, { status: 403 });
    const { asked, source: from } = source((url) => answer(url));
    const [song] = filesToAdd(from, list);
    const problem = () =>
      song?.read().then(
        () => "read",
        (error: unknown) => importProblem(error),
      );
    expect(await problem()).toBe("unshared");
    answer = () => new Response(null, { status: 507 });
    expect(await problem()).toBe("full");
    answer = () => {
      throw new TypeError("Failed to fetch");
    };
    expect(await problem()).toBe("offline");
    expect([await song?.lyrics?.(), await song?.cover?.()]).toEqual([undefined, undefined]);
    answer = () => new Response("[99:99.99]\u0000".repeat(3));
    await song?.lyrics?.();
    // A song that isn't added after all is not held on to.
    answer = () => new Response("sound");
    await song?.read();
    song?.release?.();
    await song?.read();
    expect(asked.filter((name) => name === "a.mp3")).toHaveLength(5);
  });
});

describe("the people of a shared list", () => {
  const me = { webId, storageUrl, mode: "solid" as const, publicFetch: refused };
  it("tells everyone its name, with the owner's words", async () => {
    const sent: unknown[] = [];
    const notifier = () => async (person: string, draft: object) => {
      sent.push([person, draft]);
      return { delivered: true } as never;
    };
    await tellPeople(
      me,
      { url: folder, name: "Mix" },
      ["https://bob.test/#me"],
      " Enjoy ",
      notifier,
    );
    await tellPeople(
      me,
      { url: folder, name: "Mix" },
      ["https://eve.test/#me"],
      undefined,
      notifier,
    );
    expect(sent).toMatchObject([
      ["https://bob.test/#me", { object: folder, actor: webId, content: "Mix: Enjoy" }],
      ["https://eve.test/#me", { content: "Mix" }],
    ]);
  });
  it("says when somebody could not be told", async () => {
    const notifier = () => async () => ({ delivered: false }) as never;
    await expect(tellPeople(me, { url: folder, name: "Mix" }, ["a"], "", notifier)).rejects.toThrow(
      "Not everyone was told",
    );
  });
  it("tells nobody from the demo", async () => {
    expect(canTell(me)).toBe(true);
    const { publicFetch: _none, ...without } = me;
    expect(canTell(without)).toBe(false);
    const notifier = vi.fn();
    await tellPeople({ ...me, mode: "demo" }, { url: folder, name: "Mix" }, ["a"], "", notifier);
    expect(notifier).not.toHaveBeenCalled();
  });
  it("counts who can open it", async () => {
    const state = (people: number, groups = 0, mode = "restricted"): SharingState =>
      ({
        people: [
          { webId: "x", role: "owner" },
          { webId, role: "viewer" },
          ...Array.from({ length: people }, (_, i) => ({ webId: `p${i}`, role: "viewer" })),
        ],
        ...(groups ? { groups: Array.from({ length: groups }, () => ({})) } : {}),
        general: { mode },
      }) as unknown as SharingState;
    expect(audience(state(0), webId)).toBeUndefined();
    expect(audience(state(1), webId)).toBe("Shared with 1 person");
    expect(audience(state(2, 1), webId)).toBe("Shared with 2 people and 1 group");
    expect(audience(state(0, 2), webId)).toBe("Shared with 2 groups");
    expect(audience(state(0, 0, "link"), webId)).toBe("Shared with anyone who has the link");
    const adapter = { load: async () => state(1) } as never;
    expect(await audienceOf(adapter, folder, webId, new AbortController().signal)).toBe(
      "Shared with 1 person",
    );
  });
  it("needs the folder of a list that is shared", async () => {
    const theirsNow = await library(1);
    expect(await share(theirsNow, theirsNow.playlist.id)).toBe(
      await folderOf(theirsNow, theirsNow.playlist.id),
    );
  });
});
