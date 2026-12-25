// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6

import {
  applyMealPlanOperations,
  DAYS,
  type DeletedRecipe,
  type MealPlanOperation,
  meals,
  type PlanRecord,
  RecipeBoxFullError,
  type RecipeData,
  type RecipeListing,
  RecipePrivacyError,
  type RecipeRecord,
  type RecipeStore,
  recipeSubject,
  type SkippedRecipeEntry,
} from "@jeswr/solid-recipe";
import { StorageError } from "@jeswr/storage-client";
import { ownWrites } from "@/shell/lib/own-writes";
import type { Unsaved } from "@/shell/lib/unsaved";
import { addBack } from "../lib/meals";
import { tidyNote } from "../lib/note-draft";
import { weekDays } from "../lib/recipes";
import { type Access, isRecipePicture, isShared, type RecipeSharing } from "../lib/sharing";
import { bulkRecipes } from "./import-recipes";

export interface RecipeSnapshot {
  recipes: RecipeRecord[];
  plans: PlanRecord[];
  skipped: SkippedRecipeEntry[];
  /** "copy" shows what this device kept, while the pod can't be reached. */
  status: "loading" | "ready" | "error" | "copy";
  pending: number;
}
type Content = Pick<RecipeSnapshot, "recipes" | "plans">;
interface Operation {
  /** What this changes, for someone who has left Recipes when it fails. */
  of: Pick<Unsaved, "what" | "act">;
  /**
   * `run` for another try once Recipes has closed, on recipes read afresh. It does only what is
   * still missing and never replaces a newer change. Default: `run`.
   */
  again?: (value: Content) => Promise<Content>;
  /** Takes the result of a try made once Recipes has closed. */
  settle?: (unsaved?: Unsaved) => void;
  apply: (value: Content) => Content;
  /** What to tell the person instead of the error itself. */
  explain?: (error: unknown) => unknown;
  onFailed?: (() => void) | undefined;
  run: (value: Content) => Promise<Content>;
  onSaved?: (() => void) | undefined;
}
export interface SaveOptions {
  /** The version that was opened for editing; a new recipe when absent. */
  opened?: RecipeRecord | undefined;
  /** A picture to store in the pod with the recipe. */
  picture?: Blob | undefined;
  /** Whether the person was told that people the recipe is shared with will see the new picture. */
  sharePicture?: boolean | undefined;
  onSaved?: ((record: RecipeRecord) => void) | undefined;
  onFailed?: (() => void) | undefined;
}

export interface PutBack {
  /** Whether the people it was shared with can open it again. */
  shared: boolean;
  /** The days of the plan that it couldn't be put back into. */
  unplanned: string[];
}
/** A recipe that was just deleted. One of the two is called when the person's chance to undo ends. */
export interface RemovedRecipe {
  /** Whether other people could open it. "unknown" when the pod didn't say. */
  access: "private" | "shared" | "unknown";
  /**
   * Put it back, and into the meals it was planned for. Can be tried again.
   */
  restore(onSaved?: (back: PutBack) => void, onFailed?: () => void): void;
  /** Delete its picture too. */
  forget(): void;
}
/** A recipe was saved or deleted, but the access of its picture couldn't be brought in line. */
export class PictureAccessError extends Error {
  constructor(kept: "hidden" | "exposed") {
    super(
      kept === "hidden"
        ? "Your recipe is saved, but its new picture couldn't be shared. Open the recipe to share it."
        : "People you shared the recipe with may still be able to open its earlier picture. Check who can see it in Drive.",
    );
    this.name = "PictureAccessError";
  }
}
/** Notes that weren't saved. What was typed is still on this device. */
export class NoteNotSavedError extends Error {
  constructor(changed: boolean) {
    super(
      changed
        ? "This recipe changed somewhere else, so your note isn't saved yet. Check it and save it again."
        : "Couldn't save your note, so it's only on this device for now. Check your connection and save it again.",
    );
    this.name = "NoteNotSavedError";
  }
}
export interface NoteSave {
  /** The notes that the person saw while they wrote theirs. */
  from: string | undefined;
  /** Hears that the pod has them, also after Recipes has closed. */
  onStored?: (() => void) | undefined;
  onSaved?: (() => void) | undefined;
  onFailed?: (() => void) | undefined;
}
/**
 * Whether the pod surely didn't save. A lost answer, a server error or a failed check afterwards
 * says nothing, and neither does 412: a browser that sent a request twice hears that the second
 * was refused. The store's own version check, before anything is sent, has no status.
 */
