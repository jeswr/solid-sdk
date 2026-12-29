// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
import { ownerPolicy, writeWac } from "@jeswr/pod-access";
import { PrivateDestinationError } from "@jeswr/pod-connectors";
import { expect, it } from "vitest";
import { ensureSample } from "../src/apps/music/demo/sample";
import { importSpotifyFixture } from "../src/apps/music/demo/spotify";
import { computeTopArtists, loadHistory } from "../src/apps/music/lib/data/history";
import { loadLibrary, musicRoot, search } from "../src/apps/music/lib/data/library";
import {
  editPlaylist,
  listPlaylists,
  type MusicPlaylist,
} from "../src/apps/music/lib/data/playlists";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { buildDemoSeed, DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/seed";

const root = DEMO_ROOT;
const webId = DEMO_WEBID;
const now = new Date("2026-11-01T12:00:00Z");
// The Suite's demo pod is seeded with owner ACLs, which the private-destination check verifies.
const seededPod = async () =>
  createDemoPod({ root, seed: await buildDemoSeed(Date.now(), { calendar: false }) });
it("seeds a realistic idempotent sample with different period leaders", async () => {
  const pod = createDemoPod({ root });
  const session = { mode: "demo" as const, fetch: pod.fetch, storageUrl: root, webId };
  await Promise.all([ensureSample(session, now), ensureSample(session, now)]);
  const library = await loadLibrary(pod.fetch, root);
  expect(library.tracks).toHaveLength(40);
  expect(library.tracks.find((track) => track.title === "Morning Glass")?.contentUrl).toBe(
    `${musicRoot(root)}files/song-1.wav`,
  );
  expect(library.albums).toHaveLength(8);
  expect(library.artists).toHaveLength(6);
  expect(library.tracks.filter((track) => track.loved)).toHaveLength(8);
  expect(listPlaylists(library)).toHaveLength(4);
  const history = await loadHistory(pod.fetch, root, now, 14);
  expect(history).toHaveLength(300);
  const leaders = ["Today", "1W", "1M", "1Y"].map(
    (period) => computeTopArtists(history, library.models.tracks, period as "Today", now)[0]?.name,
  );
  expect(new Set(leaders).size).toBe(4);
  const before = pod.snapshot();
  await ensureSample(session, now);
  expect(pod.snapshot()).toEqual(before);
  // A new browser facade also recognizes an existing Music library.
  await ensureSample({ ...session, fetch: (input, init) => pod.fetch(input, init) }, now);
  expect(pod.snapshot()).toEqual(before);
});
it("does not seed after storage errors, and can retry", async () => {
  const pod = createDemoPod({ root });
  let fail = true;
  const session = {
    mode: "demo" as const,
    webId,
    storageUrl: root,
    fetch: ((input, init) =>
      fail
        ? Promise.resolve(new Response(null, { status: 500 }))
        : pod.fetch(input, init)) as typeof fetch,
  };
  await expect(ensureSample(session, now)).rejects.toThrow();
  fail = false;
  await ensureSample(session, now);
  expect((await loadLibrary(pod.fetch, root)).tracks).toHaveLength(40);
});
it("runs the real Spotify mapping entirely against recorded JSON and the pod", async () => {
  const pod = await seededPod();
  await importSpotifyFixture({ fetch: pod.fetch, storageUrl: root, webId, mode: "demo" });
  const library = await loadLibrary(pod.fetch, root);
  expect(search(library, "Blinding Lights").length).toBeGreaterThan(0);
  expect(search(library, "Rick Astley").length).toBeGreaterThan(0);
  expect(library.models.playlists.some((p) => p.title === "Focus Flow")).toBe(true);
  expect(library.tracks.find((t) => t.title === "Blinding Lights")?.sourceUrl).toContain(
    "open.spotify.com",
  );
  expect(await loadHistory(pod.fetch, root, now)).toHaveLength(1);
  expect(await loadHistory(pod.fetch, root, now, 1)).toEqual([]);
  const before = pod.snapshot();
  await importSpotifyFixture({ fetch: pod.fetch, storageUrl: root, webId, mode: "demo" });
  expect(pod.snapshot()).toEqual(before);
});

// Moved from pod-connectors: the Music demo entry point runs through a budgeted context.
it("imports the Spotify fixture through a budgeted runner context", async () => {
  const pod = await seededPod();
  await expect(
    importSpotifyFixture({ fetch: pod.fetch, storageUrl: root, webId, mode: "demo" }),
  ).resolves.toBeUndefined();
  expect(
    pod
      .snapshot()
      .resources.some(([url]) => url.includes("integrations/spotify/") && url.endsWith(".ttl")),
  ).toBe(true);
});

it("refuses the Spotify import, writing nothing, when its destination is readable by the public", async () => {
  const pod = await seededPod();
  const parent = `${root}integrations/`;
  const policy = ownerPolicy(webId, true);
  const [owner] = policy.grants;
  if (!owner) throw new Error("Expected an owner grant");
  policy.grants.push({ ...owner, modes: new Set(["read"]), who: [[{ kind: "public" }]] });
  const seed = await pod.fetch(`${parent}.acl`, {
    method: "PUT",
    headers: { "content-type": "text/turtle" },
    body: await writeWac(policy, parent, `${parent}.acl`),
  });
  expect(seed.ok).toBe(true);
  await expect(
    importSpotifyFixture({ fetch: pod.fetch, storageUrl: root, webId, mode: "demo" }),
  ).rejects.toBeInstanceOf(PrivateDestinationError);
  expect(
    pod
      .snapshot()
      .resources.map(([url]) => url)
      // The seeded demo pod already holds some Spotify files; the import adds none of its own.
      .filter((url) => /integrations\/spotify\/(music\/|_provenance)/.test(url)),
  ).toEqual([]);
});

it.each([
  "albums/catalog.ttl",
  "playlists/after-hours.ttl",
  "history/2026-10.ttl",
  "sample-complete.ttl",
])("resumes interrupted seeding at %s across sessions without overwriting existing resources", async (path) => {
  const pod = createDemoPod({ root });
  let fail = true;
  const session = {
    mode: "demo" as const,
    webId,
    storageUrl: root,
    fetch: (async (input, init) => {
      if (fail && String(input) === `${musicRoot(root)}${path}` && init?.method === "PUT")
        return new Response(null, { status: 500 });
      return pod.fetch(input, init);
    }) as typeof fetch,
  };
  await expect(ensureSample(session, now)).rejects.toThrow();
  expect((await pod.fetch(musicRoot(root), { method: "HEAD" })).ok).toBe(true);
  const before = pod.snapshot();
  fail = false;
  // A later clock and fresh fetch facade simulate reopening the app after interruption.
  await ensureSample(
    { ...session, fetch: (input, init) => pod.fetch(input, init) },
    new Date("2026-12-05"),
  );
  const after = pod.snapshot();
  for (const resource of before.resources) {
    expect(after.resources.find(([url]) => url === resource[0])).toEqual(resource);
  }
  const library = await loadLibrary(pod.fetch, root);
  expect(library.tracks).toHaveLength(40);
  expect(
    listPlaylists(library)
      .map((p) => p.tracks.length)
      .sort((a, b) => a - b),
  ).toEqual([6, 8, 9, 12]);
  expect(await loadHistory(pod.fetch, root, now, 14)).toHaveLength(300);
  const playlist = listPlaylists(library)[0] as MusicPlaylist;
  await editPlaylist(pod.fetch, root, playlist, { kind: "remove", position: 0 });
  const finished = pod.snapshot();
  await ensureSample(session, now);
  expect(pod.snapshot()).toEqual(finished);
});
