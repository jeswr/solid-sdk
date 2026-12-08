// AUTHORED-BY GPT-6.1 Sol
// AUTHORED-BY Claude Fable 5.2 (discovery fetch)
import { deriveSession } from "@jeswr/app-session";
import { describe, expect, it, vi } from "vitest";
import {
  discoverMusicBase,
  discoveryFetch,
  isUnderPodRoot,
  musicBaseFromTracksContainer,
} from "./music-base";

describe("musicBaseFromTracksContainer — parent of a registered tracks/ container", () => {
  it("strips a trailing tracks/ segment to yield the music base", () => {
    expect(musicBaseFromTracksContainer("https://alice.example/music/tracks/")).toBe(
      "https://alice.example/music/",
    );
  });

  it("tolerates a missing trailing slash on the registered container", () => {
    expect(musicBaseFromTracksContainer("https://alice.example/music/tracks")).toBe(
      "https://alice.example/music/",
    );
  });

  it("handles a non-conventional parent path", () => {
    expect(musicBaseFromTracksContainer("https://alice.example/my-media/tracks/")).toBe(
      "https://alice.example/my-media/",
    );
  });

  it("returns undefined when the container does not end in tracks/", () => {
    expect(musicBaseFromTracksContainer("https://alice.example/music/albums/")).toBeUndefined();
    expect(musicBaseFromTracksContainer("https://alice.example/music/")).toBeUndefined();
  });
});

describe("discoverMusicBase — Type Index first, conventional fallback", () => {
  const session = deriveSession({
    webId: "https://alice.example/#me",
    name: "Alice",
    storages: ["https://alice.example/storage/"],
    oidcIssuers: [],
  });

  it("resolves the music base from a Type-Index tracks registration", async () => {
    const store = {
      findTrackContainers: async () => ["https://alice.example/storage/music/tracks/"],
    };
    const result = await discoverMusicBase(store, session);
    expect(result.base).toBe("https://alice.example/storage/music/");
    expect(result.isFallback).toBe(false);
  });

  it("falls back to the conventional podRoot + music/ when no registration exists (and flags it)", async () => {
    const store = { findTrackContainers: async () => [] };
    const result = await discoverMusicBase(store, session);
    expect(result.base).toBe("https://alice.example/storage/music/");
    expect(result.isFallback).toBe(true);
  });

  it("falls back when the registered container is not a recognisable tracks/ container", async () => {
    const store = {
      findTrackContainers: async () => ["https://alice.example/storage/music/"],
    };
    const result = await discoverMusicBase(store, session);
    expect(result.base).toBe("https://alice.example/storage/music/");
    expect(result.isFallback).toBe(true);
  });

  it("falls back (does not throw) when discovery rejects — e.g. no profile link / 401 / parse error", async () => {
    const store = {
      findTrackContainers: async () => {
        throw new Error("no public type index linked from the profile");
      },
    };
    const result = await discoverMusicBase(store, session);
    expect(result.base).toBe("https://alice.example/storage/music/");
    expect(result.isFallback).toBe(true);
  });

  it("takes the FIRST usable tracks registration when several are returned", async () => {
    const store = {
      findTrackContainers: async () => [
        "https://alice.example/storage/not-tracks/",
        "https://alice.example/storage/library/tracks/",
      ],
    };
    const result = await discoverMusicBase(store, session);
    expect(result.base).toBe("https://alice.example/storage/library/");
    expect(result.isFallback).toBe(false);
  });

  it("records why the fallback was used", async () => {
    const outcome = (containers: string[] | Error) =>
      discoverMusicBase(
        {
          findTrackContainers: async () => {
            if (containers instanceof Error) throw containers;
            return containers;
          },
        },
        session,
      );
    expect((await outcome([])).reason).toBe("unregistered");
    expect((await outcome(["https://alice.example/storage/music/"])).reason).toBe("unregistered");
    expect((await outcome(new Error("401"))).reason).toBe("unreadable");
    expect((await outcome(["https://alice.example/storage/music/tracks/"])).reason).toBeUndefined();
  });

  it.each([
    "https://evil.example/music/tracks/",
    "https://alice.example/other-storage/music/tracks/",
    "https://alice.example/storage-evil/music/tracks/",
    "http://alice.example/storage/music/tracks/",
    "https://user:pass@alice.example/storage/music/tracks/",
    "https://alice.example/storage/%2e%2e/music/tracks/",
  ])("never accepts a registered base outside the pod root: %s", async (container) => {
    const result = await discoverMusicBase(
      { findTrackContainers: async () => [container] },
      session,
    );
    expect(result).toEqual({
      base: "https://alice.example/storage/music/",
      isFallback: true,
      reason: "outside",
    });
  });

  it("skips an outside registration and uses a later one inside the pod root", async () => {
    const store = {
      findTrackContainers: async () => [
        "https://evil.example/music/tracks/",
        "https://alice.example/storage/library/tracks/",
      ],
    };
    expect(await discoverMusicBase(store, session)).toEqual({
      base: "https://alice.example/storage/library/",
      isFallback: false,
    });
  });
});

