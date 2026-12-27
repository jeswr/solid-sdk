// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { defineModel } from "@jeswr/model-runtime";
import {
  checkOwnerOnly,
  createOwnerOnlyDestinationVerifier,
  createOwnerOnlySweep,
  type OwnerOnlyReason,
  type OwnerOnlySweep,
} from "@jeswr/pod-access";
import { createTypeIndex } from "@jeswr/pod-type-index";
import {
  createPodClient,
  isAuxiliaryResource,
  type StorageClient,
  StorageError,
  type WriteResult,
} from "@jeswr/storage-client";
import { createSolidBackend } from "@jeswr/storage-client/solid";
import model, { entities, nodes } from "./generated/model.js";
import { normalizeWeek } from "./meal-plan.js";
import {
  applyMealPlanOperations,
  dishesOf,
  MAX_DISHES,
  type MealPlanOperation,
  SLOTS,
  sameDishes,
  setDishes,
} from "./meals.js";
import {
  fromGenerated,
  MEAL_PLAN_CLASS,
  type MealPlanData,
  parseMealPlan,
  parseRecipe,
  RECIPE_CLASS,
  type RecipeData,
  recipeSubject,
  serializeMealPlan,
  serializeRecipe,
  toGenerated,
  validateRecipe,
} from "./model.js";
import {
  changeStoredList,
  parseShoppingList,
  readableList,
  SHOPPING_LIST_CLASS,
  type ShoppingListData,
  type ShoppingListOperation,
  serializeShoppingList,
  storedList,
} from "./shopping-record.js";

export interface RecipeRecord {
  url: string;
  etag: string | null;
  data: RecipeData;
}
export interface PlanRecord {
  url: string;
  etag: string | null;
  data: MealPlanData;
}
export interface SkippedRecipeEntry {
  url: string;
  reason: "unreadable" | "invalid-data";
}
export interface RecipeListing {
  recipes: RecipeRecord[];
  plans: PlanRecord[];
  skipped: SkippedRecipeEntry[];
}
export interface RecipeStore {
  container: string;
  registrationError?: unknown;
  /** Settles, never rejects, once `registrationError` is final. */
  registration?: Promise<void>;
  list(): Promise<RecipeListing>;
  /** `original` puts a deleted recipe back as it was, if the pod gives it its old address. */
  create(data: RecipeData, name?: string, original?: DeletedRecipe): Promise<RecipeRecord>;
  /**
   * Change a recipe. Its folder must be owner-only. The recipe itself may be open to the readers
   * its owner gave it by sharing that one file; any other access is refused.
   */
  update(record: RecipeRecord, data: RecipeData): Promise<RecipeRecord>;
  savePlan(data: MealPlanData, previous?: PlanRecord): Promise<PlanRecord>;
  /**
   * Change some dishes of the week that starts on `week`, a Monday such as "2026-12-21". The
   * changes go onto the plan as it is stored now, so two devices can change one week. Pass the
   * week's record if there is one: older plans can be elsewhere.
   */
  changePlan(
    week: string,
    operations: readonly MealPlanOperation[],
    known?: Pick<PlanRecord, "url">,
  ): Promise<PlanRecord>;
  /** Where the shopping list is, or will be. Undefined if this pod can't keep one. */
  shoppingListUrl?: string;
  /** The list, which is empty until something is on it. */
  readShoppingList(): Promise<ShoppingListData>;
  /** Apply all the changes, or none. A callback gets the actual prior list on each
   * attempt, including after a conflict. Only its last result counts on success. */
  changeShoppingList(
    operations:
      | readonly ShoppingListOperation[]
      | ((before: ShoppingListData) => readonly ShoppingListOperation[]),
  ): Promise<ShoppingListData>;
  /** Delete the version that was read. A recipe that is already gone counts as deleted. */
  remove(record: RecipeRecord): Promise<DeletedRecipe | undefined>;
  /** Whether a recipe's picture is in this pod, so that showing it contacts nobody else. */
  ownsPicture(url: string): boolean;
  /** Store a picture privately beside the recipes and return its address. */
  addPicture(picture: Blob): Promise<string>;
  readPicture(url: string): Promise<Blob>;
  /** Delete a picture that this store added. Any other address is left alone. */
  removePicture(url: string): Promise<void>;
}

/** A deleted recipe's document, which can hold more than this package understands. */
export interface DeletedRecipe {
  url: string;
  body: string;
}

export class RecipePrivacyError extends Error {
  constructor() {
    super("Recipes couldn't verify owner-only access on this pod. Nothing was saved.");
    this.name = "RecipePrivacyError";
  }
}

