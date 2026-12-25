// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6

import { checkOwnerOnly } from "@jeswr/pod-access";
import { StorageError } from "@jeswr/storage-client";
import { createMemoryStorage } from "@jeswr/storage-client/memory";
import { describe, expect, it, vi } from "vitest";
import { recipeSubject } from "../src/model.js";
import {
  MAX_BOX_DOCUMENTS,
  MAX_LISTED_DOCUMENTS,
  openRecipeStore,
  RecipeBoxFullError,
  recipeStore,
} from "../src/store.js";

const wiring = vi.hoisted(() => ({ client: vi.fn(), index: vi.fn(), register: vi.fn() }));
vi.mock("@jeswr/storage-client", async (original) => ({
  ...(await original<typeof import("@jeswr/storage-client")>()),
  createPodClient: wiring.client,
}));
vi.mock("@jeswr/pod-type-index", () => ({
  createTypeIndex: wiring.index,
}));
vi.mock("@jeswr/pod-access", async (original) => ({
  ...(await original<typeof import("@jeswr/pod-access")>()),
  checkOwnerOnly: vi.fn(async () => ({ private: true })),
}));
wiring.index.mockImplementation(() => ({ register: wiring.register }));
const OWNER = "https://pod.example/profile#me";
const recipe = { name: "Soup", ingredients: ["2 tins beans"], instructions: ["Boil"] };
async function setup(protocol: "solid" | "lws" = "solid") {
  const storage = createMemoryStorage({ root: "https://pod.example/", protocol, pageSize: 1 });
  const container = (
    await storage.create(storage.root, null, { kind: "container", name: "recipes" })
  ).url;
  return { storage, store: recipeStore(storage, container, container, OWNER), container };
}
describe.each(["solid", "lws"] as const)("recipe storage on %s", (protocol) => {
  it("creates at returned URLs, lists all pages, updates conditionally and stores plans", async () => {
    const { store, storage, container } = await setup(protocol);
    const first = await store.create(recipe);
    const second = await store.create({ ...recipe, name: "Toast" }, "toast.ttl");
    expect(first.url.startsWith(container)).toBe(true);
    expect(first.data.name).toBe("Soup");
    const updated = await store.update(first, { ...first.data, favourite: true });
    expect(updated.data.favourite).toBe(true);
    await expect(store.update(first, recipe)).rejects.toMatchObject({
      code: "precondition-failed",
    });
    if (protocol === "solid") {
      const plan = await store.savePlan({ name: "2026-11-09", monday: recipeSubject(first.url) });
      await store.savePlan({ ...plan.data, tuesday: recipeSubject(second.url) }, plan);
      expect((await store.list()).plans[0]?.data.tuesday).toBe(recipeSubject(second.url));
      await expect(store.savePlan({ ...plan.data, monday: undefined }, plan)).rejects.toMatchObject(
        {
          code: "precondition-failed",
        },
      );
    } else {
      await expect(store.savePlan({ name: "2026-11-09" })).rejects.toThrow(
        "does not support reserving one meal plan",
      );
    }
    await storage.create(container, null, { name: "nested", kind: "container" });
    await storage.create(container, "", { name: "unrelated.ttl", contentType: "text/turtle" });
    expect((await store.list()).recipes).toHaveLength(2);
    await expect(
      store.savePlan({ name: "week", monday: "https://evil.example/a" }),
    ).rejects.toThrow("Choose a recipe");
    await expect(store.create({ ...recipe, name: " " })).rejects.toThrow();
  });
});
it("maps only missing containers to empty, and propagates access/list/read failures", async () => {
  const { store, storage } = await setup();
  expect(await recipeStore(storage, "https://pod.example/missing/").list()).toEqual({
    recipes: [],
    plans: [],
    skipped: [],
  });
  const saved = await store.create(recipe);
  vi.spyOn(storage, "read").mockRejectedValueOnce(
    new StorageError("not-found", { url: saved.url, method: "GET" }),
  );
  expect((await store.list()).recipes).toEqual([]);
  vi.spyOn(storage, "read").mockRejectedValueOnce(new Error("denied"));
  await expect(store.list()).rejects.toThrow("denied");
});
it("refuses missing/weak versions and changed newly created resources", async () => {
  const { store, storage } = await setup();
  const first = await store.create(recipe);
  await expect(store.update({ ...first, etag: "" }, recipe)).rejects.toThrow("safe version");
  await expect(store.update({ ...first, etag: 'W/"a"' }, recipe)).rejects.toThrow("safe version");
  await expect(store.update({ ...first, etag: "*" }, recipe)).rejects.toThrow("safe version");
  const original = storage.read.bind(storage);
  vi.spyOn(storage, "read").mockImplementation(async (url, options) => ({
    ...(await original(url, options)),
    text: async () => "changed",
  }));
  await expect(store.create(recipe)).rejects.toThrow("another writer");
});
it("opens storage, creates recipes/ once and reports Type Index failures without hiding recipes", async () => {
  const storage = createMemoryStorage({ root: "https://pod.example/", protocol: "solid" });
  wiring.client.mockResolvedValue({ storage, features: storage.features });
  wiring.register.mockResolvedValue(undefined);
  const input = {
    storageUrl: storage.root,
    webId: `${storage.root}profile#me`,
    fetch: vi.fn() as unknown as typeof fetch,
  };
  const first = await openRecipeStore(input);
  expect(first.container).toBe("https://pod.example/recipes/");
  expect(wiring.register).toHaveBeenCalledWith("http://schema.org/Recipe", {
    container: first.container,
  });
  expect(wiring.register).toHaveBeenCalledWith("https://jeswr.org/ns/recipe#MealPlan", {
    container: "https://pod.example/meal-plans/",
  });
  const savedRecipe = await first.create(recipe);
  const savedPlan = await first.savePlan({ name: "week", monday: recipeSubject(savedRecipe.url) });
  expect(savedPlan.url.startsWith("https://pod.example/meal-plans/")).toBe(true);
  wiring.register.mockRejectedValueOnce(new Error("index denied"));
  expect((await openRecipeStore(input)).registrationError).toBeInstanceOf(Error);
  vi.spyOn(storage, "head").mockRejectedValueOnce(new Error("access denied"));
  await expect(openRecipeStore(input)).rejects.toThrow("access denied");
});

