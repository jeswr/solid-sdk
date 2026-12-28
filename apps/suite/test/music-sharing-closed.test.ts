// AUTHORED-BY Claude Opus 5.6
// Copying for others goes on when Music closes, and is taken up again when it opens.
import { expect, it, vi } from "vitest";
import { playlistHref } from "../src/apps/music/lib/navigation";
import { createPlaybackStore } from "../src/apps/music/playback/store";
import { createSharingKeeper } from "../src/apps/music/state/sharing-keeper";
import type { PodSession } from "../src/lib/session/pod-session";
import { found, library, libraryOf, owner, share, storage } from "./music-sharing-fixtures";

type Http = typeof globalThis.fetch;
/** A shared playlist of three songs, whose copies are held back until `go`. */
async function setup() {
  const pod = await library();
  const { id } = pod.playlist;
  const folder = await share(pod, id);
  const go = Promise.withResolvers<void>();
  let writes = 0;
  const http: Http = async (input, init) => {
    if (init?.method === "PUT" && String(input).endsWith(".mp3")) {
      writes++;
      const stopped = Promise.withResolvers<never>();
      init.signal?.addEventListener("abort", () => stopped.reject(init.signal?.reason));
      await Promise.race([go.promise, stopped.promise]);
    }
    return pod.http(input, init);
  };
  const store = createPlaybackStore();
  const session = {
    ...owner,
    storageUrl: storage,
    fetch: http,
    subscribe: () => () => {},
  } as unknown as PodSession;
  const keeper = createSharingKeeper(session, store.sharing);
  store.want();
  const close = keeper.open();
  await keeper.follow(await libraryOf(pod.http));
  const begun = () => vi.waitFor(() => expect(writes).toBeGreaterThan(0));
  await begun();
  return { pod, id, folder, go, store, session, keeper, close };
}
const playable = async ({ pod, folder }: Awaited<ReturnType<typeof setup>>) =>
  (await found(pod.http, folder)).playable;

it("finishes after Music has closed, says how far it is, and then lets the player go", async () => {
  const at = await setup();
  const { store, id } = at;
  // Music's parts close one by one, in no order that anyone promises.
  store.release();
  expect(store.wanted).toBe(false);
  at.close();
  expect(store.wanted).toBe(true);
  expect(store.sharing.getState()).toEqual({
    name: "Evening",
    href: playlistHref(id),
    done: 0,
    total: 3,
  });
  at.go.resolve();
  await vi.waitFor(() => expect(store.sharing.busy).toBe(false));
  expect(await playable(at)).toBe(3);
  expect(store.sharing.getState()).toBeUndefined();
  expect(store.wanted).toBe(false);
});

it("is the same work when Music opens again, which then looks after it", async () => {
  const at = await setup();
  at.close();
  expect(at.store.sharing.find({ webId: "https://else.test/#me", storageUrl: storage })).toBe(
    undefined,
  );
  expect(at.store.sharing.find(at.session)).toBe(at.keeper);
  const close = at.keeper.open();
  expect(at.store.sharing.busy).toBe(false);
  expect(at.keeper.getState().jobs[at.id]?.state).toBe("copying");
  at.go.resolve();
  await vi.waitFor(() => expect(at.keeper.getState().jobs[at.id]?.state).toBe("done"));
  expect(await playable(at)).toBe(3);
  // With nothing left to do, closing Music is the end of it.
  close();
  expect(at.store.sharing.busy).toBe(false);
});

it("stops when the person says so elsewhere, and stays stopped", async () => {
  const at = await setup();
  at.close();
  at.store.sharing.stop();
  await vi.waitFor(() => expect(at.store.sharing.busy).toBe(false));
  expect(await playable(at)).toBe(0);
  expect((await at.pod.links.load()).lists[at.id]).toMatchObject({ active: true, paused: true });
});

it("ends with the account, and gives way to another one's", async () => {
  const at = await setup();
  at.close();
  at.store.sharing.end();
  expect(at.store.sharing.busy).toBe(false);
  const again = await setup();
  again.close();
  createSharingKeeper(again.session, again.store.sharing).open();
  expect(again.store.sharing.busy).toBe(false);
  for (const each of [at, again]) {
    each.go.resolve();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(await playable(each)).toBe(0);
  }
});