describe("isUnderPodRoot", () => {
  const root = "https://alice.example/storage/";
  it.each([
    [`${root}music/`, root, true],
    [root, root, true],
    [`${root}music/`, "https://alice.example/storage", true],
    ["https://alice.example/storage", root, false],
    ["https://alice.example/storage/a%2Fb/", root, false],
    ["https://alice.example/storage/a%5cb/", root, false],
    ["https://u@alice.example/storage/music/", root, false],
    ["https://alice.example:444/storage/music/", root, false],
    ["music/", root, false],
    [`${root}music/`, "nowhere", false],
    ["ftp://alice.example/storage/music/", "ftp://alice.example/storage/", false],
  ])("%s under %s → %s", (container, podRoot, expected) => {
    expect(isUnderPodRoot(container, podRoot)).toBe(expected);
  });
});

describe("discoveryFetch — the session fetch never leaves the pod root", () => {
  const root = "https://storage.example/alice/";
  const routed = () => {
    const session = vi.fn<typeof fetch>(async () => new Response("session"));
    const open = vi.fn<typeof fetch>(async () => new Response("public"));
    return { session, open, fetch: discoveryFetch(root, session, open) };
  };

  it.each([
    `${root}settings/publicTypeIndex.ttl`,
    `${root}profile/card`,
    root,
  ])("reads %s with the session fetch", async (url) => {
    const { session, open, fetch } = routed();
    const init = { headers: { accept: "text/turtle" } };
    expect(await (await fetch(url, init)).text()).toBe("session");
    expect(session).toHaveBeenCalledExactlyOnceWith(url, init);
    expect(open).not.toHaveBeenCalled();
  });

  it.each([
    "https://evil.example/alice/settings/publicTypeIndex.ttl",
    "https://storage.example:8443/alice/settings/publicTypeIndex.ttl",
    "http://storage.example/alice/settings/publicTypeIndex.ttl",
    "https://storage.example/alice-evil/publicTypeIndex.ttl",
    "https://storage.example/bob/settings/publicTypeIndex.ttl",
    "https://storage.example/alice/../bob/publicTypeIndex.ttl",
    "https://storage.example/alice/%2e%2e/bob/publicTypeIndex.ttl",
    "https://storage.example/alice/.%2E/bob/publicTypeIndex.ttl",
    "https://storage.example/alice/x%2F..%2F..%2Fbob/publicTypeIndex.ttl",
    "https://storage.example/alice/x%5C..%5Cbob/publicTypeIndex.ttl",
    "https://u:p@storage.example/alice/settings/publicTypeIndex.ttl",
    "https://storage.example/alice",
    "/alice/settings/publicTypeIndex.ttl",
  ])("reads %s with the public fetch", async (url) => {
    const { session, open, fetch } = routed();
    expect(await (await fetch(url)).text()).toBe("public");
    expect(session).not.toHaveBeenCalled();
    expect(open).toHaveBeenCalledExactlyOnceWith(url, undefined);
  });

  it("routes URL and Request inputs by their address", async () => {
    const { session, open, fetch } = routed();
    await fetch(new URL(`${root}a.ttl`));
    await fetch(new Request(`${root}b.ttl`));
    expect(session).toHaveBeenCalledTimes(2);
    await fetch(new URL("https://evil.example/a.ttl"));
    await fetch(new Request("https://evil.example/b.ttl"));
    expect(session).toHaveBeenCalledTimes(2);
    expect(open).toHaveBeenCalledTimes(2);
  });
});

