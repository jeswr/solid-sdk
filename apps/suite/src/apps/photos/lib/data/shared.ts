// AUTHORED-BY Codex GPT-6
import type { ListedResource, PhotoStorage } from "../model";

export interface Failure {
  url: string;
  error: unknown;
}
export interface Listed<T> {
  items: T[];
  failures: Failure[];
}
export function statusOf(error: unknown): number | undefined {
  return typeof error === "object" && error !== null && "status" in error
    ? Number(error.status)
    : undefined;
}
export function requireEtag(etag: string | null): string {
  if (!etag || etag.startsWith("W/"))
    throw new TypeError("A strong ETag is required to save changes");
  return etag;
}
/** The addresses of what a collection holds; see `childEntries`. */
export async function children(
  io: Pick<PhotoStorage, "root" | "list">,
  path: string,
): Promise<string[]> {
  const urls = await missingIsEmpty(() => io.list(new URL(path, io.root).href));
  return urls.filter(within(new URL(path, io.root)));
}
/** Missing collections are empty. Permission and transport failures remain errors. */
export async function childEntries(
  io: Pick<PhotoStorage, "root" | "entries">,
  path: string,
): Promise<ListedResource[]> {
  const entries = await missingIsEmpty(() => io.entries(new URL(path, io.root).href));
  const inside = within(new URL(path, io.root));
  return entries.filter(({ url }) => inside(url));
}
async function missingIsEmpty<T>(read: () => Promise<T[]>): Promise<T[]> {
  try {
    return await read();
  } catch (error) {
    if (statusOf(error) === 404) return [];
    throw error;
  }
}
/** Whether an address is a document directly or further inside this folder. */
function within(container: URL) {
  return (value: string) => {
    try {
      const url = new URL(value);
      return (
        url.origin === container.origin &&
        !url.username &&
        !url.password &&
        !url.search &&
        !url.hash &&
        url.pathname.startsWith(container.pathname) &&
        url.pathname.length > container.pathname.length &&
        !url.pathname.endsWith("/")
      );
    } catch {
      return false;
    }
  };
}
/** How many photos are changed at once: each takes several requests that follow one another. */
export const WRITES_AT_ONCE = 6;
/** Up to 32 concurrent reads, stable result order, isolated document failures. */
export async function collect<T>(
  urls: readonly string[],
  load: (url: string) => Promise<T[]>,
  limit = 32,
): Promise<Listed<T>> {
  const results: T[][] = new Array(urls.length);
  const failures: Failure[] = [];
  let cursor = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, urls.length) }, async () => {
      while (cursor < urls.length) {
        const index = cursor++;
        const url = urls[index] as string;
        try {
          results[index] = await load(url);
        } catch (error) {
          failures.push({ url, error });
          results[index] = [];
        }
      }
    }),
  );
  return { items: results.flat(), failures };
}
