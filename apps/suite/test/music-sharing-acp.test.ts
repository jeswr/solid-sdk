// AUTHORED-BY Claude Opus 5.6
// Sharing a playlist where access rules are ACP: the other person gets the list and nothing else.

import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createDocument, musicRoot, provision } from "../src/apps/music/lib/data/library";
import { createPlaylist } from "../src/apps/music/lib/data/playlists";
import { Store, Track } from "../src/apps/music/lib/model";
import { sharedRoot } from "../src/apps/music/lib/shared/address";
import { openFolder } from "../src/apps/music/lib/shared/folder";
import { sharingStore } from "../src/apps/music/lib/shared/links";
import { reconcile } from "../src/apps/music/lib/shared/reconcile";
import { endSharing, prepareSharing, startSharing } from "../src/apps/music/lib/shared/sharing";
import { VerifiedWacSharingAdapter } from "../src/shell/share/verified-wac-adapter";
import { ALICE, BOB, createWacPod, overAcp, ROOT } from "./forms-pod";

// Whether a folder is the owner's alone is proven, and tested, elsewhere.
vi.mock("../src/lib/private-container", () => ({ privateContainerCheck: () => async () => {} }));

const base = musicRoot(ROOT);
const song = `${base}tracks/owned.ttl#song`;
let pod: ReturnType<typeof createWacPod>;
beforeEach(async () => {
  pod = createWacPod();
  await pod.ready;
  // What a visitor without an account gets, for the checks that a folder is the owner's alone.
  const visitor = overAcp(pod.as());
  vi.stubGlobal("fetch", vi.fn(visitor));
});
afterEach(() => vi.unstubAllGlobals());

it("shares a playlist with one person, and ends it", async () => {
  const session = { ...pod.session(), fetch: overAcp(pod.as(ALICE)) };
  const { fetch } = session;
  // An ACP server names the access document of everything it answers for.
  expect((await fetch(ROOT, { method: "HEAD" })).headers.get("link")).toContain(".acr>");
  const owner = { webId: ALICE, mode: "solid" as const };
  await provision(fetch, ROOT, owner);
  await fetch(`${base}files/one.mp3`, {
    method: "PUT",
    headers: { "content-type": "audio/mpeg" },
    body: "sound",
  });
  const dataset = new Store();
  const track = new Track(song, dataset).stampType();
  track.title = "Paper Moon";
  track.contentUrl = `${base}files/one.mp3`;
  await createDocument(fetch, ROOT, song.split("#")[0] as string, dataset);
  const { id } = await createPlaylist(fetch, ROOT, "mine", "Evening", "", [song]);

  const place = { fetch, storage: ROOT, owner, links: sharingStore(fetch, ROOT) };
  const folder = await prepareSharing(id, place);
  const bob = pod.as(BOB);
  const status = async (url: string) => (await bob(url)).status;
  expect(await status(folder)).toBe(403);

  const adapter = new VerifiedWacSharingAdapter(session);
  const { signal } = new AbortController();
  await adapter.load(folder, signal);
  await adapter.setPerson(folder, BOB, "viewer");
  await startSharing(id, place.links);
  expect(await reconcile(id, place)).toMatchObject({ state: "complete" });

  expect((await adapter.load(folder, signal)).people).toContainEqual(
    expect.objectContaining({ webId: BOB, role: "viewer" }),
  );
  const { list } = await openFolder(bob, folder).description();
  expect(list?.name).toBe("Evening");
  const copy = `${folder}${list?.songs[0]?.audio}`;
  expect(await (await bob(copy)).text()).toBe("sound");
  for (const url of [base, sharedRoot(ROOT), song, `${base}files/one.mp3`, `${base}sharing.json`])
    expect(await status(url)).toBe(403);
  expect((await pod.as()(copy)).status).toBe(401);

  await endSharing(id, place);
  expect((await fetch(folder)).status).toBe(404);
  expect(await status(copy)).toBe(403);
});
