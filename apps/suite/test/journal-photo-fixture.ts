// AUTHORED-BY GPT-6.3 Astra
import { locks } from "node:worker_threads";
import { entryEntity, type JournalEntry } from "@jeswr/solid-journal";
import { Container, Resource } from "@solid/object";
import { DataFactory, Store } from "n3";
import { vi } from "vitest";
import type { DeletedEntry } from "../src/apps/journal/state/bin-store";

export const root = "https://pod.example/";
export const folder = `${root}journal/`;
export const photo = `${folder}00000000-0000-4000-8000-000000000000.png`;
const bin = `${folder}.trash/`;

/** Use the real Web Locks queue here. The Suite's exclusive-only double has no pending readers. */
export function photoLocks() {
  Object.defineProperty(navigator, "locks", { configurable: true, value: locks });
}
export const photoHead = {
  kind: "resource",
  status: 200,
  url: photo,
  metadataUrl: null,
  links: new Map(),
  lastModified: new Date(0),
  etag: '"p"' as string | null,
  contentType: "image/png" as string | null,
};

/** Both views of membership and fresh validators for every entry, including restored ones. */
export function photoPod(state: {
  items: DeletedEntry[];
  entries: JournalEntry[];
  files: string[];
}) {
  const members = (url: string) => {
    if (url === root) return [folder];
    if (url === bin) return state.items.map((item) => item.url);
    return [...new Set([bin, ...state.files, ...state.entries.map((entry) => entry.url)])];
  };
  const document = (url: string) =>
    [...state.entries, ...state.items].find((item) => item.url === url);
  return {
    root,
    async *listAll(address: string) {
      for (const url of members(address))
        yield { url, kind: url.endsWith("/") ? "container" : "resource" };
    },
    head: vi.fn(async (url: string) => ({
      ...photoHead,
      url,
      etag: document(url)?.etag ?? photoHead.etag,
    })),
    async readRdf(url: string) {
      const record = document(url);
      if (record) {
        const entry = "data" in record ? record.data : record;
        return { url, etag: record.etag, dataset: entryEntity.build(entry.url, entry) };
      }
      const dataset = new Store();
      const container = new Container(url, dataset, DataFactory);
      for (const id of members(url)) container.contains.add(new Resource(id, dataset, DataFactory));
      return { url, dataset, etag: '"folder"' };
    },
  };
}

/** Simulates a pod which has upload receipts and can refuse a release at commit time.
 * Ordinary StorageClient instances do not offer this operation. */
export function photoCleanup(
  storage: { delete(url: string, options: { ifMatch: string }): Promise<unknown> },
  originalVersion = (_url: string): string | null => photoHead.etag,
) {
  return {
    originalVersion,
    deleteIfUnused: vi.fn(async (url: string, etag: string): Promise<boolean> => {
      await storage.delete(url, { ifMatch: etag });
      return true;
    }),
  };
}