function refused(error: unknown): boolean {
  if (error instanceof RecipePrivacyError || error instanceof RecipeBoxFullError) return true;
  if (!(error instanceof StorageError) || !["PUT", "POST"].includes(error.method)) return false;
  const { code, status } = error;
  if (status === null) return code === "precondition-failed";
  return status >= 400 && status < 500 && status !== 408 && status !== 412;
}

const overtaken = (error: unknown) =>
  error instanceof StorageError && error.code === "precondition-failed";
const changedElsewhere = (url: string) =>
  new StorageError("precondition-failed", { method: "PUT", url });
/** What the editor doesn't change: these belong to other controls, or to the save itself. */
const NOT_EDITED = new Set(["favourite", "created", "modified", "image"]);

export interface WeekChange {
  /** The week's Monday. */
  week: string;
  operations: readonly MealPlanOperation[];
}
type DishOperation = Exclude<MealPlanOperation, { op: "moveDish" }>;
/** A move as the two changes it is, since one of them can have been overtaken by a newer change. */
const inParts = (change: MealPlanOperation): DishOperation[] =>
  change.op === "moveDish"
    ? [
        { op: "addDish", recipe: change.recipe, ...change.to },
        { op: "removeDish", recipe: change.recipe, ...change.from },
      ]
    : [change];

/**
 * Recipe-specific serial queue: failed intents leave the confirmed baseline intact. Changes made
 * before `dispose` are still saved, because the person has seen them. `onBusy` is told when
 * changes begin to wait for the pod, and when none does. `onLost` is told of a change that failed
 * after `dispose`, when `onError` has nobody to tell.
 */