// Keep the existing unprefixed Turtle representation for edited, potentially mixed graphs.
function recipeUpdateModel() {
  const recipe = defineModel({ ...model.manifest, prefixes: {} }).entities.Recipe;
  if (!recipe) throw new Error("Generated model is missing the Recipe entity");
  return recipe;
}
const updateModel = recipeUpdateModel();
const MAX_DOCUMENT_BYTES = 1_048_576;
function boundedDocument(body: string): string {
  if (new TextEncoder().encode(body).byteLength > MAX_DOCUMENT_BYTES)
    throw new RangeError("Recipe, meal plan or shopping list exceeds the 1 MiB limit");
  return body;
}
const MAX_PICTURE_BYTES = 10 * 1_048_576;
/** Formats that every browser decodes as an image and none treats as a document. */
const PICTURE_TYPES = new Map([
  ["image/webp", "webp"],
  ["image/jpeg", "jpg"],
  ["image/png", "png"],
  ["image/gif", "gif"],
  ["image/avif", "avif"],
]);
const PICTURES = "https://jeswr.org/ns/recipe#PictureCollection";
const SHOPPING = "https://jeswr.org/ns/recipe#ShoppingCollection";
/** How often a change is applied again after another device saved first. */
const CHANGE_ATTEMPTS = 6;
/** Most documents this adds to a recipe box: recipes, meal plans and any others. */
export const MAX_BOX_DOCUMENTS = 2000;
/** Most it can list. Other devices, other apps and saves whose answer was lost can pass the number
 * above, and a box that didn't open could never be made smaller. */
export const MAX_LISTED_DOCUMENTS = 2500;
/** One more document and the box couldn't be listed again. Nothing was saved. */
export class RecipeBoxFullError extends RangeError {
  constructor() {
    super(
      `Your recipe box is full: it holds ${MAX_BOX_DOCUMENTS.toLocaleString("en")} recipes and weekly plans. Delete some recipes first`,
    );
    this.name = "RecipeBoxFullError";
  }
}
const MAX_LIST_BYTES = 4_000_000;
const READ_TIMEOUT_MS = 10_000;
const READ_CONCURRENCY = 8;
const CHECK_URL = "https://recipe.invalid/check";

function missing(error: unknown): boolean {
  return error instanceof StorageError && error.code === "not-found";
}
function conflict(error: unknown): boolean {
  return error instanceof StorageError && ["conflict", "precondition-failed"].includes(error.code);
}
function strong(etag: string | null): etag is string {
  return etag !== null && /^"[\x21\x23-\x7e\x80-\xff]*"$/.test(etag);
}
function validator(etag: string | null): string {
  if (!strong(etag)) throw new Error("Your pod did not provide a safe version for this recipe");
  return etag;
}
function receipt(result: WriteResult): string | null {
  return result.etagSource === "response" ? result.etag : null;
}
function stale(url: string) {
  return new StorageError("precondition-failed", { method: "PUT", url });
}
async function requirePrivate(
  storage: StorageClient,
  url: string,
  ownerWebId?: string,
  sweep?: OwnerOnlySweep,
) {
  if (!ownerWebId) throw new RecipePrivacyError();
  const access = await checkOwnerOnly({ storage, url, ownerWebId, sweep }).catch(() => null);
  if (!access?.private) throw new RecipePrivacyError();
}
/**
 * Whether access to one file is what sharing that file gives: a named person or group who can't
 * pass it on, or the public, reading.
 */
function givenBySharing({ reason, subject, modes }: OwnerOnlyReason): boolean {
  if (reason !== "non-owner" || !modes.length) return false;
  if (subject === "public") return modes.every((mode) => mode === "read");
  return (subject === "agent" || subject === "group") && !modes.includes("control");
}
/**
 * Before a recipe that exists is changed. Its folder was just found owner-only, with everything
 * it passes on, so any other access comes from the file's own rules. Only someone with control of
 * the file can write those, and nobody but the owner may have it.
 */
async function requirePrivateOrShared(storage: StorageClient, url: string, ownerWebId: string) {
  const access = await checkOwnerOnly({ storage, url, ownerWebId }).catch(() => null);
  if (access?.private) return;
  if (!access?.reasons.length || !access.reasons.every(givenBySharing))
    throw new RecipePrivacyError();
}

function safeDocument(storage: StorageClient, url: string): boolean {
  return (
    URL.canParse(url) &&
    new URL(url).href === url &&
    !url.includes("?") &&
    !url.includes("#") &&
    storage.isWithinStorage(url) &&
    !isAuxiliaryResource(url)
  );
}
async function checkResource(storage: StorageClient, url: string, parents: string[]) {
  const invalid = () => new StorageError("scope", { method: "PUT", url });
  if (!safeDocument(storage, url) || parents.includes(url)) throw invalid();
  // Solid membership follows the path. LWS requires the fresh, server-advertised parent.
  if (storage.protocol === "solid" && !parents.includes((await storage.parentOf(url)) ?? ""))
    throw invalid();
  const head = await storage.head(url, {
    revalidate: true,
    signal: AbortSignal.timeout(READ_TIMEOUT_MS),
  });
  if (
    head.url !== url ||
    head.kind !== "resource" ||
    !head.parent ||
    !parents.includes(head.parent)
  )
    throw invalid();
  const parent = await storage.head(head.parent, {
    revalidate: true,
    signal: AbortSignal.timeout(READ_TIMEOUT_MS),
  });
  if (
    parent.url !== head.parent ||
    parent.kind !== "container" ||
    isAuxiliaryResource(url, head, parent)
  )
    throw invalid();
  return head.parent;
}

