// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6

import {
  DAYS,
  type Day,
  type DeletedRecipe,
  type PlanRecord,
  type RecipeData,
  type RecipeListing,
  RecipePrivacyError,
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

/** A recipe that was just deleted. One of the two is called when the person's chance to undo ends. */
export interface RemovedRecipe {
  /** Put it back, and into the days of the meal plan that are still open. Can be tried again. */
  restore(onSaved?: () => void, onFailed?: () => void): void;
  /** Delete its picture too. */
  forget(): void;
}
/**
 * Whether the pod surely didn't save. A lost answer, a server error or a failed check afterwards
 * says nothing, and neither does 412: a browser that sent a request twice hears that the second
 * was refused. The store's own version check, before anything is sent, has no status.
 */
function refused(error: unknown): boolean {
  if (error instanceof RecipePrivacyError) return true;
  if (!(error instanceof StorageError) || !["PUT", "POST"].includes(error.method)) return false;
  const { code, status } = error;
  if (status === null) return code === "precondition-failed";
  return status >= 400 && status < 500 && status !== 408 && status !== 412;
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

/**
 * Recipe-specific serial queue: failed intents leave the confirmed baseline intact. Changes made
 * before `dispose` are still saved, because the person has seen them. `onBusy` is told when
 * changes begin to wait for the pod, and when none does.
 */
export function createRecipeState(
  store: RecipeStore,
  onError: (error: unknown) => void,
  onBusy: (busy: boolean) => void = () => {},
) {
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
    while (operations.length) {
      const op = operations[0] as Operation;
      try {
        confirmed = await op.run(confirmed);
        if (alive) op.onSaved?.();
      } catch (error) {
        if (alive) {
          onError(error);
          op.onFailed?.();
        }
      }
      operations.shift();
      emit();
    }
    onBusy(false);
    if (snapshot.status === "loading") void refresh();
  }
  const enqueue = (op: Operation) => {
    if (!alive) return;
    generation++;
    operations.push(op);
    emit();
    if (operations.length > 1) return;
    onBusy(true);
    void drain();
  };
  async function refresh(load: () => Promise<RecipeListing> = store.list) {
    if (!alive || operations.length) return;
    const captured = ++generation;
    try {
      const data = await load();
      if (!alive || captured !== generation) return;
      // A file that didn't answer is still what it was; an open edit needs it to save.
      const silent = new Set(
        data.skipped.flatMap(({ url, reason }) => (reason === "unreadable" ? [url] : [])),
      );
      const kept: Content = {
        recipes: confirmed.recipes.filter(({ url }) => silent.has(url)),
        plans: confirmed.plans.filter(({ url }) => silent.has(url)),
      };
      const known = new Set([...kept.recipes, ...kept.plans].map(({ url }) => url));
      confirmed = {
        recipes: [...data.recipes, ...kept.recipes],
        plans: [...data.plans, ...kept.plans],
      };
      skipped = data.skipped.filter(({ url }) => !known.has(url));
      emit("ready");
    } catch (error) {
      if (!alive || captured !== generation) return;
      if (
        snapshot.status === "ready" &&
        error instanceof StorageError &&
        (error.retryable || error.code === "server")
      ) {
        // A pod that can't be asked cannot invalidate recipes already open on this device.
        emit("ready");
        return;
      }
      // Failed refreshes never paint data whose access may have been revoked.
      confirmed = { recipes: [], plans: [] };
      skipped = [];
      emit("error");
    }
  }
  /** The pictures of deleted recipes that can still be put back, by how to forget each. */
  const restorable = new Map<() => void, string | undefined>();
  /** Delete a picture from the pod once no recipe shows it. A copy that lingers does no harm. */
  async function tidyPicture(image: string | undefined, recipes: readonly RecipeRecord[]) {
    if (
      !image ||
      !store.ownsPicture(image) ||
      recipes.some(({ data }) => data.image === image) ||
      [...restorable.values()].includes(image)
    )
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
  function putBack(
    original: RecipeRecord,
    deleted: DeletedRecipe | undefined,
    planned: readonly { week: string; days: Day[] }[],
    onSaved: () => void,
    onFailed: (() => void) | undefined,
  ) {
    enqueue({
      onSaved,
      onFailed,
      apply: (value) => ({
        ...value,
        recipes: [
          ...value.recipes,
          { url: `local:${original.url}`, etag: "", data: original.data },
        ],
      }),
      async run(value) {
        const name = decodeURIComponent(new URL(original.url).pathname.split("/").pop() as string);
        const result = await store.create(original.data, name, deleted);
        const subject = recipeSubject(result.url);
        const plans: PlanRecord[] = [];
        for (const plan of value.plans) {
          const open = planned
            .find(({ week }) => week === plan.data.name)
            ?.days.filter((day) => !plan.data[day]);
          // A day that can't be planned again shows as open, like any other.
          plans.push(
            open?.length
              ? await store
                  .savePlan(
                    changeDays(plan.data, Object.fromEntries(open.map((day) => [day, subject]))),
                    plan,
                  )
                  .catch(() => plan)
              : plan,
          );
        }
        return { recipes: [...value.recipes, result], plans };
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
            // Nothing points at the new picture if the recipe was refused. If it may have been
            // saved, a spare picture does no harm and a missing one would.
            if (picture && refused(error)) await tidyPicture(image, value.recipes);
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
    /**
     * Delete a recipe and take it out of every meal plan. Its picture waits until the person can
     * no longer undo, or leaves Recipes.
     */
    remove(url: string, onSaved?: (removed: RemovedRecipe) => void) {
      const without = (value: Content) => value.recipes.filter((item) => item.url !== url);
      const cleared = (plan: PlanRecord): PlanRecord["data"] | undefined => {
        const days = DAYS.filter((day) => plan.data[day] === recipeSubject(url));
        return days.length
          ? changeDays(plan.data, Object.fromEntries(days.map((day) => [day, undefined])))
          : undefined;
      };
      const planned: { week: string; days: Day[] }[] = [];
      let original: RecipeRecord;
      let deleted: DeletedRecipe | undefined;
      enqueue({
        onSaved() {
          const { image } = original.data;
          let restoring = false;
          const forget = () => {
            if (restoring || !restorable.delete(forget)) return;
            // Without the list, another recipe may show the picture unseen.
            if (snapshot.status === "ready") void tidyPicture(image, confirmed.recipes);
          };
          restorable.set(forget, image);
          const removed: RemovedRecipe = {
            forget,
            restore(onSaved, onFailed) {
              // Until it is back the picture stays: a restore that seems to fail may have worked.
              restoring = true;
              putBack(
                original,
                deleted,
                planned,
                () => {
                  restorable.delete(forget);
                  onSaved?.();
                },
                onFailed,
              );
            },
          };
          if (onSaved) onSaved(removed);
          else forget();
        },
        apply: (value) => ({
          ...value,
          recipes: without(value),
          plans: value.plans.map((plan) => ({ ...plan, data: cleared(plan) ?? plan.data })),
        }),
        async run(value) {
          const found = value.recipes.find((item) => item.url === url);
          if (!found) throw new Error("Recipe no longer exists");
          original = found;
          deleted = await store.remove(original);
          const plans: PlanRecord[] = [];
          for (const plan of value.plans) {
            const changes = cleared(plan);
            if (changes)
              planned.push({
                week: plan.data.name,
                days: DAYS.filter((day) => plan.data[day] === recipeSubject(url)),
              });
            // The recipe is gone whatever happens here; a plan that can't be saved shows a gap.
            plans.push(changes ? await store.savePlan(changes, plan).catch(() => plan) : plan);
          }
          // Nobody can undo it once Recipes has closed.
          if (!alive) await tidyPicture(original.data.image, without(value));
          return { recipes: without(value), plans };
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
      for (const forget of [...restorable.keys()]) forget();
      alive = false;
      generation++;
      listeners.clear();
    },
  };
}
export type RecipeState = ReturnType<typeof createRecipeState>;
