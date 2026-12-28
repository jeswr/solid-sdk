// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.5
"use client";

/**
 * Bulk downloads behind the download dock (04-drive §4.12): each job walks the selection,
 * builds the ZIP file by file with progress, and can be cancelled at any point.
 */

import { useSyncExternalStore } from "react";
import { NATIVE_SAVE_LIMIT, saveBlob } from "@/lib/native/save-file";
import type { DriveClient, DriveItem } from "../lib/client/client";
import { isOwnStorage } from "../lib/client/ownership";
import { buildZip, planZip, ZipLimitError, type ZipLimits, zipFileName } from "../lib/download/zip";
import { claimNativeSave, releaseNativeSave } from "./native-save";

export type ZipStatus = "preparing" | "zipping" | "done" | "failed" | "cancelled";

export interface ZipJob {
  readonly id: string;
  /** The archive's file name. */
  readonly name: string;
  readonly status: ZipStatus;
  readonly done: number;
  readonly total: number;
  readonly error?: string;
  /** Files left out because they could not be read. */
  readonly skipped?: number;
  /** Documents of other apps that the folders show, which are not in the archive. */
  readonly documents?: number;
}

interface Running {
  job: ZipJob;
  readonly client: DriveClient;
  readonly controller: AbortController;
}

const running = new Map<string, Running>();
const listeners = new Set<() => void>();
// Snapshots are per client: another account in this tab never sees these names.
const snapshots = new WeakMap<DriveClient, readonly ZipJob[]>();
const NONE: readonly ZipJob[] = Object.freeze([]);

function publish(client: DriveClient) {
  snapshots.set(
    client,
    [...running.values()].filter((entry) => entry.client === client).map((entry) => entry.job),
  );
  for (const listener of listeners) listener();
}

function patch(id: string, change: Partial<ZipJob>) {
  const entry = running.get(id);
  if (!entry) return;
  entry.job = { ...entry.job, ...change };
  publish(entry.client);
}

const active = (job: ZipJob) => job.status === "preparing" || job.status === "zipping";

/** A finished job stays in the dock this long unless it is closed first. */
export const FINISHED_JOB_TTL = 10 * 60_000;

/** A ZIP the app will not build; its message is shown as it is. */
class ZipRefusedError extends Error {}
const FOREIGN = "Only items in your own storage can be saved from the app.";

/** Jobs another (signed-out) client finished: never shown again, so never kept. */
function dropOtherClients(client: DriveClient) {
  for (const [id, entry] of running)
    if (entry.client !== client && !active(entry.job)) running.delete(id);
}

function expireLater(id: string) {
  setTimeout(() => {
    const entry = running.get(id);
    if (!entry || active(entry.job)) return;
    running.delete(id);
    publish(entry.client);
  }, FINISHED_JOB_TTL);
}

/** Start one archive for the chosen items; resolves when it is saved, failed or cancelled. */
export async function startZipDownload(
  client: DriveClient,
  items: readonly DriveItem[],
): Promise<ZipJob> {
  const id = crypto.randomUUID();
  const controller = new AbortController();
  const { signal } = controller;
  dropOtherClients(client);
  running.set(id, {
    client,
    controller,
    job: { id, name: zipFileName(items), status: "preparing", done: 0, total: 0 },
  });
  publish(client);
  // Native saves hand the archive to the OS through suite-native's staging: as for one file,
  // the bytes stay inside the signed-in storage, fit the staging cap, and one save runs at once.
  const native = process.env.NEXT_PUBLIC_SUITE_TARGET === "native";
  const limits: ZipLimits = native
    ? { maxBytes: NATIVE_SAVE_LIMIT, bytesLabel: "100 MB", ownStorage: true }
    : {};
  const own = (url: string) => isOwnStorage(url, client.storageUrl);
  let claimed = false;
  try {
    if (native) {
      if (!items.every((item) => own(item.url))) throw new ZipRefusedError(FOREIGN);
      claimed = claimNativeSave();
      if (!claimed)
        throw new ZipRefusedError("Another download is being saved. Try again when it finishes.");
    }
    let documents = 0;
    const entries = await planZip(client, items, {
      signal,
      ...limits,
      onDocument: () => {
        documents += 1;
      },
    });
    if (native && entries.some((entry) => entry.url !== undefined && !own(entry.url)))
      throw new ZipRefusedError(FOREIGN);
    if (entries.length === 0 && documents > 0)
      throw new ZipRefusedError(
        documents === 1
          ? "There's only a document in here. Download it from its own app."
          : "There are only documents in here. Download them from their own apps.",
      );
    const total = entries.filter((entry) => entry.url !== undefined).length;
    patch(id, { status: "zipping", total });
    const { blob, failed } = await buildZip(client, entries, {
      signal,
      ...limits,
      onProgress: ({ done }) => patch(id, { done }),
    });
    signal.throwIfAborted();
    // A dismissed share sheet saved nothing.
    const saved = await saveBlob(blob, zipFileName(items), "application/zip");
    patch(
      id,
      saved
        ? {
            status: "done",
            ...(failed.length ? { skipped: failed.length } : {}),
            ...(documents ? { documents } : {}),
          }
        : { status: "cancelled" },
    );
  } catch (error) {
    if (signal.aborted) patch(id, { status: "cancelled" });
    else
      patch(id, {
        status: "failed",
        error:
          error instanceof ZipLimitError || error instanceof ZipRefusedError
            ? error.message
            : "Download failed",
      });
  } finally {
    if (claimed) releaseNativeSave();
  }
  expireLater(id);
  return (running.get(id) as Running).job;
}

export function cancelZipDownload(id: string): void {
  const entry = running.get(id);
  if (entry && active(entry.job)) entry.controller.abort();
}

/** Drop this client's finished, failed and cancelled jobs. */
export function clearZipDownloads(client: DriveClient): void {
  for (const [id, entry] of running)
    if (entry.client === client && !active(entry.job)) running.delete(id);
  publish(client);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useZipDownloads(client: DriveClient): readonly ZipJob[] {
  const read = () => snapshots.get(client) ?? NONE;
  return useSyncExternalStore(subscribe, read, read);
}