it("uses a Turtle default for listings and rejects updates to a different RDF type", async () => {
  const { store, storage } = await setup();
  const first = await store.create(recipe);
  const original = storage.read.bind(storage);
  const read = vi.spyOn(storage, "read");
  read.mockImplementationOnce(async (url, options) => ({
    ...(await original(url, options)),
    contentType: null,
  }));
  expect((await store.list()).recipes).toHaveLength(1);
  const other = await storage.create(store.container, "", { contentType: "text/turtle" });
  await expect(
    store.update({ ...first, url: other.url, etag: other.etag }, recipe),
  ).rejects.toThrow("Couldn't read the recipe to update");
});

it("rejects a listing above the bound without returning partial results", async () => {
  const { store, storage, container } = await setup();
  const empty = await storage.create(container, "", { contentType: "text/turtle" });
  vi.spyOn(storage, "listAll").mockImplementation(async function* () {
    for (let index = 0; index <= MAX_LISTED_DOCUMENTS; index++)
      yield {
        url: empty.url,
        kind: "resource",
        contentType: "text/turtle",
        size: 0,
        modified: null,
        types: [],
      };
  });
  await expect(store.list()).rejects.toThrow("too large");
});

// The box with one document more didn't open again, so nothing could be deleted from it either.
describe("a full box", () => {
  const entry = (url: string) => ({
    url,
    kind: "resource" as const,
    contentType: "text/turtle",
    size: 0,
    modified: null,
    types: [],
  });
  /** A box with one recipe, and as many other files as leave room for `room` more. */
  async function nearlyFull(room: number) {
    const { store, storage, container } = await setup();
    const first = await store.create(recipe);
    const listAll = vi.spyOn(storage, "listAll").mockImplementation(async function* () {
      yield entry(first.url);
      for (let index = 1; index < MAX_BOX_DOCUMENTS - room; index++)
        yield entry(`${container}photo-${index}.jpg.acl`);
    });
    return { store, storage, first, listAll };
  }
  const named = (name: string) => ({ ...recipe, name });
  it("takes no more, until one is deleted", async () => {
    const { store, storage, first } = await nearlyFull(0);
    await store.list();
    const create = vi.spyOn(storage, "create");
    await expect(store.create(named("Soup"))).rejects.toThrow(RecipeBoxFullError);
    await expect(store.savePlan({ name: "2026-W40" })).rejects.toThrow("it holds 2,000");
    expect(create).not.toHaveBeenCalled();
    await store.remove(first);
    expect((await store.create(named("Soup"))).data.name).toBe("Soup");
    await expect(store.create(named("Jam"))).rejects.toThrow(RecipeBoxFullError);
  });
  it("counts recipes that are being added at the same time, as an import does", async () => {
    const { store } = await nearlyFull(3);
    await store.list();
    const added = await Promise.allSettled(
      Array.from({ length: 8 }, (_, index) => store.create(named(`Soup ${index}`))),
    );
    expect(added.filter(({ status }) => status === "fulfilled")).toHaveLength(3);
  });
  // One that the extension or another device added, or whose answer was lost, locked the box.
  it("still opens with more than that in it, so that some can be deleted", async () => {
    const { store, first } = await nearlyFull(-3);
    expect((await store.list()).recipes).toHaveLength(1);
    await expect(store.create(named("Soup"))).rejects.toThrow(RecipeBoxFullError);
    await store.remove(first);
  });
  it("gives a place back when the pod refuses a recipe", async () => {
    const { store, storage } = await nearlyFull(1);
    await store.list();
    vi.spyOn(storage, "create").mockRejectedValueOnce(new Error("offline"));
    await expect(store.create(named("Soup"))).rejects.toThrow("offline");
    vi.spyOn(storage, "write").mockRejectedValueOnce(new Error("offline"));
    await expect(store.create(named("Soup"))).rejects.toThrow("offline");
    expect((await store.create(named("Soup"))).data.name).toBe("Soup");
  });
  it("counts what was added while it was being listed", async () => {
    const { store, first, listAll, storage } = await nearlyFull(1);
    const list = listAll.getMockImplementation() as typeof storage.listAll;
    listAll.mockImplementationOnce(async function* (...args) {
      yield* list(...args);
      await store.create(named("Soup"));
    });
    await store.list();
    await expect(store.create(named("Jam"))).rejects.toThrow(RecipeBoxFullError);
    await store.remove(first);
    expect((await store.create(named("Jam"))).data.name).toBe("Jam");
  });
  it("counts a week's plan once, however often it is tried", async () => {
    const { store, storage } = await nearlyFull(2);
    await store.list();
    for (let time = 0; time < 3; time++) {
      vi.spyOn(storage, "write").mockRejectedValueOnce(new Error("offline"));
      await expect(store.savePlan({ name: "2026-W40" })).rejects.toThrow("offline");
    }
    expect((await store.create(named("Soup"))).data.name).toBe("Soup");
    expect((await store.savePlan({ name: "2026-W40" })).data.name).toBe("2026-W40");
  });
});

