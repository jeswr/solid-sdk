// AUTHORED-BY Claude Opus 5.6
/**
 * "Recently deleted" for an app that keeps one RDF document per item in one private folder.
 * A deleted item is copied, unchanged and still about its original address, to
 * `<folder>/.trash/` with a PROV record of when it was deleted, and only then deleted.
 */
import type { StorageClient } from "@jeswr/storage-client";
import type { DatasetCore } from "@rdfjs/types";

export const BIN_DAYS = 30;

export interface BinItem<T> {
  /** The document in the bin. */
  url: string;
  etag: string;
  /** Where the item lived, and is restored to. */
  original: string;
  deletedAt: Date;
  data: T;
}
export interface BinOptions<T> {
  storage: StorageClient;
  /** The app's own folder, such as `https://pod.example/journal/`. */
  folder: string;
  /** Creates the bin folder if needed and proves it is its owner's alone; throws otherwise. */
  secure: (binFolder: string, created: boolean) => Promise<void>;
  /** Reads the item at its original address from the document; undefined if it isn't one. */
  parse: (original: string, dataset: DatasetCore) => T | undefined;
}
export interface Bin<T> {
  readonly folder: string;
  /** Moves a document here: copy first, delete second. `etag` is the version the person deleted.
   * Throws, with the original left in place, when any step before the deletion fails. */
  put(item: { url: string; etag: string }): Promise<void>;
  /** The newest deletion first. A missing bin is an empty one. */
  list(): Promise<{ items: BinItem<T>[]; unreadable: number }>;
  /** Puts the item back and returns its address: the original one when it is free. */
  restore(item: BinItem<T>): Promise<string>;
  /** Deletes for good. One that is already gone counts as deleted. */
  remove(item: BinItem<T>): Promise<void>;
}
export declare function createBin<T>(options: BinOptions<T>): Bin<T>;
export declare function isExpired(item: { deletedAt: Date }, now?: number): boolean;
/** Whole days left before the item is deleted for good, never below 0. */
export declare function daysLeft(item: { deletedAt: Date }, now?: number): number;