describe("discoveryFetch — the account's verified storages (sst-t0ke L3)", () => {
  const first = "https://storage.example/alice/";
  const second = "https://second.example/alice/";
  const routed = (roots: readonly string[]) => {
    const session = vi.fn<typeof fetch>(async () => new Response("session"));
    const open = vi.fn<typeof fetch>(async () => new Response("public"));
    return { session, open, fetch: discoveryFetch(roots, session, open) };
  };

  it.each([
    `${second}settings/publicTypeIndex.ttl`,
    `${first}settings/publicTypeIndex.ttl`,
    second,
  ])("reads %s on a verified storage with the session fetch", async (url) => {
    const { session, open, fetch } = routed([first, second]);
    expect(await (await fetch(url)).text()).toBe("session");
    expect(session).toHaveBeenCalledExactlyOnceWith(url, undefined);
    expect(open).not.toHaveBeenCalled();
  });

  it.each([
    "https://second.example/alice-evil/publicTypeIndex.ttl",
    "https://second.example/bob/publicTypeIndex.ttl",
    "https://second.example/alice/../bob/publicTypeIndex.ttl",
    "https://second.example/alice/%2e%2e/bob/publicTypeIndex.ttl",
    "https://second.example/alice/x%2F..%2F..%2Fbob/publicTypeIndex.ttl",
    "https://second.example/alice/a%2eb/publicTypeIndex.ttl",
    "https://second.example:8443/alice/settings/publicTypeIndex.ttl",
    "http://second.example/alice/settings/publicTypeIndex.ttl",
    "https://u:p@second.example/alice/settings/publicTypeIndex.ttl",
    "https://second.example.evil.example/alice/settings/publicTypeIndex.ttl",
    "https://third.example/alice/settings/publicTypeIndex.ttl",
    "https://second.example/alice",
  ])("reads %s, outside every verified storage, with the public fetch", async (url) => {
    const { session, open, fetch } = routed([first, second]);
    expect(await (await fetch(url)).text()).toBe("public");
    expect(session).not.toHaveBeenCalled();
    expect(open).toHaveBeenCalledExactlyOnceWith(url, undefined);
  });

  it("uses the public fetch for everything when no storage is verified", async () => {
    const { session, open, fetch } = routed([]);
    await fetch(`${first}settings/publicTypeIndex.ttl`);
    await fetch(`${second}settings/publicTypeIndex.ttl`);
    expect(session).not.toHaveBeenCalled();
    expect(open).toHaveBeenCalledTimes(2);
  });

  it("ignores a verified root that is not a usable container address", async () => {
    const { session, open, fetch } = routed(["not a url", "ftp://second.example/alice/", ""]);
    await fetch(`${second}settings/publicTypeIndex.ttl`);
    await fetch("ftp://second.example/alice/x");
    expect(session).not.toHaveBeenCalled();
    expect(open).toHaveBeenCalledTimes(2);
  });
});

describe("isUnderPodRoot — guarded-fetch decides, the earlier refusals stay (sst-gy6b)", () => {
  const root = "https://alice.example/storage/";
  it.each([
    [`${root}music/../library/`, root, true],
    [`${root}./music/`, root, true],
    [`${root}music/../../other/`, root, false],
    [`${root}.%2E/other/`, root, false],
    [`${root}%2e%2e%2fother/`, root, false],
    ["https://alice.example/storage\\..\\other/", root, false],
    [`${root}music/2026%2E05/`, root, false],
    ["https://alice.example.evil.example/storage/music/", root, false],
    ["https://alice.example/storage-evil/music/", root, false],
    ["https://alice.example/", root, false],
    ["https://alice.example/storage?x=/storage/", root, false],
    ["//alice.example/storage/music/", root, false],
    ["blob:https://alice.example/storage/music/", root, false],
    ["", root, false],
    // A root that is not a plain container address is refused whole.
    [`${root}music/`, "https://u:p@alice.example/storage/", false],
    [`${root}music/`, "https://alice.example/a%2Fb/", false],
    ["https://alice.example/storagex/music/", "https://alice.example/storage?x", false],
    [`${root}music/`, "", false],
  ])("%s under %s → %s", (container, podRoot, expected) => {
    expect(isUnderPodRoot(container, podRoot)).toBe(expected);
  });
});

// A scheme with no "//" parses alone as another host, but resolves against the root as a path.
describe("isUnderPodRoot — a scheme-only address on another host (round 3 review F1)", () => {
  it.each([
    "https:evil.example/mail/",
    "https:evil.example/",
    "https:/evil.example/x/",
    "https:pod.example/elsewhere/",
  ])("refuses %s", (address) => {
    expect(isUnderPodRoot(address, "https://pod.example/alice/")).toBe(false);
  });
  it("still accepts an address inside the root", () => {
    expect(isUnderPodRoot("https://pod.example/alice/data/", "https://pod.example/alice/")).toBe(
      true,
    );
  });
});
