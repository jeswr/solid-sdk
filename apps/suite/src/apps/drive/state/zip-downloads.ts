// AUTHORED-BY Claude Fable 5.2
"use client";

/**
 * Bulk downloads behind the download dock (04-drive §4.12): each job walks the selection,
 * builds the ZIP file by file with progress, and can be cancelled at any point.
 */

import { useSyncExternalStore } from "react";
import { saveBlob } from "@/lib/native/save-file";
import type { DriveClient, DriveItem } from "../lib/client/client";
import { buildZip, planZip, ZipLimitError, zipFileName } from "../lib/download/zip";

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

/** Start one archive for the chosen items; resolves when it is saved, failed or cancelled. */
export async function startZipDownload(
  client: DriveClient,
  items: readonly DriveItem[],
): Promise<ZipJob> {
  const id = crypto.randomUUID();
  const controller = new AbortController();
  const { signal } = controller;
  running.set(id, {
    client,
    controller,
    job: { id, name: zipFileName(items), status: "preparing", done: 0, total: 0 },
  });
  publish(client);
  try {
    const entries = await planZip(client, items, { signal });
    const total = entries.filter((entry) => entry.url !== undefined).length;
    patch(id, { status: "zipping", total });
    const { blob, failed } = await buildZip(client, entries, {
      signal,
      onProgress: ({ done }) => patch(id, { done }),
    });
    signal.throwIfAborted();
    await saveBlob(blob, zipFileName(items), "application/zip");
    patch(id, { status: "done", ...(failed.length ? { skipped: failed.length } : {}) });
  } catch (error) {
    if (signal.aborted) patch(id, { status: "cancelled" });
    else
      patch(id, {
        status: "failed",
        error: error instanceof ZipLimitError ? error.message : "Download failed",
      });
  }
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
