// AUTHORED-BY Claude Opus 5.6
/**
 * Adding a whole collection, and taking it back. It runs beside the queue of single changes, so
 * that the box stays usable meanwhile. Every recipe is still created by the store with all of its
 * checks: only the waiting is shared, by adding a few at a time.
 */
import {
  RecipeBoxFullError,
  type RecipeData,
  RecipePrivacyError,
  type RecipeRecord,
  type RecipeStore,
} from "@jeswr/solid-recipe";
import { StorageError } from "@jeswr/storage-client";

/** How many are added at a time, as many as the store reads at once. */
export const TOGETHER = 8;
/** After this many failures in a row the pod is taken to be out of reach. */
const GIVE_UP_AFTER = TOGETHER * 2;
/** How many new recipes the box waits for before it shows them. */
const SHOW_AFTER = 25;
const LONGEST_PAUSE_MS = 30_000;

export interface NewRecipe {
  data: RecipeData;
  picture?: () => Promise<Blob>;
}
export type AddResult =
  | { status: "added"; record: RecipeRecord; withoutPicture: boolean }
  | { status: "failed"; reason: string }
  /** It was cancelled, or everything before it failed, so it was never tried. */
  | { status: "left" };
export interface AddOptions {
  signal: AbortSignal;
  onProgress?: (done: number) => void;
}

export const PRIVACY_REASON =
  "We couldn't confirm that only you can see your recipes. Check who can see them in Drive, then try again.";
function reasonOf(error: unknown): string {
  if (error instanceof RecipePrivacyError) return PRIVACY_REASON;
  const code = error instanceof StorageError ? error.code : undefined;
  if (code === "network") return "Your pod couldn't be reached.";
  if (code === "insufficient-storage") return "Your pod is full.";
  if (code === "rate-limited" || code === "server") return "Your pod was too busy.";
  if (code === "forbidden" || code === "unauthenticated") return "Your pod refused it.";
  if (error instanceof RecipeBoxFullError) return `${error.message}.`;
  if (error instanceof RangeError || code === "payload-too-large") return "It is too large.";
  return "Your pod didn't save it.";
}
/** Nothing that comes after can succeed either. */
const hopeless = (error: unknown) =>
  error instanceof RecipePrivacyError ||
  error instanceof RecipeBoxFullError ||
  (error instanceof StorageError &&
    ["insufficient-storage", "unauthenticated"].includes(error.code));

async function workers<T>(items: readonly T[], work: (item: T, index: number) => Promise<void>) {
  const queue = items.entries();
  await Promise.all(
    Array.from({ length: TOGETHER }, async () => {
      for (const [index, item] of queue) await work(item, index);
    }),
  );
}

interface Box {
  store: RecipeStore;
  /** Whether the pod surely didn't save. */
  refused(error: unknown): boolean;
  /** Deletes a picture that no recipe shows, apart from the ones that are gone. */
  tidyPicture(image: string | undefined, gone?: ReadonlySet<string>): Promise<boolean>;
  planned(url: string): boolean;
  show(change: (recipes: RecipeRecord[]) => RecipeRecord[]): void;
  refresh(): Promise<void>;
  open(): boolean;
}
export function bulkRecipes({ store, refused, tidyPicture, planned, show, refresh, open }: Box) {
  let running = 0;
  /** What an earlier try settled, so that the store recognises the same recipe the next time. */
  const tried = new WeakMap<NewRecipe, { now: Date; image?: string }>();
  async function during<T>(work: () => Promise<T>): Promise<T> {
    running++;
    try {
      return await work();
    } finally {
      running--;
      // What other devices changed meanwhile.
      if (!running) setTimeout(() => void refresh());
    }
  }
  /** Once more after a pause, when the pod asked for one. The store never adds a recipe twice. */
  async function patiently<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      if (!(error instanceof StorageError) || error.code !== "rate-limited") throw error;
      await new Promise((resolve) =>
        setTimeout(resolve, Math.min(error.retryAfterMs ?? 2_000, LONGEST_PAUSE_MS)),
      );
      return work();
    }
  }
  async function add(item: NewRecipe): Promise<AddResult> {
    const known = tried.get(item) ?? { now: new Date() };
    tried.set(item, known);
    let withoutPicture = false;
    if (!known.image && item.picture) {
      let picture: Blob | undefined;
      try {
        picture = await item.picture();
      } catch {
        // A photo that can't be opened doesn't cost the recipe.
        withoutPicture = true;
      }
      if (picture) {
        const found = picture;
        known.image = await patiently(() => store.addPicture(found));
      }
    }
    const { now, image } = known;
    const { data } = item;
    try {
      const record = await patiently(() =>
        store.create({
          ...data,
          image: image ?? data.image,
          created: data.created ?? now,
          modified: now,
        }),
      );
      return { status: "added", record, withoutPicture };
    } catch (error) {
      if (image && refused(error)) {
        delete known.image;
        await tidyPicture(image);
      }
      throw error;
    }
  }
  return {
    /** Whether a collection is being added or taken back. */
    busy: () => running > 0,
    /** Adds what it can and goes on after a failure. Resolves to what became of each. */
    addAll: (items: readonly NewRecipe[], { signal, onProgress }: AddOptions) =>
      during(async () => {
        const results: AddResult[] = items.map(() => ({ status: "left" }));
        let done = 0;
        let failures = 0;
        let stopped = false;
        let fresh: RecipeRecord[] = [];
        const flush = () => {
          const added = fresh;
          fresh = [];
          if (added.length) show((recipes) => [...recipes, ...added]);
        };
        await workers(items, async (item, index) => {
          if (stopped || signal.aborted || !open()) return;
          try {
            const result = await add(item);
            results[index] = result;
            failures = 0;
            if (result.status === "added" && fresh.push(result.record) >= SHOW_AFTER) flush();
          } catch (error) {
            results[index] = { status: "failed", reason: reasonOf(error) };
            stopped ||= hopeless(error) || ++failures >= GIVE_UP_AFTER;
          }
          onProgress?.(++done);
        });
        flush();
        return results;
      }),
    /**
     * Takes back recipes that were just added, with their photos. One that was changed or planned
     * since then stays. Resolves to how many stayed.
     */
    removeAll: (records: readonly RecipeRecord[]) =>
      during(async () => {
        const gone = new Set<string>();
        await workers(records, async (record) => {
          if (planned(record.url)) return;
          try {
            await store.remove(record);
            gone.add(record.url);
          } catch {
            // It is still in the box, where the person can see it.
          }
        });
        show((recipes) => recipes.filter(({ url }) => !gone.has(url)));
        await workers(records, async ({ url, data }) => {
          if (gone.has(url)) await tidyPicture(data.image, gone);
        });
        return records.length - gone.size;
      }),
  };
}