export function createRecipeState(
  store: RecipeStore,
  onError: (error: unknown) => void,
  onBusy: (busy: boolean) => void = () => {},
  onLost: (unsaved: Unsaved) => void = () => {},
  sharing?: RecipeSharing,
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
  const own = ownWrites();
  /** When each dish was last planned or taken off, in the order that `own` counts. */
  const lastPlanned = new Map<string, number>();
  /** What to tell someone who has left Recipes, with the way to try again. */
  function lost(op: Operation, error: unknown): Unsaved {
    const unsaved: Unsaved = { app: "Recipes", ...op.of };
    if (overtaken(error)) return { ...unsaved, changed: true };
    return {
      ...unsaved,
      detail:
        error instanceof RecipePrivacyError
          ? "We couldn't confirm that only you can see your recipes. Check who can see them in Drive, then try again."
          : undefined,
      retry: () =>
        new Promise((settle) => {
          push({
            ...op,
            settle,
            async run() {
              take(await store.list());
              return (op.again ?? op.run)(confirmed);
            },
          });
        }),
    };
  }
  async function drain() {
    while (operations.length) {
      const op = operations[0] as Operation;
      let unsaved: Unsaved | undefined;
      try {
        confirmed = await op.run(confirmed);
        if (alive) op.onSaved?.();
      } catch (error) {
        if (alive) {
          onError(op.explain ? op.explain(error) : error);
          op.onFailed?.();
        } else unsaved = lost(op, error);
      }
      if (op.settle) op.settle(unsaved);
      else if (unsaved) onLost(unsaved);
      operations.shift();
      emit();
    }
    onBusy(false);
    if (snapshot.status === "loading") void refresh();
  }
  const enqueue = (op: Operation) => {
    if (alive) push(op);
  };
  function push(op: Operation) {
    generation++;
    operations.push(op);
    emit();
    if (operations.length > 1) return;
    onBusy(true);
    void drain();
  }
  function take(data: RecipeListing) {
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
  }
  async function refresh(load: () => Promise<RecipeListing> = store.list) {
    // While a collection is added, each new recipe would ask for the whole box again.
    if (!alive || operations.length || bulk.busy()) return;
    const captured = ++generation;
    try {
      const data = await load();
      if (!alive || captured !== generation) return;
      take(data);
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
  /**
   * Delete a picture from the pod once no recipe shows it. A private copy that lingers does no
   * harm. Resolves to whether it was deleted.
   */
  async function tidyPicture(image: string | undefined, recipes: readonly RecipeRecord[]) {
    if (
      !image ||
      !store.ownsPicture(image) ||
      recipes.some(({ data }) => data.image === image) ||
      [...restorable.values()].includes(image)
    )
      return false;
    return store.removePicture(image).then(
      () => true,
      () => false,
    );
  }
  const problem = (error: unknown) => {
    if (alive) onError(error);
  };
  /**
   * A recipe with this access no longer shows the picture. Its readers lose the picture, except
   * those of other shared recipes that still show it. Resolves to whether that is certain.
   */
  async function closePicture(
    recipe: string,
    image: string | undefined,
    access: Access | undefined,
    recipes: readonly RecipeRecord[],
  ): Promise<boolean> {
    if (!sharing || !access || !isShared(access) || !isRecipePicture(recipe, image)) return true;
    const showing = recipes.filter(({ data }) => data.image === image).map(({ url }) => url);
    return sharing.withdraw(image, access, showing).then(
      () => true,
      () => false,
    );
  }
  /** Change one field that the editor leaves alone, on whatever version is current. */
  function touch(
    url: string,
    change: Partial<RecipeData>,
    {
      check,
      onStored,
      ...heard
    }: Pick<Operation, "explain" | "onSaved" | "onFailed"> &
      Pick<NoteSave, "onStored"> & {
        /** Throws when the change doesn't fit the recipe as it is by now. */
        check?: (now: RecipeData) => void;
      } = {},
  ) {
    const at = own.begin();
    const before = confirmed.recipes.find((item) => item.url === url);
    const save = async (value: Content, original: RecipeRecord, fields: Partial<RecipeData>) => {
      const saved = await store.update(original, {
        ...original.data,
        ...fields,
        modified: new Date(),
      });
      own.saved(url, fields, at);
      onStored?.();
      return {
        ...value,
        recipes: value.recipes.map((item) => (item.url === url ? saved : item)),
      };
    };
    enqueue({
      of: { what: before ? `recipe ${before.data.name}` : "recipe" },
      ...heard,
      apply: (value) => ({
        ...value,
        recipes: value.recipes.map((item) =>
          item.url === url ? { ...item, data: { ...item.data, ...change } } : item,
        ),
      }),
      async run(value) {
        const original = value.recipes.find((item) => item.url === url);
        if (!original) throw new Error("Recipe no longer exists");
        check?.(original.data);
        return save(value, original, change);
      },
      async again(value) {
        const now = value.recipes.find((item) => item.url === url);
        const fields = now && before && own.left(url, change, before.data, now.data, at);
        if (!fields) throw changedElsewhere(url);
        if (Object.keys(fields).length) return save(value, now, fields);
        onStored?.();
        return value;
      },
    });
  }
  function putBack(
    original: RecipeRecord,
    deleted: DeletedRecipe | undefined,
    access: Access | undefined,
    planned: readonly { week: string; dishes: DishOperation[] }[],
    onSaved: (back: PutBack) => void,
    onFailed: (() => void) | undefined,
  ) {
    let shared = false;
    let unplanned: string[] = [];
    /** The same access as before, for the recipe and then its picture's readers. */
    const share = async (url: string, value: Content) => {
      if (!sharing || !access || !isShared(access) || url !== original.url) return;
      const { image } = original.data;
      try {
        if (isRecipePicture(url, image)) await sharing.lend(image, access);
        await sharing.restore(url, access);
        shared = true;
      } catch {
        if (!(await closePicture(url, image, access, value.recipes)))
          problem(new PictureAccessError("exposed"));
      }
    };
    enqueue({
      of: { what: `recipe ${original.data.name}`, act: "put back" },
      onSaved: () => onSaved({ shared, unplanned }),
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
        await share(result.url, value);
        const subject = recipeSubject(result.url);
        const plans = [...value.plans];
        unplanned = [];
        for (const { week, dishes } of planned) {
          const at = plans.findIndex(({ data }) => data.name === week);
          try {
            // Its new address, if the pod didn't give it the old one.
            const back = dishes.map((dish) => ({ ...dish, recipe: subject }));
            const saved = await store.changePlan(week, back, plans[at]);
            plans.splice(at < 0 ? plans.length : at, 1, saved);
          } catch {
            // A meal that is full by now stays as it is, and so does a week that can't be saved.
            const days = weekDays(week);
            unplanned.push(...dishes.map(({ day }) => days[DAYS.indexOf(day)] as string));
          }
        }
        // The store recognises what an earlier try had already put there.
        return {
          recipes: [...value.recipes.filter(({ url }) => url !== result.url), result],
          plans,
        };
      },
    });
  }
  function changeWeeks(steps: readonly WeekChange[], onSaved?: () => void) {
    const find = (value: Content, week: string) =>
      value.plans.find((plan) => plan.data.name === week);
    const replace = (value: Content, next: PlanRecord): Content => ({
      ...value,
      plans: [...value.plans.filter((plan) => plan.data.name !== next.data.name), next],
    });
    const at = own.begin();
    const placeOf = (week: string, { day, meal, recipe }: DishOperation) =>
      `${week} ${day} ${meal} ${recipe}`;
    const save = async (value: Content, changes: readonly WeekChange[]) => {
      let now = value;
      for (const { week, operations } of changes) {
        const saved = await store.changePlan(week, operations, find(now, week));
        for (const change of operations.flatMap(inParts))
          lastPlanned.set(placeOf(week, change), at);
        now = replace(now, saved);
        // Whatever comes of the rest, this week is saved.
        confirmed = now;
      }
      return now;
    };
    enqueue({
      of: { what: "meal plan" },
      onSaved,
      apply: (value) => {
        try {
          return steps.reduce((now, { week, operations }) => {
            const plan = find(now, week);
            return replace(now, {
              url: plan?.url ?? `local:plan:${week}`,
              etag: plan?.etag ?? "",
              data: applyMealPlanOperations(plan?.data ?? { name: week }, operations),
            });
          }, value);
        } catch {
          // A meal that is full: the store refuses it too, and says so.
          return value;
        }
      },
      run: (value) => save(value, steps),
      again(value) {
        // Never undo what was planned here since then.
        const left = steps.flatMap(({ week, operations }) => {
          const changes = operations
            .flatMap(inParts)
            .filter((change) => (lastPlanned.get(placeOf(week, change)) ?? 0) <= at);
          return changes.length ? [{ week, operations: changes }] : [];
        });
        return save(value, left);
      },
    });
  }
  const bulk = bulkRecipes({
    store,
    refused,
    tidyPicture: (image, gone) =>
      tidyPicture(
        image,
        confirmed.recipes.filter(({ url }) => !gone?.has(url)),
      ),
    planned: (url) =>
      snapshot.plans.some(({ data }) => Object.values(data).flat().includes(recipeSubject(url))),
    /** Shows recipes that were saved or deleted already, in turn with the other changes. */
    show: (change) =>
      enqueue({
        of: { what: "recipes" },
        apply: (value) => ({ ...value, recipes: change(value.recipes) }),
        run: async (value) => ({ ...value, recipes: change(value.recipes) }),
      }),
    refresh: () => refresh(),
    open: () => alive,
  });
  return {
    addAll: bulk.addAll,
    removeAll: bulk.removeAll,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot: () => snapshot,
    refresh,
    save(data: RecipeData, { opened, picture, sharePicture, onSaved, onFailed }: SaveOptions = {}) {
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
      const at = own.begin();
      /** A picture that is in the pod already, so another try doesn't add it again. */
      let stored: string | undefined;
      const imageFor = async () => {
        if (!picture) return data.image;
        if (stored) return stored;
        const added = await store.addPicture(picture);
        stored = added;
        // Before the recipe points at it, so that its readers never miss a picture.
        if (opened && sharePicture && sharing && isRecipePicture(opened.url, added))
          await sharing
            .read(opened.url)
            .then((access) =>
              access && isShared(access) ? sharing.lend(added, access) : undefined,
            )
            .catch(() => problem(new PictureAccessError("hidden")));
        return stored;
      };
      const values = (from: RecipeData) => new Map<string, unknown>(Object.entries(from));
      /** The fields that the person changed, also those they emptied. */
      const changes = (from: RecipeData) => {
        const [old, now] = [values(from), values(data)];
        return Object.fromEntries(
          [...new Set([...old.keys(), ...now.keys()])]
            .filter(
              (field) =>
                !NOT_EDITED.has(field) &&
                JSON.stringify(old.get(field)) !== JSON.stringify(now.get(field)),
            )
            .map((field) => [field, now.get(field)]),
        ) as Partial<RecipeData>;
      };
      async function again(value: Content): Promise<Content> {
        // The store recognises a new recipe that an earlier try had already added.
        if (!opened) return write(value);
        const now = value.recipes.find((record) => record.url === url);
        const old = opened.data;
        const image = await imageFor();
        const change = { ...changes(old), ...(image !== old.image && { image }) };
        const fields = now && own.left(opened.url, change, old, now.data, at);
        if (!fields) {
          if (picture) await tidyPicture(image, value.recipes);
          throw changedElsewhere(opened.url);
        }
        if (!Object.keys(fields).length) return value;
        return finish(
          value,
          now,
          await store.update(now, { ...now.data, ...fields, modified: data.modified }),
        );
      }
      async function finish(
        value: Content,
        original: RecipeRecord | undefined,
        saved: RecipeRecord,
      ) {
        result = saved;
        if (opened) own.saved(opened.url, { ...changes(opened.data), image: saved.data.image }, at);
        const recipes = original
          ? value.recipes.map((record) => (record.url === url ? saved : record))
          : [...value.recipes.filter((record) => record.url !== saved.url), saved];
        const former = original?.data.image;
        if (
          former !== saved.data.image &&
          !(await tidyPicture(former, recipes)) &&
          isRecipePicture(saved.url, former)
        ) {
          const closed = await Promise.resolve(sharing?.read(saved.url)).then(
            (access) => closePicture(saved.url, former, access, recipes),
            () => false,
          );
          if (!closed) problem(new PictureAccessError("exposed"));
        }
        return { ...value, recipes };
      }
      async function write(value: Content): Promise<Content> {
        const original = value.recipes.find((record) => record.url === url);
        if (url && !original) throw new Error("Recipe no longer exists");
        if (opened && original?.etag !== opened.etag) throw changedElsewhere(opened.url);
        const image = await imageFor();
        try {
          return await finish(
            value,
            original,
            original
              ? await store.update(original, { ...edited(original.data), image })
              : await store.create({ ...data, image }),
          );
        } catch (error) {
          // Nothing points at the new picture if the recipe was refused. If it may have been
          // saved, a spare picture does no harm and a missing one would.
          if (picture && refused(error)) {
            stored = undefined;
            await tidyPicture(image, value.recipes);
          }
          throw error;
        }
      }
      enqueue({
        of: { what: `recipe ${data.name}` },
        apply,
        run: write,
        again,
        onFailed,
        onSaved: () => onSaved?.(result),
      });
    },
    favourite(url: string) {
      const record = snapshot.recipes.find((item) => item.url === url);
      if (record) touch(url, { favourite: !record.data.favourite });
    },
    /** Never replaces notes that the person hasn't seen: `from` says which they have. */
    note(url: string, note: string | undefined, { from, onFailed, ...heard }: NoteSave) {
      touch(
        url,
        { note },
        {
          ...heard,
          check: (now) => {
            if (![tidyNote(from), tidyNote(note)].includes(tidyNote(now.note)))
              throw changedElsewhere(url);
          },
          explain: (error) =>
            error instanceof RecipePrivacyError ? error : new NoteNotSavedError(overtaken(error)),
          onFailed: () => {
            onFailed?.();
            // Reads what the notes say now, once this change has left the queue.
            queueMicrotask(() => void refresh());
          },
        },
      );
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
      const dishesIn = (plan: PlanRecord) =>
        meals(plan.data).filter(({ recipe }) => recipe === recipeSubject(url));
      const clearing = (plan: PlanRecord) =>
        dishesIn(plan).map((dish) => ({ op: "removeDish" as const, ...dish }));
      const planned: { week: string; dishes: DishOperation[] }[] = [];
      let original: RecipeRecord;
      let deleted: DeletedRecipe | undefined;
      let access: Access | "unknown" | undefined;
      const shown = confirmed.recipes.find((item) => item.url === url);
      let seen = shown?.etag;
      const operation: Operation = {
        of: { what: shown ? `recipe ${shown.data.name}` : "recipe", act: "delete" },
        async again(value) {
          const now = value.recipes.find((item) => item.url === url);
          if (!now) return value;
          if (now.etag !== seen) throw changedElsewhere(url);
          return operation.run(value);
        },
        onSaved() {
          const { image } = original.data;
          let restoring = false;
          const forget = () => {
            if (restoring || !restorable.delete(forget)) return;
            // Without the list, another recipe may show the picture unseen.
            if (snapshot.status === "ready") void tidyPicture(image, confirmed.recipes);
          };
          restorable.set(forget, image);
          const unknown = access === "unknown";
          const known = access === "unknown" ? undefined : access;
          const removed: RemovedRecipe = {
            access: unknown ? "unknown" : known && isShared(known) ? "shared" : "private",
            forget,
            restore(onSaved, onFailed) {
              // Until it is back the picture stays: a restore that seems to fail may have worked.
              restoring = true;
              putBack(
                original,
                deleted,
                known,
                planned,
                (back) => {
                  restorable.delete(forget);
                  onSaved?.(back);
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
          plans: value.plans.map((plan) => ({
            ...plan,
            data: applyMealPlanOperations(plan.data, clearing(plan)),
          })),
        }),
        async run(value) {
          const found = value.recipes.find((item) => item.url === url);
          if (!found) throw new Error("Recipe no longer exists");
          original = found;
          seen = found.etag;
          planned.length = 0;
          // The rules go with the file, so they are read first.
          access = await sharing?.read(url).catch(() => "unknown" as const);
          deleted = await store.remove(original);
          const plans: PlanRecord[] = [];
          for (const plan of value.plans) {
            const changes = clearing(plan);
            if (changes.length)
              planned.push({
                week: plan.data.name,
                dishes: dishesIn(plan).map((dish) => addBack(plan.data, dish)),
              });
            // The recipe is gone whatever happens here; a plan that can't be saved shows a gap.
            plans.push(
              changes.length
                ? await store.changePlan(plan.data.name, changes, plan).catch(() => plan)
                : plan,
            );
          }
          const { image } = original.data;
          // Nobody can undo it once Recipes has closed.
          if (alive || !(await tidyPicture(image, without(value)))) {
            const readers = access === "unknown" ? undefined : access;
            const closed = await closePicture(url, image, readers, without(value));
            // One that nothing shows is deleted when the chance to undo ends.
            if (!closed && without(value).some(({ data }) => data.image === image))
              problem(new PictureAccessError("exposed"));
          }
          return { recipes: without(value), plans };
        },
      };
      enqueue(operation);
    },
    /**
     * Add, move and take off dishes of one week in a single save. They go onto the week as it is
     * stored by then, so what another device planned meanwhile stays.
     */
    changeMeals(week: string, operations: readonly MealPlanOperation[], onSaved?: () => void) {
      changeWeeks([{ week, operations }], onSaved);
    },
    /**
     * Changes to several weeks, in this order. One that can't be saved stops those after it, so a
     * dish that is planned in its new week first is never taken off both.
     */
    changeWeeks,
    dispose() {
      for (const forget of [...restorable.keys()]) forget();
      alive = false;
      generation++;
      listeners.clear();
    },
  };
}
export type RecipeState = ReturnType<typeof createRecipeState>;