function updateRecipeDataset(
  current: Awaited<ReturnType<StorageClient["readRdf"]>>,
  data: RecipeData,
): RecipeData {
  const { url, dataset } = current;
  const original = fromGenerated(entities.Recipe.parse(url, dataset));
  if (!original) throw new Error("Couldn't read the recipe to update");
  for (const quad of dataset) {
    if (quad.graph.termType !== "DefaultGraph")
      throw new StorageError("not-rdf", { method: "PUT", url });
  }

  validateRecipe(data);
  const before = entities.Recipe.build(url, toGenerated(original));
  const after = entities.Recipe.build(url, toGenerated(data));
  const nested = Object.values(nodes.Recipe)
    .filter((node) => node.fragment !== "it")
    .map((node) => node.subject(url));
  const changed = new Set<string>();
  // Use the generated graph to identify the predicates owned by the changed fields.
  // The source dataset keeps all other statements, including other subjects and annotations.
  for (const quad of [...before.difference(after), ...after.difference(before)]) {
    if (quad.predicate.value === "http://www.w3.org/1999/02/22-rdf-syntax-ns#type") {
      if (after.has(quad)) dataset.add(quad);
      continue;
    }
    const key = JSON.stringify([quad.subject.value, quad.predicate.value]);
    if (changed.has(key)) continue;
    changed.add(key);
    const values = after.match(quad.subject, quad.predicate, null, quad.graph);
    const existing = dataset.match(quad.subject, quad.predicate, null, quad.graph);
    if (quad.object.termType === "NamedNode" && nested.includes(quad.object.value)) {
      // Keep a link when clearing the modeled value: the node can have other properties.
      if (values.size === 0) continue;
      for (const value of existing) {
        if (!values.has(value)) throw stale(url);
      }
    }
    for (const value of existing) dataset.delete(value);
    for (const value of values) dataset.add(value);
  }
  const expected = fromGenerated(entities.Recipe.parse(url, after));
  const parsed = fromGenerated(entities.Recipe.parse(url, dataset));
  if (!expected || !parsed) throw stale(url);
  // An externally linked composite may use noncanonical node IDs. Refuse a change
  // that didn't reach its intended field, rather than silently rewriting that link.
  for (const field of Object.keys({ ...original, ...expected }) as (keyof RecipeData)[]) {
    if (
      JSON.stringify(expected[field]) !== JSON.stringify(original[field]) &&
      JSON.stringify(expected[field]) !== JSON.stringify(parsed[field])
    )
      throw stale(url);
  }
  return parsed;
}

