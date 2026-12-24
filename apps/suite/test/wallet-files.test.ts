// AUTHORED-BY Claude Opus 5.6

import type { WalletRecord } from "@jeswr/solid-wallet";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ensureWalletSample } from "@/apps/wallet/demo/sample";
import { openWallet } from "@/apps/wallet/lib/data/client";
import { createWalletState, type WalletState } from "@/apps/wallet/state/wallet-state";
import { createDemoPod } from "@/lib/demo-pod/pod";
import { buildDemoSeed, DEMO_NAME, DEMO_ROOT, DEMO_WEBID } from "@/lib/demo-pod/seed";
import type { PodSession } from "@/lib/session/pod-session";

/** A real wallet over the demo pod, holding one card with a scan. */
const now = new Date("2026-11-11T12:00:00Z");
const photo = (byte = 1) => new Blob([new Uint8Array([byte])], { type: "image/png" });
const requests: string[] = [];
let answer: ((method: string, url: string) => Response | undefined) | undefined;
let state: WalletState;
let session: PodSession;
let removeFile: Awaited<ReturnType<typeof openWallet>>["removeFile"];
let card: WalletRecord;
const kept = vi.fn();
const failed = vi.fn();
const exists = async (url: string | undefined) =>
  (await session.fetch(url as string, { method: "HEAD" })).ok;
const deletes = () => requests.filter((request) => request.startsWith("DELETE "));
/** The file goes after the card is saved, so give it a moment. */
const gone = (url: string | undefined) =>
  vi.waitFor(async () => expect(await exists(url)).toBe(false));

beforeEach(async () => {
  answer = undefined;
  kept.mockClear();
  failed.mockClear();
  const pod = createDemoPod({
    root: DEMO_ROOT,
    seed: await buildDemoSeed(now.getTime()),
    now: () => now.getTime(),
    latency: 0,
  });
  session = {
    mode: "demo",
    webId: DEMO_WEBID,
    storageUrl: DEMO_ROOT,
    displayName: DEMO_NAME,
    fetch: async (input, init) => {
      const request = new Request(input as string, init);
      requests.push(`${request.method} ${request.url}`);
      return answer?.(request.method, request.url) ?? pod.fetch(input, init);
    },
    subscribe: pod.subscribe,
    reset: async () => {},
  } as PodSession;
  await ensureWalletSample(session, now);
  const opened = await openWallet(session);
  removeFile = opened.removeFile;
  state = createWalletState(opened.repository, failed, { removeFile, onFileKept: kept });
  await state.refresh();
  card = await state.save(
    { name: "Scan", kind: "passport", created: now, modified: now },
    undefined,
    photo(),
  );
  requests.length = 0;
});
afterEach(() => vi.useRealTimers());

// The old scan used to stay in the pod, where Wallet could no longer show it.
it("deletes a photo taken off a card, once the card is saved", async () => {
  expect(await exists(card.file)).toBe(true);
  await state.save({ ...card, file: undefined }, card);
  await gone(card.file);
  const writes = requests.filter((request) => /^(PUT|DELETE) /.test(request));
  expect(writes).toEqual([`PUT ${card.url}`, `DELETE ${card.file}`]);
  expect(kept).not.toHaveBeenCalled();
});
it("deletes a photo that another one takes the place of, and keeps the new one", async () => {
  const saved = await state.save(card, card, photo(2));
  expect(saved.file).not.toBe(card.file);
  await gone(card.file);
  expect(await exists(saved.file)).toBe(true);
});
it("deletes nothing when the card isn't saved, or keeps its photo", async () => {
  await state.save({ ...card, favourite: true }, card);
  const latest = state.getSnapshot().items.find(({ url }) => url === card.url) as WalletRecord;
  answer = (method) => (method === "PUT" ? new Response(null, { status: 503 }) : undefined);
  await expect(state.save({ ...latest, file: undefined }, latest)).rejects.toThrow();
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(deletes()).toEqual([]);
  expect(await exists(card.file)).toBe(true);
});
it("keeps a photo that another card uses, also one this page hasn't seen", async () => {
  const { repository } = await openWallet(session);
  const other = await repository.save({ ...card, name: "Copy" });
  await state.save({ ...card, file: undefined }, card);
  await removeFile(card.file as string);
  expect(await exists(card.file)).toBe(true);
  expect(kept).not.toHaveBeenCalled();
  await repository.remove(other);
  await removeFile(card.file as string);
  expect(await exists(card.file)).toBe(false);
  // A file that has gone already is what was asked for.
  await expect(removeFile(card.file as string)).resolves.toBeUndefined();
});
it("never deletes anything but a file straight inside wallet/files", async () => {
  const folder = `${DEMO_ROOT}wallet/files/`;
  requests.length = 0;
  for (const url of [
    `${DEMO_ROOT}photos/holiday.png`,
    `${folder}../credentials/demo-credential.json`,
    folder,
    `${folder}album/`,
    `${folder}album/one`,
    `${folder}one?all`,
    "https://elsewhere.example/wallet/files/one",
  ])
    await expect(removeFile(url)).rejects.toThrow();
  expect(requests).toEqual([]);
});
it("says so when a photo can't be deleted, and leaves the card saved", async () => {
  answer = (method) => (method === "DELETE" ? new Response(null, { status: 503 }) : undefined);
  await state.save({ ...card, file: undefined }, card);
  await vi.waitFor(() => expect(kept).toHaveBeenCalledExactlyOnceWith(card.file, false));
  expect(failed).not.toHaveBeenCalled();
  expect(state.getSnapshot().items.find(({ url }) => url === card.url)?.file).toBeUndefined();
});
it("keeps the photo, and says so, while a card that can't be read might use it", async () => {
  await session.fetch(`${DEMO_ROOT}wallet/odd.ttl`, {
    method: "PUT",
    headers: { "content-type": "text/turtle" },
    body: "<#it> <http://schema.org/name> 1 .",
  });
  await state.save({ ...card, file: undefined }, card);
  await vi.waitFor(() => expect(kept).toHaveBeenCalledOnce());
  expect(await exists(card.file)).toBe(true);
});
it("deletes a deleted card's photo when Undo has passed, and not before", async () => {
  vi.useFakeTimers();
  const undo = state.remove(card);
  await vi.advanceTimersByTimeAsync(7_000);
  undo();
  await vi.advanceTimersByTimeAsync(20_000);
  expect(deletes()).toEqual([]);
  expect((await state.repository.preview(card.file as string)).size).toBe(1);
  state.remove(card);
  await vi.advanceTimersByTimeAsync(7_000);
  expect(deletes()).toEqual([]);
  await vi.advanceTimersByTimeAsync(2_000);
  vi.useRealTimers();
  await gone(card.file);
  expect(deletes()).toEqual([`DELETE ${card.url}`, `DELETE ${card.file}`]);
});
it("keeps the photo of a card whose delete fails", async () => {
  answer = (method, url) =>
    method === "DELETE" && url === card.url ? new Response(null, { status: 503 }) : undefined;
  state.remove(card);
  state.dispose();
  await vi.waitFor(() => expect(failed).toHaveBeenCalled());
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(await exists(card.file)).toBe(true);
});
