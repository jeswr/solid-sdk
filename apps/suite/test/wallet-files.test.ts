// AUTHORED-BY Claude Opus 5.6

import type { WalletRecord } from "@jeswr/solid-wallet";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ensureWalletSample } from "@/apps/wallet/demo/sample";
import { openWallet } from "@/apps/wallet/lib/data/client";
import { walletFile, whyFileStays } from "@/apps/wallet/lib/files";
import { createWalletState, type WalletState } from "@/apps/wallet/state/wallet-state";
import { createDemoPod } from "@/lib/demo-pod/pod";
import { buildDemoSeed, DEMO_NAME, DEMO_ROOT, DEMO_WEBID } from "@/lib/demo-pod/seed";
import type { PodSession } from "@/lib/session/pod-session";

/** A real wallet over the demo pod, holding one card with a scan. */
const now = new Date("2026-11-11T12:00:00Z");
const photo = (byte = 1) => new Blob([new Uint8Array([byte])], { type: "image/png" });
const requests: string[] = [];
let answer: ((method: string, url: string) => Response | undefined) | undefined;
/** A request that reaches the pod, and whose answer never comes back. */
let lost: ((method: string, url: string) => boolean) | undefined;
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
  lost = undefined;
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
      const answered = answer?.(request.method, request.url) ?? (await pod.fetch(input, init));
      if (lost?.(request.method, request.url)) throw new TypeError("Failed to fetch");
      return answered;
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
// The card went, the delete was reported as undone, and the scan stayed where nothing shows it.
it("finishes a delete whose answer is lost: the card has gone, so its photo goes too", async () => {
  lost = (method, url) => method === "DELETE" && url === card.url;
  state.remove(card);
  state.dispose();
  await gone(card.file);
  expect(await exists(card.url)).toBe(false);
  expect(failed).not.toHaveBeenCalled();
  expect(kept).not.toHaveBeenCalled();
});
// It came back into the list as "couldn't save", though it had gone as asked.
it.each([
  404, 412,
])("takes a card deleted on another device first as deleted (%s)", async (status) => {
  let elsewhere = false;
  answer = (method, url) => {
    if (url !== card.url) return undefined;
    elsewhere ||= method === "DELETE";
    if (method === "DELETE") return new Response(null, { status });
    return elsewhere ? new Response(null, { status: 404 }) : undefined;
  };
  state.remove(card);
  state.dispose();
  await vi.waitFor(() => expect(deletes()).toContain(`DELETE ${card.url}`));
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(failed).not.toHaveBeenCalled();
});
it("keeps a card that another device changed, and its photo", async () => {
  answer = (method, url) =>
    method === "DELETE" && url === card.url ? new Response(null, { status: 412 }) : undefined;
  state.remove(card);
  state.dispose();
  await vi.waitFor(() => expect(failed).toHaveBeenCalledOnce());
  expect(await exists(card.file)).toBe(true);
});
it("deletes a photo that several cards share only when the last of them goes", async () => {
  const { repository } = await openWallet(session);
  const twin = await repository.save({ ...card, name: "Twin" });
  await state.refresh();
  vi.useFakeTimers();
  state.remove(card);
  const undo = state.remove(twin);
  undo();
  await vi.advanceTimersByTimeAsync(9_000);
  vi.useRealTimers();
  await vi.waitFor(async () => expect(await exists(card.url)).toBe(false));
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(await exists(card.file)).toBe(true);
  state.remove(twin);
  state.dispose();
  await gone(card.file);
});
it("checks again with the next load when the connection stays away after a delete", async () => {
  vi.useFakeTimers();
  let away = false;
  lost = (method, url) => {
    away ||= method === "DELETE" && url === card.url;
    return away;
  };
  state.remove(card);
  await vi.advanceTimersByTimeAsync(9_000);
  vi.useRealTimers();
  await vi.waitFor(() => expect(failed).toHaveBeenCalledOnce());
  lost = undefined;
  expect(await exists(card.file)).toBe(true);
  await state.refresh();
  expect(state.getSnapshot().items.some(({ url }) => url === card.url)).toBe(false);
  await gone(card.file);
});
it("keeps the photo when the next load finds that the card is still there", async () => {
  vi.useFakeTimers();
  answer = () => {
    throw new TypeError("Failed to fetch");
  };
  state.remove(card);
  await vi.advanceTimersByTimeAsync(9_000);
  vi.useRealTimers();
  await vi.waitFor(() => expect(failed).toHaveBeenCalledOnce());
  answer = undefined;
  await state.refresh();
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(state.getSnapshot().items.some(({ url }) => url === card.url)).toBe(true);
  expect(await exists(card.file)).toBe(true);
  expect(deletes()).toEqual([]);
});
it("deletes the old photo when a save got through and its answer is lost", async () => {
  lost = (method, url) => method === "PUT" && url === card.url;
  await expect(state.save({ ...card, file: undefined }, card)).rejects.toThrow();
  await gone(card.file);
});
it("keeps the old photo when a save without an answer didn't get through", async () => {
  answer = (method, url) => {
    if (method === "PUT" && url === card.url) throw new TypeError("Failed to fetch");
    return undefined;
  };
  await expect(state.save({ ...card, file: undefined }, card)).rejects.toThrow();
  await state.refresh();
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(await exists(card.file)).toBe(true);
});
it("checks a save without an answer with the next load, when the card can't be read", async () => {
  let away = false;
  lost = (method, url) => {
    away ||= method === "PUT" && url === card.url;
    return away;
  };
  await expect(state.save({ ...card, file: undefined }, card)).rejects.toThrow();
  await new Promise((resolve) => setTimeout(resolve, 50));
  lost = undefined;
  expect(await exists(card.file)).toBe(true);
  await state.refresh();
  await gone(card.file);
});
// Another app may write the same address with an escape, or with a query.
it("keeps a photo that another card's link spells differently", async () => {
  const { repository } = await openWallet(session);
  await repository.remove(card);
  const file = card.file as string;
  const escaped = `${file.slice(0, -1)}%${file.charCodeAt(file.length - 1).toString(16)}`;
  for (const link of [escaped, `${file}?size=small`, `${file}#page=1`]) {
    const other = await repository.save({ ...card, name: "Copy", file: link });
    await removeFile(file);
    expect(await exists(file), link).toBe(true);
    await repository.remove(other);
  }
  // Asked for by the other spelling, it is still this file that goes.
  await removeFile(escaped);
  expect(await exists(file)).toBe(false);
});
// Two cards deleted together: the second went between the list and its read, which raised an alarm.
it("lists the cards again when one goes while they are read", async () => {
  const { repository } = await openWallet(session);
  const other = await repository.save({ ...card, name: "Other", file: undefined });
  await repository.remove(card);
  let missed = 0;
  answer = (method, url) =>
    method === "GET" && url === other.url && !missed++
      ? new Response(null, { status: 404 })
      : undefined;
  await removeFile(card.file as string);
  expect(missed).toBeGreaterThan(1);
  expect(await exists(card.file)).toBe(false);
});
it("knows beforehand whether a card's file goes with it", () => {
  const folder = `${DEMO_ROOT}wallet/files/`;
  const file = `${folder}one`;
  const mine = { url: `${DEMO_ROOT}wallet/mine.ttl`, file };
  const other = { url: `${DEMO_ROOT}wallet/other.ttl`, file: `${folder}on%65` };
  const stays = (link: string, items = [mine], skippedRecords?: number) =>
    whyFileStays({ ...mine, file: link }, { items, skippedRecords } as never, DEMO_ROOT);
  expect(stays(file)).toBeUndefined();
  expect(stays(file, [mine, { ...other, file: `${folder}two` }])).toBeUndefined();
  expect(stays(file, [mine, { ...other, file: undefined as never }])).toBeUndefined();
  expect(stays(file, [mine, { ...other, file: "not an address" }])).toBeUndefined();
  const spaced = `${folder}my%20scan`;
  expect(stays(spaced)).toBeUndefined();
  expect(walletFile(folder, spaced)).toBe(spaced);
  expect(stays(file, [mine, other])).toBe("another card uses it");
  expect(stays(file, [mine], 1)).toBe("a card that can't be read may use it");
  expect(stays(`${DEMO_ROOT}photos/one`)).toBe("it is kept outside Wallet's folder");
});