it.each([
  "conflict",
  "precondition-failed",
] as const)("rechecks a container created concurrently (%s)", async (code) => {
  const { storage, container } = await setup();
  wiring.client.mockResolvedValue({ storage, features: storage.features });
  wiring.register.mockResolvedValue(undefined);
  vi.spyOn(storage, "head").mockRejectedValueOnce(
    new StorageError("not-found", { url: container, method: "HEAD" }),
  );
  vi.spyOn(storage, "create").mockRejectedValueOnce(
    new StorageError(code, { url: container, method: "PUT" }),
  );
  expect(
    (await openRecipeStore({ fetch, storageUrl: storage.root, webId: `${storage.root}profile#me` }))
      .container,
  ).toBe(container);
});
it.each([
  new Error("offline"),
  new StorageError("forbidden", { url: "https://pod.example/recipes/", method: "PUT" }),
])("does not swallow a non-conflict create failure", async (failure) => {
  const { storage, container } = await setup();
  wiring.client.mockResolvedValue({ storage, features: storage.features });
  vi.spyOn(storage, "head").mockRejectedValueOnce(
    new StorageError("not-found", { url: container, method: "HEAD" }),
  );
  vi.spyOn(storage, "create").mockRejectedValueOnce(failure);
  await expect(
    openRecipeStore({ fetch, storageUrl: storage.root, webId: `${storage.root}profile#me` }),
  ).rejects.toBe(failure);
});

