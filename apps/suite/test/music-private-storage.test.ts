// AUTHORED-BY Codex GPT-6
// Exercise Music through the owner, a signed-in stranger and a signed-out reader.
// This pod, like CSS, returns no version on PUT. The next read must confirm the change.
import { setGrants } from "@jeswr/pod-access/roles";
import { afterEach, expect, it, vi } from "vitest";
import { deleteUnused, removeTracks } from "../src/apps/music/lib/data/catalog";
import {
  createDocument,
  loadLibrary,
  musicRoot,
  provision,
} from "../src/apps/music/lib/data/library";
import { createMusicBinary } from "../src/apps/music/lib/data/owned";
import { Store, Track } from "../src/apps/music/lib/model";
import {
  playbackFolder,
  podQueue,
  type QueueChange,
  queueUrl,
} from "../src/apps/music/playback/pod-queue";
import { musicTrash } from "../src/apps/music/state/trash/storage";
import { PrivateContainerError } from "../src/lib/private-container";
import { ALICE, BOB, createWacPod, overAcp, ROOT } from "./forms-pod";

afterEach(() => vi.unstubAllGlobals());

it.each(["WAC", "ACP"])("keeps the queue and copies in Trash private on %s", async (model) => {
  const pod = createWacPod();
  await pod.ready;
  const as = (who?: string) => (model === "ACP" ? overAcp(pod.as(who)) : pod.as(who));
  const owner = as(ALICE);
  const visitor = as();
  const other = as(BOB);
  vi.stubGlobal("fetch", visitor);
  const session = { ...pod.session(), fetch: owner, publicFetch: visitor };
  await provision(owner, ROOT, session);
  const root = musicRoot(ROOT);
  const url = `${root}tracks/flight.ttl`;
  const id = `${url}#it`;
  const file = `${root}files/flight.mp3`;
  const data = new Store();
  const track = new Track(id, data).stampType();
  track.title = "Flight";
  track.contentUrl = file;
  const needed = vi.fn(async (_urls: readonly string[]) => {});
  await createMusicBinary(owner, ROOT, file, new Blob(["my music"]), "audio/mpeg", needed);
  await createDocument(owner, ROOT, url, data);

  const hidden = async (target: string) => {
    expect((await owner(target)).status, target).toBe(200);
    expect((await visitor(target)).status, target).toBe(401);
    expect((await other(target)).status, target).toBe(403);
    expect((await other(target, { method: "DELETE" })).status, target).toBe(403);
  };
  const signal = new AbortController().signal;
  const first = podQueue(() => session);
  const second = podQueue(() => ({ ...session, fetch: as(ALICE) }));
  const change: QueueChange = {
    version: 1,
    id: "choice",
    owner: ALICE,
    queue: { tracks: [id], index: 0, elapsed: 25, repeat: "one" },
  };
  const saved = await first.write(change, null, signal);
  expect(await second.read(signal)).toEqual(saved);
  expect(saved.change).toEqual(change);
  await hidden(playbackFolder(ROOT));
  await hidden(queueUrl(ROOT));
  const cleared = await second.write({ ...change, id: "closed", queue: null }, saved.etag, signal);
  expect(await first.read(signal)).toEqual(cleared);
  // If another app gives someone access to the now empty file, stop before
  // publishing a queue to that reader, even though its folder is private.
  const address = queueUrl(ROOT);
  const { failed } = await setGrants(
    [address],
    [
      { agent: { type: "webid", id: ALICE }, role: "manager", inherited: false, source: address },
      { agent: { type: "webid", id: BOB }, role: "viewer", inherited: false, source: address },
    ],
    { fetch: owner, root: ROOT, webId: ALICE, kind: "resource", ownOnly: true },
  );
  expect(failed).toEqual([]);
  await expect(first.read(signal)).rejects.toBeInstanceOf(PrivateContainerError);
  await expect(second.write(change, cleared.etag, signal)).rejects.toBeInstanceOf(
    PrivateContainerError,
  );
  expect(await (await other(address)).json()).toEqual(cleared.change);

  const trash = musicTrash(session, needed);
  let copies: Record<string, string> = {};
  const removed = await removeTracks(owner, ROOT, new Set([id]), undefined, async (data) => {
    copies = (await trash.save({ kind: "songs", name: "Flight", count: 1, data })).versions;
  });
  expect(await deleteUnused(owner, ROOT, removed.files, copies)).toEqual([]);
  expect((await owner(file)).status).toBe(404);
  const elsewhere = musicTrash({ ...session, fetch: as(ALICE) }, needed);
  const { items } = await elsewhere.list();
  expect(items).toHaveLength(1);
  const item = items[0];
  if (!item) throw new Error("Missing song in Trash");
  const folder = `${root}trash/`;
  await hidden(folder);
  await hidden(`${folder}${item.id}.json`);
  await hidden(`${folder}${item.id}-0.bin`);
  expect(await elsewhere.restore(item)).toBe(true);
  expect((await loadLibrary(owner, ROOT)).tracks.map((song) => song.title)).toEqual(["Flight"]);
  expect(await (await owner(file)).text()).toBe("my music");
  await hidden(file);
  expect((await trash.list()).items).toEqual([]);
  expect(needed.mock.calls).toEqual([[[file]], [[`${folder}${item.id}-0.bin`]], [[file]]]);
});