async function pictureFrom(storage: StorageClient, url: string): Promise<Blob> {
  const result = await storage.read(url, {
    accept: "image/*",
    maxBytes: MAX_PICTURE_BYTES,
    signal: AbortSignal.timeout(READ_TIMEOUT_MS),
  });
  const type = (result.contentType ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
  if (!PICTURE_TYPES.has(type)) {
    await result.body?.cancel();
    throw new StorageError("unsupported", { method: "GET", url });
  }
  return new Blob([await result.blob()], { type });
}
/** Reads one file in someone else's pod: no redirects, a size limit and a time limit. */
const elsewhere = (fetch: typeof globalThis.fetch, url: string) =>
  createSolidBackend({ fetch, root: new URL(".", url).href });
/**
 * A recipe that someone else shared, or undefined when the file holds none. `fetch` decides
 * whether the reader is identified. Refusals reject with a `StorageError` that has the status.
 */
export async function readSharedRecipe(
  fetch: typeof globalThis.fetch,
  url: string,
): Promise<RecipeData | undefined> {
  const result = await elsewhere(fetch, url).read(url, {
    accept: "text/turtle",
    maxBytes: MAX_DOCUMENT_BYTES,
    signal: AbortSignal.timeout(READ_TIMEOUT_MS),
  });
  const body = await result.text();
  // What can't be parsed holds no recipe either.
  return parseRecipe(url, body, result.contentType ?? "text/turtle").catch(() => undefined);
}
/** The picture of a recipe that someone else shared. */
export const readSharedPicture = (fetch: typeof globalThis.fetch, url: string): Promise<Blob> =>
  pictureFrom(elsewhere(fetch, url), url);

/** Shared pod I/O stays in the model package. Supply the owner WebID to enable writes. */
export function recipeStore(
  storage: StorageClient,
  container: string,
  planContainer = container,
  ownerWebId?: string,
): RecipeStore {
  let knownRecipes = new Set<string>();
  let recipeVersion = 0;
  const reservations = new Map<
    string,
    { url: string; etag: string | null; attemptedBody?: string }
  >();
  async function read(url: string, signal = AbortSignal.timeout(READ_TIMEOUT_MS)) {
    const result = await storage.read(url, {
      accept: "text/turtle",
      maxBytes: MAX_DOCUMENT_BYTES,
      signal,
    });
    return {
      body: await result.text(),
      contentType: result.contentType ?? "text/turtle",
      etag: result.etag,
    };
  }
  /** One listed document. Rejects only for a failure that must end the whole listing. */
  async function readListed(
    url: string,
  ): Promise<{ recipe?: RecipeRecord; plan?: PlanRecord; skip?: SkippedRecipeEntry }> {
    const signal = AbortSignal.timeout(READ_TIMEOUT_MS);
    let current: Awaited<ReturnType<typeof read>>;
    try {
      current = await read(url, signal);
    } catch (error) {
      if (missing(error)) return {};
      if (
        error instanceof StorageError &&
        ((signal.aborted && error.code === "network") ||
          ["not-rdf", "invalid-response", "unsupported", "payload-too-large"].includes(error.code))
      )
        return { skip: { url, reason: "unreadable" } };
      throw error;
    }
    const { body, contentType, etag } = current;
    try {
      const recipe = await parseRecipe(url, body, contentType);
      if (recipe) return { recipe: { url, etag, data: recipe } };
      const plan = await parseMealPlan(url, body, contentType);
      if (plan) return { plan: { url, etag, data: plan } };
    } catch {
      // Reported below, like a document that holds neither.
    }
    return { skip: { url, reason: "invalid-data" } };
  }
  async function savedVersion(url: string, written: WriteResult, body: string) {
    const etag = receipt(written);
    if (strong(etag)) return etag;
    // A GET can supply a version when it returns the exact acknowledged representation.
    const observed = await read(url).catch(() => undefined);
    return observed?.body === body ? observed.etag : etag;
  }
  async function checkWrite(url: string, parents: string[]) {
    const parent = await checkResource(storage, url, parents);
    await requirePrivate(storage, parent, ownerWebId);
    await requirePrivate(storage, url, ownerWebId);
  }
  const folders = new Map<string, string>();
  /** A folder inside the recipes folder, so that it shares its access. */
  async function innerFolder(name: string, marker: string, create: boolean) {
    const known = folders.get(name);
    if (known) return known;
    const conventional = new URL(`${name}/`, container).href;
    const verified = async (url: string) => {
      const head = await storage.head(url, { revalidate: true });
      if (head.url !== url || head.kind !== "container" || head.parent !== container)
        throw new StorageError("scope", { method: "PUT", url });
      folders.set(name, url);
      return url;
    };
    if (storage.protocol === "solid") {
      try {
        return await verified(conventional);
      } catch (error) {
        if (!missing(error)) throw error;
      }
    } else {
      for await (const entry of storage.listAll(container, { maxBytes: MAX_LIST_BYTES }))
        if (entry.kind === "container" && entry.types.includes(marker)) return verified(entry.url);
    }
    if (!create) return undefined;
    try {
      const { url } = await storage.create(container, null, {
        name,
        kind: "container",
        links: [{ rel: "type", target: marker }],
      });
      folders.set(name, url);
      return url;
    } catch (error) {
      // Another tab made it first.
      if (storage.protocol !== "solid" || !conflict(error)) throw error;
      return verified(conventional);
    }
  }
  const pictureContainer = (create: boolean) => innerFolder("pictures", PICTURES, create);
  /**
   * Make an empty file at an exact address, unless it is there. Solid supports create-if-absent.
   * Every writer can recover the empty file, and only one save can succeed with its first version.
   */
  async function reserve(folder: string, url: string, type?: string) {
    const parent = await storage.head(folder, { revalidate: true });
    if (!safeDocument(storage, url) || isAuxiliaryResource(url, parent))
      throw new StorageError("scope", { method: "PUT", url });
    try {
      const created = await storage.create(folder, null, {
        exactUrl: url,
        contentType: "text/turtle",
        ...(type && { links: [{ rel: "type", target: type }] }),
      });
      if (created.url !== url) throw new StorageError("invalid-response", { method: "PUT", url });
    } catch (error) {
      if (!conflict(error)) throw error;
    }
  }
  async function reservePlan(name: string): Promise<string> {
    await requirePrivate(storage, planContainer, ownerWebId);
    if (storage.protocol !== "solid")
      throw new Error("This pod does not support reserving one meal plan per week");
    const file = `week-${encodeURIComponent(name)}.ttl`;
    const url = new URL(encodeURIComponent(file), planContainer).href;
    // One that another device made meanwhile, or an earlier try, has its place already.
    const release = held.has(url) ? undefined : claimPlace();
    try {
      await reserve(planContainer, url);
    } finally {
      release?.();
    }
    noteChange(url, true);
    return url;
  }
  async function writePlan(url: string, ifMatch: string, plan: MealPlanData): Promise<PlanRecord> {
    const body = boundedDocument(await serializeMealPlan(url, plan));
    const data = await parseMealPlan(url, body);
    if (!data) throw new Error("Couldn't prepare the meal plan");
    const written = await storage.write(url, body, { contentType: "text/turtle", ifMatch });
    return { url, etag: await savedVersion(url, written, body), data };
  }
  function requireKnown(recipe: string, before?: ReadonlySet<string>) {
    if (!before?.has(recipe) && !knownRecipes.has(recipe))
      throw new TypeError("Choose a recipe from your recipe box");
  }
  const lastChange = new Map<string, Promise<unknown>>();
  /** Changes to one file from this store go one after another, so they never race each other. */
  function inTurn<T>(file: string, change: () => Promise<T>): Promise<T> {
    const next = (lastChange.get(file) ?? Promise.resolve()).then(change, change);
    lastChange.set(file, next);
    return next;
  }
  const shoppingListUrl =
    storage.protocol === "solid" ? new URL("shopping/list.ttl", container).href : undefined;
  /** The stored list and its version, or undefined before there is a file. */
  async function readList(url: string) {
    let current: Awaited<ReturnType<typeof read>>;
    try {
      current = await read(url);
    } catch (error) {
      if (missing(error)) return undefined;
      throw error;
    }
    if (!current.body) return { etag: current.etag, stored: storedList(undefined) };
    const data = await parseShoppingList(url, current.body, current.contentType).catch(
      () => undefined,
    );
    // Never save over a file that holds something else.
    if (!data) throw new Error("Couldn't read the shopping list");
    return { etag: current.etag, stored: storedList(data), modified: data.modified };
  }
  /** The documents in the box when it was last listed, with what was made or deleted since. */
  let held = new Set<string>();
  /** How many are being made. Several can be at once, and each needs a place before it starts. */
  let making = 0;
  /** What was made or deleted, for a listing that began before that. */
  const changes: { url: string; made: boolean }[] = [];
  function applyChange({ url, made }: { url: string; made: boolean }) {
    if (made) held.add(url);
    else held.delete(url);
  }
  function noteChange(url: string, made: boolean) {
    const change = { url, made };
    changes.push(change);
    applyChange(change);
  }
  /** Take a place for one more document. Gives back what frees it once the document is counted. */
  function claimPlace(): () => void {
    if (held.size + making >= MAX_BOX_DOCUMENTS) throw new RecipeBoxFullError();
    making++;
    return () => {
      making--;
    };
  }
  function rememberRecipe(url: string) {
    recipeVersion++;
    knownRecipes.add(recipeSubject(url));
  }
  return {
    container,
    ...(shoppingListUrl && { shoppingListUrl }),
    async list() {
      const version = ++recipeVersion;
      const recipes: RecipeRecord[] = [];
      const plans: PlanRecord[] = [];
      const skipped: SkippedRecipeEntry[] = [];
      let count = 0;
      const before = changes.length;
      const all: string[] = [];
      const listed = await Promise.all(
        [...new Set([container, planContainer])].map(async (location) => {
          const urls: string[] = [];
          try {
            for await (const entry of storage.listAll(location, { maxBytes: MAX_LIST_BYTES })) {
              if (entry.kind === "container") continue;
              if (++count > MAX_LISTED_DOCUMENTS)
                throw new Error("This recipe box is too large to load in one view");
              all.push(entry.url);
              if (safeDocument(storage, entry.url)) urls.push(entry.url);
            }
          } catch (error) {
            if (!missing(error)) throw error;
          }
          return urls;
        }),
      );
      held = new Set(all);
      changes.slice(before).forEach(applyChange);
      const urls = listed.flat();
      // Bounded groups keep listing order, and stop at the first failure that ends the listing.
      for (let start = 0; start < urls.length; start += READ_CONCURRENCY) {
        const group = await Promise.all(
          urls.slice(start, start + READ_CONCURRENCY).map(readListed),
        );
        for (const { recipe, plan, skip } of group) {
          if (recipe) recipes.push(recipe);
          if (plan) plans.push(plan);
          if (skip) skipped.push(skip);
        }
      }
      if (version === recipeVersion)
        knownRecipes = new Set(recipes.map((recipe) => recipeSubject(recipe.url)));
      return { recipes, plans, skipped };
    },
    async create(data, name, original) {
      validateRecipe(data);
      const key = JSON.stringify([
        name,
        boundedDocument(await serializeRecipe(CHECK_URL, { ...data, modified: undefined })),
      ]);
      await requirePrivate(storage, container, ownerWebId);
      if (name !== undefined && storage.protocol === "solid") {
        const url = new URL(encodeURIComponent(name), container).href;
        const parent = await storage.head(container, { revalidate: true });
        if (!safeDocument(storage, url) || isAuxiliaryResource(url, parent))
          throw new StorageError("scope", { method: "PUT", url });
      }
      let reservation = reservations.get(key);
      // An earlier try may have taken its file away again without hearing so.
      if (
        reservation &&
        (await storage.head(reservation.url, { revalidate: true }).then(() => false, missing))
      ) {
        reservations.delete(key);
        reservation = undefined;
      }
      if (!reservation) {
        const release = claimPlace();
        const created = await storage
          .create(container, null, {
            contentType: "text/turtle",
            name,
            links: [{ rel: "type", target: RECIPE_CLASS }],
          })
          .then((created) => {
            noteChange(created.url, true);
            return created;
          })
          .finally(release);
        reservation = { url: created.url, etag: receipt(created) };
        reservations.set(key, reservation);
      }
      const { url, attemptedBody } = reservation;
      await checkWrite(url, [container]);
      const current = await read(url);
      if (attemptedBody !== undefined && current.body === attemptedBody) {
        const parsed = await parseRecipe(url, current.body, current.contentType);
        if (!parsed) throw new Error("Couldn't read the saved recipe");
        reservations.delete(key);
        rememberRecipe(url);
        return { url, etag: current.etag, data: parsed };
      }
      if (current.body.length)
        throw new Error("The new recipe resource was changed by another writer");
      const ifMatch = validator(current.etag);
      if (reservation.etag !== null && reservation.etag !== ifMatch) throw stale(url);
      reservation.etag = ifMatch;
      const body = boundedDocument(
        original?.url === url ? original.body : await serializeRecipe(url, data),
      );
      const parsed = await parseRecipe(url, body);
      if (!parsed) throw new Error("Couldn't prepare the recipe");
      reservation.attemptedBody = body;
      let written: Awaited<ReturnType<typeof storage.write>>;
      try {
        written = await storage.write(url, body, { contentType: "text/turtle", ifMatch });
      } catch (error) {
        // Leave no empty file behind. The condition keeps one that was written after all, which
        // the next try finds.
        await storage.delete(url, { ifMatch }).then(
          () => {
            reservations.delete(key);
            noteChange(url, false);
          },
          () => undefined,
        );
        throw error;
      }
      reservations.delete(key);
      rememberRecipe(url);
      return { url, etag: await savedVersion(url, written, body), data: parsed };
    },
    async update(record, data) {
      const ifMatch = validator(record.etag);
      const { url } = record;
      const parent = await checkResource(storage, url, [container]);
      await requirePrivate(storage, parent, ownerWebId);
      await requirePrivateOrShared(storage, url, ownerWebId as string);
      const current = await storage.readRdf(url, {
        maxBytes: MAX_DOCUMENT_BYTES,
        signal: AbortSignal.timeout(READ_TIMEOUT_MS),
      });
      if (current.url !== url || current.etag !== ifMatch) throw stale(url);
      const parsed = updateRecipeDataset(current, data);
      // The generated Turtle serializer validates the complete edited graph, including
      // foreign annotations. Write those exact bytes so the read budget also applies here.
      const body = boundedDocument(
        await updateModel.storeToTurtle(
          current.dataset as Parameters<typeof updateModel.storeToTurtle>[0],
        ),
      );
      const written = await storage.write(url, body, { ifMatch, contentType: "text/turtle" });
      rememberRecipe(url);
      return { url, etag: await savedVersion(url, written, body), data: parsed };
    },
    async remove({ url, etag }) {
      const ifMatch = validator(etag);
      let deleted: DeletedRecipe | undefined;
      try {
        await checkResource(storage, url, [container]);
        const current = await read(url);
        await storage.delete(url, { ifMatch });
        noteChange(url, false);
        if (current.etag === ifMatch && /^text\/turtle\b/i.test(current.contentType))
          deleted = { url, body: current.body };
      } catch (error) {
        if (!missing(error)) throw error;
      }
      recipeVersion++;
      knownRecipes.delete(recipeSubject(url));
      return deleted;
    },
    ownsPicture: (url) => URL.canParse(url) && storage.isWithinStorage(url),
    async addPicture(picture) {
      const extension = PICTURE_TYPES.get(picture.type);
      if (!extension) throw new TypeError("Choose a JPEG, PNG, WebP, GIF or AVIF picture");
      if (picture.size > MAX_PICTURE_BYTES) throw new RangeError("Choose a picture under 10 MB");
      // A known folder's own check covers what it inherits, so many pictures don't ask twice.
      if (!folders.has("pictures")) await requirePrivate(storage, container, ownerWebId);
      const folder = (await pictureContainer(true)) as string;
      await requirePrivate(storage, folder, ownerWebId);
      // The empty file is proved private before the picture itself is sent.
      const { url } = await storage.create(folder, null, {
        name: `${crypto.randomUUID()}.${extension}`,
        contentType: picture.type,
      });
      try {
        await checkWrite(url, [folder]);
        const head = await storage.head(url, { revalidate: true });
        await storage.write(url, picture, {
          contentType: picture.type,
          ifMatch: validator(head.etag),
        });
      } catch (error) {
        await storage
          .head(url, { revalidate: true })
          .then(({ etag }) => storage.delete(url, { ifMatch: validator(etag) }))
          .catch(() => {});
        throw error;
      }
      return url;
    },
    async readPicture(url) {
      if (!URL.canParse(url) || !safeDocument(storage, url))
        throw new StorageError("scope", { method: "GET", url });
      return pictureFrom(storage, url);
    },
    async removePicture(url) {
      const folder = URL.canParse(url) && (await pictureContainer(false));
      if (!folder) return;
      try {
        const { etag } = await storage.head(url, { revalidate: true });
        await checkResource(storage, url, [folder]);
        await storage.delete(url, { ifMatch: validator(etag) });
      } catch (error) {
        const elsewhere = error instanceof StorageError && error.code === "scope";
        if (!missing(error) && !elsewhere) throw error;
      }
    },
    async savePlan(data, previous) {
      // Check dates before reserving a pod resource and use the canonical week as the key.
      await serializeMealPlan(CHECK_URL, data);
      data = normalizeWeek(data);
      const expected = previous && validator(previous.etag);
      if (previous && previous.data.name !== data.name)
        throw new TypeError("A meal plan belongs to its original week");
      const start = previous?.data ?? { name: data.name };
      const changes = SLOTS.filter((slot) => !sameDishes(data, start, slot));
      if (changes.some((slot) => dishesOf(data, slot).length > MAX_DISHES))
        throw new RangeError(`One meal can hold ${MAX_DISHES} recipes`);
      const validateReferences = (before?: MealPlanData) => {
        for (const slot of changes) {
          const kept = before && new Set(dishesOf(before, slot));
          for (const recipe of dishesOf(data, slot)) requireKnown(recipe, kept);
        }
      };
      let url = previous?.url;
      if (url === undefined) {
        validateReferences();
        url = await reservePlan(data.name);
      }
      for (let attempt = 0; ; attempt++) {
        await checkWrite(url, previous ? [planContainer, container] : [planContainer]);
        const current = await read(url);
        if (expected !== undefined && current.etag !== expected) throw stale(url);
        const before = current.body
          ? await parseMealPlan(url, current.body, current.contentType)
          : undefined;
        if ((current.body || previous) && before?.name !== data.name)
          throw new Error("Couldn't read the meal plan for this week");
        validateReferences(before);
        const next = before ? { ...before } : { name: data.name, startDate: data.startDate };
        for (const slot of changes) setDishes(next, slot, dishesOf(data, slot));
        try {
          return await writePlan(url, validator(current.etag), next);
        } catch (error) {
          if (previous || attempt >= 2 || !conflict(error)) throw error;
        }
      }
    },
    changePlan(week, operations, known) {
      return inTurn(week, async () => {
        const start = normalizeWeek({ name: week });
        if (!known && !start.startDate) throw new TypeError("Choose the Monday of a week");
        let url = known?.url;
        if (url === undefined) {
          // Refuse what can't be planned before a file is made for the week.
          applyMealPlanOperations(start, operations);
          for (const operation of operations)
            if (operation.op === "addDish") requireKnown(operation.recipe);
          url = await reservePlan(week);
        }
        for (let attempt = 1; ; attempt++) {
          await checkWrite(url, known ? [planContainer, container] : [planContainer]);
          const current = await read(url);
          const before = current.body
            ? await parseMealPlan(url, current.body, current.contentType)
            : undefined;
          if ((current.body || known) && before?.name !== week)
            throw new Error("Couldn't read the meal plan for this week");
          const plan = before ?? start;
          const planned = new Set(SLOTS.flatMap((slot) => dishesOf(plan, slot)));
          for (const operation of operations)
            if (operation.op !== "removeDish") requireKnown(operation.recipe, planned);
          const next = applyMealPlanOperations(plan, operations);
          // The same changes again, after an answer that never arrived.
          if (before && SLOTS.every((slot) => sameDishes(before, next, slot)))
            return { url, etag: current.etag, data: before };
          try {
            return await writePlan(url, validator(current.etag), next);
          } catch (error) {
            if (attempt >= CHANGE_ATTEMPTS || !conflict(error)) throw error;
          }
        }
      });
    },
    async readShoppingList() {
      const current = shoppingListUrl && (await readList(shoppingListUrl));
      return current
        ? readableList(current.stored, current.modified)
        : readableList(storedList(undefined));
    },
    async changeShoppingList(operations) {
      const url = shoppingListUrl;
      if (!url) throw new Error("This pod does not support keeping one shopping list");
      return inTurn(url, async () => {
        for (let attempt = 1; attempt <= CHANGE_ATTEMPTS; attempt++) {
          const current = await readList(url);
          const stored = current?.stored ?? storedList(undefined);
          const changes =
            typeof operations === "function"
              ? operations(readableList(stored, current?.modified))
              : operations;
          const next = changeStoredList(stored, changes);
          if (!next) return readableList(stored, current?.modified);
          if (!current) {
            await requirePrivate(storage, container, ownerWebId);
            const folder = (await innerFolder("shopping", SHOPPING, true)) as string;
            await requirePrivate(storage, folder, ownerWebId);
            await reserve(folder, url, SHOPPING_LIST_CLASS);
            continue;
          }
          await checkWrite(url, [new URL(".", url).href]);
          const modified = new Date();
          const body = boundedDocument(await serializeShoppingList(url, next, modified));
          try {
            await storage.write(url, body, {
              contentType: "text/turtle",
              ifMatch: validator(current.etag),
            });
            return readableList(next, modified);
          } catch (error) {
            if (!conflict(error)) throw error;
          }
        }
        throw stale(url);
      });
    },
  };
}

export async function openRecipeStore(options: {
  fetch: typeof globalThis.fetch;
  storageUrl: string;
  webId: string;
  /** Explicit caller configuration for a known Solid transport without discovery headers. */
  protocol?: "solid";
  /** Return before the Type Index is updated: it only helps other apps find the recipes. */
  deferRegistration?: boolean;
}): Promise<RecipeStore> {
  const fetch: typeof globalThis.fetch = (input, init) =>
    options.fetch(input, {
      ...init,
      cache: init?.cache ?? (init?.method === "GET" ? "no-cache" : undefined),
      signal: init?.signal ?? AbortSignal.timeout(READ_TIMEOUT_MS),
    });
  let storage: StorageClient;
  if (options.protocol === "solid") {
    storage = createSolidBackend({ fetch, root: options.storageUrl });
    const head = await storage.head(storage.root);
    if (head.links.has("acl") && !head.links.has("http://www.w3.org/ns/solid/acp#accessControl")) {
      const features = {
        ...storage.features,
        accessControl: { state: "available", evidence: "header:Link", detail: { model: "wac" } },
      } as const;
      storage = createSolidBackend({ fetch, root: storage.root, features });
    }
  } else storage = (await createPodClient({ fetch, storage: options.storageUrl })).storage;

  const locations = [
    { name: "recipes", type: RECIPE_CLASS, marker: "https://jeswr.org/ns/recipe#RecipeCollection" },
    {
      name: "meal-plans",
      type: MEAL_PLAN_CLASS,
      marker: "https://jeswr.org/ns/recipe#MealPlanCollection",
    },
  ] as const;
  const found = new Map<string, string>();
  if (storage.protocol === "lws") {
    for await (const entry of storage.listAll(storage.root, {
      maxBytes: MAX_LIST_BYTES,
      signal: AbortSignal.timeout(READ_TIMEOUT_MS),
      revalidate: true,
    })) {
      if (entry.kind !== "container" || !safeDocument(storage, entry.url)) continue;
      for (const { marker } of locations) {
        if (!entry.types.includes(marker)) continue;
        if (found.has(marker) && found.get(marker) !== entry.url)
          throw new Error("More than one Recipes collection has the same type");
        found.set(marker, entry.url);
      }
    }
  }
  async function ensureContainer(location: (typeof locations)[number]): Promise<string> {
    const conventional = new URL(`${location.name}/`, storage.root).href;
    const existing = found.get(location.marker) ?? conventional;
    try {
      await verifyContainer(existing);
      return existing;
    } catch (error) {
      if (!missing(error) || found.has(location.marker)) throw error;
    }
    try {
      return (
        await storage.create(storage.root, null, {
          name: location.name,
          kind: "container",
          links: [{ rel: "type", target: location.marker }],
        })
      ).url;
    } catch (error) {
      if (storage.protocol !== "solid" || !conflict(error)) throw error;
      await verifyContainer(conventional);
      return conventional;
    }
  }
  async function verifyContainer(url: string) {
    const head = await storage.head(url, { revalidate: true });
    if (
      head.url !== url ||
      head.kind !== "container" ||
      head.parent !== storage.root ||
      isAuxiliaryResource(url, head)
    )
      throw new Error("Recipes collection could not be verified");
  }
  const [container, planContainer] = await Promise.all([
    ensureContainer(locations[0]),
    ensureContainer(locations[1]),
  ]);
  if (container === planContainer) throw new Error("Recipes requires two distinct collections");
  const store = recipeStore(storage, container, planContainer, options.webId);
  if (storage.protocol !== "solid") return store;

  // A private registration can contain sensitive collection locations. Check the actual
  // index destinations selected by the SDK, even when a profile calls them private.
  const verifyNew = createOwnerOnlyDestinationVerifier({
    podRoot: storage.root,
    ownerWebId: options.webId,
    openStorage: () => storage,
  });
  const profile = new URL(options.webId);
  profile.hash = "";
  const indexStorage: StorageClient = {
    ...storage,
    async writeRdf(url, dataset, opts) {
      // The profile is public by nature. All that is written there is where the index is.
      if (url !== profile.href) await requirePrivate(storage, url, options.webId);
      return storage.writeRdf(url, dataset, opts);
    },
    async create(parent, body, opts) {
      if (body !== null) {
        if (!opts?.name) throw new RecipePrivacyError();
        const url = new URL(encodeURIComponent(opts.name), parent).href;
        if (!(await verifyNew(url).catch(() => false))) throw new RecipePrivacyError();
      }
      return storage.create(parent, body, opts);
    },
  };
  const register = async () => {
    try {
      const index = createTypeIndex({
        storage: indexStorage,
        features: storage.features,
        profile: options.webId,
        fetch,
      });
      const registrations = [
        { type: locations[0].type, url: container },
        { type: locations[1].type, url: planContainer },
      ];
      // One read of the index answers for both. If it can't be read, register() reports why.
      const known = await Promise.resolve()
        .then(() =>
          index.findAll(
            registrations.map(({ type }) => type),
            { sources: ["private"] },
          ),
        )
        .catch(() => undefined);
      if (registrations.every(({ type, url }) => known?.get(type)?.includes(url))) {
        // Nothing to write, so both folders can be checked in one observation.
        const sweep = createOwnerOnlySweep();
        await Promise.all(
          registrations.map(({ url }) => requirePrivate(storage, url, options.webId, sweep)),
        );
        return;
      }
      for (const { type, url } of registrations) {
        try {
          await requirePrivate(storage, url, options.webId);
          await index.register(type, { container: url });
        } catch (error) {
          store.registrationError = error;
        }
      }
    } catch (error) {
      store.registrationError = error;
    }
  };
  store.registration = register();
  if (!options.deferRegistration) await store.registration;
  return store;
}