it("refuses personal writes when the collection or allocated resource is public", async () => {
  const { store, storage, container } = await setup();
  const good = await store.create(recipe);
  const create = vi.spyOn(storage, "create");
  const write = vi.spyOn(storage, "write");
  const denied = { private: false, reasons: [] } as const;
  vi.mocked(checkOwnerOnly).mockResolvedValueOnce({ ...denied, reasons: [] });
  await expect(store.create({ ...recipe, rating: 4 })).rejects.toThrow("owner-only");
  vi.mocked(checkOwnerOnly).mockResolvedValueOnce({ ...denied, reasons: [] });
  await expect(store.savePlan({ name: "2026-11-09" })).rejects.toThrow("owner-only");
  expect(create).not.toHaveBeenCalled();

  vi.mocked(checkOwnerOnly).mockImplementation(async ({ url }) =>
    url === container ? { private: true } : { private: false, reasons: [] },
  );
  try {
    await expect(store.create({ ...recipe, rating: 4 })).rejects.toThrow("owner-only");
    await expect(store.update(good, { ...recipe, rating: 5 })).rejects.toThrow("owner-only");
    expect(create).toHaveBeenCalledOnce();
    expect(write).not.toHaveBeenCalled();
  } finally {
    vi.mocked(checkOwnerOnly).mockResolvedValue({ private: true });
  }
});

it("leaves no empty file behind when a new recipe can't be written", async () => {
  const { store, storage, container } = await setup();
  const write = vi.spyOn(storage, "write");
  write.mockRejectedValueOnce(new Error("busy"));
  await expect(store.create(recipe)).rejects.toThrow("busy");
  expect((await storage.list(container)).items).toEqual([]);
  // Trying again starts with a new file.
  const saved = await store.create(recipe);
  expect((await store.list()).recipes.map(({ url }) => url)).toEqual([saved.url]);
});
it("starts again after the file of an earlier try was taken away without an answer", async () => {
  // Every later try asked for that file, so the recipe could never be saved or put back.
  const { store, storage, container } = await setup();
  vi.spyOn(storage, "write").mockRejectedValueOnce(new Error("busy"));
  const remove = storage.delete.bind(storage);
  vi.spyOn(storage, "delete").mockImplementationOnce(async (...args) => {
    await remove(...args);
    throw new StorageError("network", { method: "DELETE", url: args[0] });
  });
  await expect(store.create(recipe, "soup.ttl")).rejects.toThrow("busy");
  expect((await storage.list(container)).items).toEqual([]);
  const saved = await store.create(recipe, "soup.ttl");
  expect((await store.list()).recipes.map(({ url }) => url)).toEqual([saved.url]);
});
// Many servers send no version with a save. An edited recipe then couldn't be changed again.
it("changes and deletes a recipe again after a save whose response has no version", async () => {
  const { store, storage } = await setup();
  const write = storage.write.bind(storage);
  vi.spyOn(storage, "write").mockImplementation(async (...args) => ({
    ...(await write(...args)),
    etagSource: "follow-up",
  }));
  const saved = await store.create(recipe);
  const once = await store.update(saved, { ...recipe, rating: 4 });
  const twice = await store.update(once, { ...recipe, rating: 5 });
  await store.remove(twice);
  expect((await store.list()).recipes).toEqual([]);
});

it("keeps an acknowledged create after the write even when no usable ETag or GET is available", async () => {
  const { store, storage } = await setup();
  const write = storage.write.bind(storage);
  vi.spyOn(storage, "write").mockImplementationOnce(async (...args) => {
    const result = await write(...args);
    vi.spyOn(storage, "read").mockRejectedValueOnce(new Error("GET unavailable"));
    return { ...result, etagSource: "follow-up" };
  });
  const saved = await store.create(recipe);
  expect(saved).toMatchObject({ data: { name: "Soup" }, etag: null });
  vi.mocked(storage.read).mockRestore();
  expect((await store.list()).recipes.map(({ url }) => url)).toEqual([saved.url]);
});

