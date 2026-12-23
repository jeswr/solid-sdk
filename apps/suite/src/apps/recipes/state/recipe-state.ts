// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6

import {
  DAYS,
  type Day,
  type PlanRecord,
  type RecipeData,
  type RecipeListing,
  type RecipeRecord,
  type RecipeStore,
  recipeSubject,
  type SkippedRecipeEntry,
} from "@jeswr/solid-recipe";
import { StorageError } from "@jeswr/storage-client";

export interface RecipeSnapshot {
  recipes: RecipeRecord[];
  plans: PlanRecord[];
  skipped: SkippedRecipeEntry[];
  status: "loading" | "ready" | "error";
  pending: number;
}
type Content = Pick<RecipeSnapshot, "recipes" | "plans">;
interface Operation {
  apply: (value: Content) => Content;
  onFailed?: (() => void) | undefined;
  run: (value: Content) => Promise<Content>;
  onSaved?: (() => void) | undefined;
}
/** Changes to some days of a week: a recipe subject, or undefined to clear the day. */
export type DayChanges = Partial<Record<Day, string | undefined>>;
export interface SaveOptions {
  /** The version that was opened for editing; a new recipe when absent. */
  opened?: RecipeRecord | undefined;
  /** A picture to store in the pod with the recipe. */
  picture?: Blob | undefined;
  onSaved?: ((record: RecipeRecord) => void) | undefined;
  onFailed?: (() => void) | undefined;
}

/** A week with some days changed. A cleared day is left out, not kept as an empty value. */
function changeDays(plan: PlanRecord["data"], changes: DayChanges): PlanRecord["data"] {
  const next = { ...plan };
  for (const day of DAYS) {
    if (!(day in changes)) continue;
    const subject = changes[day];
    if (subject === undefined) delete next[day];
    else next[day] = subject;
  }
  return next;
}