it.each([
  false,
  true,
])("retries the same allocation after a failed placeholder read or ambiguous write (%s)", async (afterWrite) => {
  const { store, storage } = await setup();
  const create = vi.spyOn(storage, "create");
  const failure = new StorageError("network", { url: store.container, method: "GET" });
  if (afterWrite) {
    const write = storage.write.bind(storage);
    vi.spyOn(storage, "write").mockImplementationOnce(async (...args) => {
      await write(...args);
      throw failure;
    });
  } else vi.spyOn(storage, "read").mockRejectedValueOnce(failure);
  await expect(store.create(recipe)).rejects.toBe(failure);
  const saved = await store.create(recipe);
  expect(create).toHaveBeenCalledOnce();
  expect((await store.list()).recipes).toEqual([saved]);
});

it("merges simultaneous first assignments into the same conditionally created Solid week", async () => {
  const { store, storage, container } = await setup();
  const soup = await store.create(recipe);
  const toast = await store.create({ ...recipe, name: "Toast" });
  const other = recipeStore(storage, container, container, OWNER);
  await other.list();
  const name = "2026-11-09";
  const [monday, tuesday] = await Promise.all([
    store.savePlan({ name, monday: recipeSubject(soup.url) }),
    other.savePlan({ name, tuesday: recipeSubject(toast.url) }),
  ]);
  expect(monday.url).toBe(tuesday.url);
  expect((await other.list()).plans).toEqual([
    expect.objectContaining({
      url: monday.url,
      data: expect.objectContaining({
        name,
        monday: recipeSubject(soup.url),
        tuesday: recipeSubject(toast.url),
      }),
    }),
  ]);
});

it("reopens both opaque LWS collections using the markers saved on the pod", async () => {
  const storage = createMemoryStorage({
    root: "https://pod.example/",
    protocol: "lws",
    pageSize: 1,
  });
  wiring.client.mockResolvedValue({ storage });
  const create = storage.create.bind(storage);
  const allocate = vi.spyOn(storage, "create");
  allocate.mockImplementationOnce((url, body, opts) =>
    create(url, body, { ...opts, name: "opaque-one" }),
  );
  allocate.mockImplementationOnce((url, body, opts) =>
    create(url, body, { ...opts, name: "opaque-two" }),
  );
  const input = { storageUrl: storage.root, webId: OWNER, fetch };
  const first = await openRecipeStore(input);
  expect(first.container).toBe(`${storage.root}opaque-one/`);
  const saved = await first.create(recipe);
  const plan = await storage.create(`${storage.root}opaque-two/`, null, {
    contentType: "text/turtle",
  });
  const { serializeMealPlan } = await import("../src/model.js");
  await storage.write(plan.url, await serializeMealPlan(plan.url, { name: "week" }), {
    contentType: "text/turtle",
    ifMatch: plan.etag as string,
  });
  allocate.mockClear();
  const reopened = await openRecipeStore(input);
  expect(reopened.container).toBe(first.container);
  expect(await reopened.list()).toMatchObject({
    recipes: [saved],
    plans: [{ url: plan.url, data: { name: "week" } }],
  });
  expect(allocate).not.toHaveBeenCalled();
});

it("opens and saves recipes when the Type Index rejects a foreign WebID", async () => {
  const storage = createMemoryStorage({ root: "https://pod.example/", protocol: "solid" });
  wiring.client.mockResolvedValue({ storage });
  const { createTypeIndex } =
    await vi.importActual<typeof import("@jeswr/pod-type-index")>("@jeswr/pod-type-index");
  wiring.index.mockImplementationOnce(createTypeIndex);
  const store = await openRecipeStore({
    storageUrl: storage.root,
    webId: "https://profile.example/card#me",
    fetch,
  });
  expect(store.registrationError).toMatchObject({ code: "scope" });
  const saved = await store.create(recipe);
  expect((await store.list()).recipes).toEqual([saved]);
});

it("skips an oversized representation through the storage reader's byte cap", async () => {
  const { store, storage, container } = await setup();
  const good = await store.create(recipe);
  const oversized = await storage.create(container, " ".repeat(1_048_577), {
    contentType: "text/turtle",
  });
  expect(await store.list()).toEqual({
    recipes: [good],
    plans: [],
    skipped: [{ url: oversized.url, reason: "unreadable" }],
  });
});