/** Recipe-specific serial queue: failed intents leave the confirmed baseline intact. */
export function createRecipeState(store: RecipeStore, onError: (error: unknown) => void) {
  let confirmed: Content = { recipes: [], plans: [] };
  let skipped: SkippedRecipeEntry[] = [];
  let snapshot: RecipeSnapshot = { ...confirmed, skipped, status: "loading", pending: 0 };
  const listeners = new Set<() => void>();
  const operations: Operation[] = [];
  let generation = 0;
  let alive = true;
  const emit = (status: RecipeSnapshot["status"] = snapshot.status) => {
    if (!alive) return;
    snapshot = {
      ...operations.reduce((value, op) => op.apply(value), confirmed),
      skipped,
      status,
      pending: operations.length,
    };
    for (const listener of listeners) listener();
  };
  async function drain() {
    while (operations.length && alive) {
      const op = operations[0] as Operation;
      try {
        const next = await op.run(confirmed);
        if (alive) {
          confirmed = next;
          op.onSaved?.();
        }
      } catch (error) {
        if (alive) {
          onError(error);
          op.onFailed?.();
        }
      }
      operations.shift();
      emit();
    }
    if (snapshot.status === "loading") void refresh();
  }
  const enqueue = (op: Operation) => {
    if (!alive) return;
    generation++;
    operations.push(op);
    emit();
    if (operations.length === 1) void drain();
  };
  async function refresh(load: () => Promise<RecipeListing> = store.list) {
    if (!alive || operations.length) return;
    const captured = ++generation;
    try {
      const data = await load();
      if (!alive || captured !== generation) return;
      confirmed = data;
      skipped = data.skipped;
      emit("ready");
    } catch (error) {
      if (!alive || captured !== generation) return;
      if (
        snapshot.status === "ready" &&
        error instanceof StorageError &&
        error.code === "network"
      ) {
        // A disconnected pod cannot invalidate recipes already open on this device.
        emit("ready");
        return;
      }
      // Failed refreshes never paint data whose access may have been revoked.
      confirmed = { recipes: [], plans: [] };
      skipped = [];
      emit("error");
    }
  }
  /** Delete a picture from the pod once no recipe shows it. A copy that lingers does no harm. */
  async function tidyPicture(image: string | undefined, recipes: readonly RecipeRecord[]) {
    if (!image || !store.ownsPicture(image) || recipes.some(({ data }) => data.image === image))
      return;
    await store.removePicture(image).catch(() => {});
  }
  /** Change one field that the editor leaves alone, on whatever version is current. */
  function touch(url: string, change: Partial<RecipeData>) {
    enqueue({
      apply: (value) => ({
        ...value,
        recipes: value.recipes.map((item) =>
          item.url === url ? { ...item, data: { ...item.data, ...change } } : item,
        ),
      }),
      async run(value) {
        const original = value.recipes.find((item) => item.url === url);
        if (!original) throw new Error("Recipe no longer exists");
        const saved = await store.update(original, {
          ...original.data,
          ...change,
          modified: new Date(),
        });
        return {
          ...value,
          recipes: value.recipes.map((item) => (item.url === url ? saved : item)),
        };
      },
    });
  }
  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot: () => snapshot,
    refresh,
    save(data: RecipeData, { opened, picture, onSaved, onFailed }: SaveOptions = {}) {
      const url = opened?.url;
      const temporary = `local:${crypto.randomUUID()}`;
      // These fields have separate owners; the editor does not modify them.
      const edited = (original: RecipeData): RecipeData => ({
        ...data,
        favourite: original.favourite,
        created: original.created,
      });
      const apply = (value: Content): Content => ({
        ...value,
        recipes: url
          ? value.recipes.map((record) =>
              record.url === url && record.etag === opened?.etag
                ? { ...record, data: edited(record.data) }
                : record,
            )
          : [...value.recipes, { url: temporary, etag: "", data }],
      });
      let result: RecipeRecord;
      enqueue({
        apply,
        onFailed,
        onSaved: () => onSaved?.(result),
        async run(value) {
          const original = value.recipes.find((record) => record.url === url);
          if (url && !original) throw new Error("Recipe no longer exists");
          if (opened && original?.etag !== opened.etag)
            throw new StorageError("precondition-failed", { method: "PUT", url: opened.url });
          const image = picture ? await store.addPicture(picture) : data.image;
          try {
            result = original
              ? await store.update(original, { ...edited(original.data), image })
              : await store.create({ ...data, image });
          } catch (error) {
            // Nothing points at the new picture, so it should not stay behind.
            if (picture) await tidyPicture(image, value.recipes);
            throw error;
          }
          const recipes = original
            ? value.recipes.map((record) => (record.url === url ? result : record))
            : [...value.recipes, result];
          await tidyPicture(original?.data.image, recipes);
          return { ...value, recipes };
        },
      });
    },
    favourite(url: string) {
      const record = snapshot.recipes.find((item) => item.url === url);
      if (record) touch(url, { favourite: !record.data.favourite });
    },
    rate(url: string, rating: number | undefined) {
      touch(url, { rating });
    },
    /** Delete a recipe, take it out of every meal plan and remove its picture. */
    remove(url: string, onSaved?: () => void) {
      const without = (value: Content) => value.recipes.filter((item) => item.url !== url);
      const cleared = (plan: PlanRecord): PlanRecord["data"] | undefined => {
        const days = DAYS.filter((day) => plan.data[day] === recipeSubject(url));
        return days.length
          ? changeDays(plan.data, Object.fromEntries(days.map((day) => [day, undefined])))
          : undefined;
      };
      enqueue({
        onSaved,
        apply: (value) => ({
          ...value,
          recipes: without(value),
          plans: value.plans.map((plan) => ({ ...plan, data: cleared(plan) ?? plan.data })),
        }),
        async run(value) {
          const original = value.recipes.find((item) => item.url === url);
          if (!original) throw new Error("Recipe no longer exists");
          await store.remove(original);
          const plans: PlanRecord[] = [];
          for (const plan of value.plans) {
            const changes = cleared(plan);
            // The recipe is gone whatever happens here; a plan that can't be saved shows a gap.
            plans.push(changes ? await store.savePlan(changes, plan).catch(() => plan) : plan);
          }
          const recipes = without(value);
          await tidyPicture(original.data.image, recipes);
          return { recipes, plans };
        },
      });
    },
    /** Set, clear, move or swap days of one week in a single save. */
    arrange(week: string, changes: DayChanges, onSaved?: () => void) {
      const patch = (plan?: PlanRecord): PlanRecord => ({
        url: plan?.url ?? `local:plan:${week}`,
        etag: plan?.etag ?? "",
        data: changeDays({ ...plan?.data, name: week }, changes),
      });
      const replace = (value: Content, next: PlanRecord): Content => ({
        ...value,
        plans: [...value.plans.filter((plan) => plan.data.name !== week), next],
      });
      const find = (value: Content) => value.plans.find((plan) => plan.data.name === week);
      enqueue({
        onSaved,
        apply: (value) => replace(value, patch(find(value))),
        async run(value) {
          const previous = find(value);
          return replace(value, await store.savePlan(patch(previous).data, previous));
        },
      });
    },
    dispose() {
      alive = false;
      generation++;
      listeners.clear();
    },
  };
}
export type RecipeState = ReturnType<typeof createRecipeState>;