describe("opening an existing recipe box", () => {
  const Recipes = "https://pod.example/recipes/";
  const Plans = "https://pod.example/meal-plans/";
  const input = { storageUrl: "https://pod.example/", webId: OWNER, fetch };
  function pod(known?: () => Promise<Map<string, string[]>>) {
    const storage = createMemoryStorage({ root: "https://pod.example/", protocol: "solid" });
    wiring.client.mockResolvedValue({ storage, features: storage.features });
    wiring.register.mockReset().mockResolvedValue(undefined);
    if (known)
      wiring.index.mockImplementationOnce(() => ({ register: wiring.register, findAll: known }));
    return storage;
  }
  const both = async () =>
    new Map([
      ["http://schema.org/Recipe", [Recipes]],
      ["https://jeswr.org/ns/recipe#MealPlan", [Plans]],
    ]);

  it("writes nothing when both folders are registered, and still checks that they are private", async () => {
    pod(both);
    expect((await openRecipeStore(input)).registrationError).toBeUndefined();
    expect(wiring.register).not.toHaveBeenCalled();
    pod(both);
    vi.mocked(checkOwnerOnly).mockImplementation(async ({ url }) =>
      url === Plans ? { private: false, reasons: [] } : { private: true },
    );
    try {
      expect((await openRecipeStore(input)).registrationError).toMatchObject({
        name: "RecipePrivacyError",
      });
    } finally {
      vi.mocked(checkOwnerOnly).mockResolvedValue({ private: true });
    }
  });

  it("registers both when one is missing or the index can't be read", async () => {
    pod(async () => new Map([["http://schema.org/Recipe", [Recipes]]]));
    await openRecipeStore(input);
    expect(wiring.register).toHaveBeenCalledTimes(2);
    pod(async () => {
      throw new Error("offline");
    });
    await openRecipeStore(input);
    expect(wiring.register).toHaveBeenCalledTimes(2);
  });

  it("names the index in the public profile, and writes nothing to an index others can read", async () => {
    const storage = pod();
    const writeRdf = vi.spyOn(storage, "writeRdf").mockResolvedValue({} as never);
    await openRecipeStore(input);
    const guarded = wiring.index.mock.calls.at(-1)?.[0].storage;
    vi.mocked(checkOwnerOnly).mockResolvedValue({ private: false, reasons: [] });
    try {
      await guarded.writeRdf("https://pod.example/profile", undefined, {});
      expect(writeRdf).toHaveBeenCalledOnce();
      await expect(
        guarded.writeRdf("https://pod.example/settings/index.ttl", undefined, {}),
      ).rejects.toMatchObject({ name: "RecipePrivacyError" });
      expect(writeRdf).toHaveBeenCalledOnce();
    } finally {
      vi.mocked(checkOwnerOnly).mockResolvedValue({ private: true });
    }
  });

  it("can return before registration finishes, and reports its failure later", async () => {
    pod();
    let fail!: (error: Error) => void;
    wiring.register.mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          fail = reject;
        }),
    );
    const store = await openRecipeStore({ ...input, deferRegistration: true });
    expect(await store.list()).toEqual({ recipes: [], plans: [], skipped: [] });
    expect(store.registrationError).toBeUndefined();
    await vi.waitFor(() => expect(wiring.register).toHaveBeenCalled());
    fail(new Error("index denied"));
    await store.registration;
    expect(store.registrationError).toMatchObject({ message: "index denied" });
  });
});

it("reads several files at once, in listing order, and starts no more after one fails", async () => {
  const { store, storage } = await setup();
  for (let index = 0; index < 20; index++)
    await store.create(
      { ...recipe, name: `Soup ${index}` },
      `soup-${String(index).padStart(2, "0")}.ttl`,
    );
  const original = storage.read.bind(storage);
  let active = 0;
  let most = 0;
  const read = vi.spyOn(storage, "read").mockImplementation(async (url, options) => {
    most = Math.max(most, ++active);
    await new Promise((resolve) => setTimeout(resolve, url.includes("soup-00") ? 10 : 1));
    active--;
    return original(url, options);
  });
  const names = (await store.list()).recipes.map(({ data }) => data.name);
  expect(names).toEqual(Array.from({ length: 20 }, (_, index) => `Soup ${index}`));
  expect(most).toBe(8);
  read.mockReset().mockRejectedValue(new Error("denied"));
  await expect(store.list()).rejects.toThrow("denied");
  expect(read).toHaveBeenCalledTimes(8);
});
