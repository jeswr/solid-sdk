// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
import { StorageError } from "@jeswr/storage-client";
import { createMemoryStorage } from "@jeswr/storage-client/memory";
import { describe, expect, it, vi } from "vitest";
import { entities } from "../src/generated/model.js";
import { recipeSubject, serializeMealPlan } from "../src/model.js";
import { recipeStore } from "../src/store.js";

vi.mock("@jeswr/pod-access", async (original) => ({
  ...(await original<typeof import("@jeswr/pod-access")>()),
  checkOwnerOnly: vi.fn(async () => ({ private: true })),
}));
const OWNER = "https://pod.example/profile#me";
const data = { name: "Soup", ingredients: ["2 eggs"], instructions: ["Mix"] };
it.each(["create", "update"])("keeps oversized recipes out of the store on %s", async (op) => {
  const { store, good } = await setup();
  const large = { ...data, description: "é".repeat(524288) };
  await expect(op === "create" ? store.create(large) : store.update(good, large)).rejects.toThrow(
    RangeError,
  );
  expect((await store.list()).recipes.map((record) => record.data.name)).toEqual(["Soup"]);
});
async function setup(protocol: "solid" | "lws" = "solid") {
  const storage = createMemoryStorage({ root: "https://pod.example/", protocol });
  const recipes = await storage.create(storage.root, null, { kind: "container", name: "recipes" });
  const plans = await storage.create(storage.root, null, { kind: "container", name: "meal-plans" });
  const store = recipeStore(storage, recipes.url, plans.url, OWNER);
  const good = await store.create(data);
  return { storage, store, good, container: recipes.url, planContainer: plans.url };
}

describe.each(["solid", "lws"] as const)("partial recipe listings on %s", (protocol) => {
  it("lists HTTP recipes and name-only plans, then saves an explicit dated plan", async () => {
    const { store, storage, good, container, planContainer } = await setup(protocol);
    const resource = await storage.create(container, null, { contentType: "text/turtle" });
    const current = await storage.read(resource.url);
    await storage.write(
      resource.url,
      await entities.Recipe.serialize(resource.url, { ...data, name: "Old soup" }),
      {
        contentType: "text/turtle",
        ifMatch: current.etag as string,
      },
    );
    const planResource = await storage.create(planContainer, null, { contentType: "text/turtle" });
    const planVersion = await storage.read(planResource.url);
    await storage.write(
      planResource.url,
      await entities.MealPlan.serialize(planResource.url, {
        name: "2026-11-09",
        monday: recipeSubject(good.url),
      }),
      { contentType: "text/turtle", ifMatch: planVersion.etag as string },
    );
    const listed = await store.list();
    expect(listed.skipped).toEqual([]);
    expect(listed.recipes.map((record) => record.data.name).sort()).toEqual(["Old soup", "Soup"]);
    const plan = listed.plans[0];
    if (!plan) throw new Error("Expected the legacy plan");
    expect(plan.data.startDate).toEqual(new Date("2026-11-09T00:00:00Z"));
    const saved = await store.savePlan(
      { ...plan.data, tuesday: recipeSubject(resource.url) },
      plan,
    );
    expect(saved.data).toEqual({ ...plan.data, tuesday: recipeSubject(resource.url) });
    expect(await (await storage.read(saved.url)).text()).toContain("startDate");
  });

  it.each([
    ["broken.ttl", "this is not Turtle {", "text/turtle"],
    ["photo.txt", "Not a recipe", "text/plain"],
    ["unrelated.ttl", "", "text/turtle"],
  ])("keeps good recipes and reports %s as skipped", async (name, body, contentType) => {
    const { store, storage, good, container } = await setup(protocol);
    const bad = await storage.create(container, body, { name, contentType });
    const result = await store.list();
    expect(result.recipes).toEqual([good]);
    expect(result.skipped).toEqual([{ url: bad.url, reason: "invalid-data" }]);
  });

  it.each([
    null,
    'W/"weak"',
    "invalid",
    "*",
  ])("loads recipes with ETag %s, refusing only writes", async (etag) => {
    const { store, storage, good } = await setup(protocol);
    const read = storage.read.bind(storage);
    vi.spyOn(storage, "read").mockImplementation(async (url, options) => ({
      ...(await read(url, options)),
      etag,
    }));
    const result = await store.list();
    expect(result.recipes).toEqual([{ ...good, etag }]);
    expect(result.skipped).toEqual([]);
    const write = vi.spyOn(storage, "write");
    await expect(store.update({ ...good, etag }, data)).rejects.toThrow("safe version");
    expect(write).not.toHaveBeenCalled();
  });

  it("silently ignores a recipe deleted between listing and reading", async () => {
    const { store, storage, good } = await setup(protocol);
    const deleted = await store.create({ ...data, name: "Deleted in another tab" });
    const read = storage.read.bind(storage);
    vi.spyOn(storage, "read").mockImplementation(async (url, options) => {
      if (url === deleted.url) await storage.delete(url, { ifMatch: deleted.etag as string });
      return read(url, options);
    });
    expect(await store.list()).toEqual({ recipes: [good], plans: [], skipped: [] });
  });

  it.each([
    "not-rdf",
    "invalid-response",
    "unsupported",
  ] as const)("skips one %s resource without hiding another recipe", async (code) => {
    const { store, storage, good } = await setup(protocol);
    const bad = await store.create({ ...data, name: "Unreadable" });
    const read = storage.read.bind(storage);
    vi.spyOn(storage, "read").mockImplementation(async (url, options) => {
      if (url === bad.url) throw new StorageError(code, { url, method: "GET" });
      return read(url, options);
    });
    const result = await store.list();
    expect(result.recipes).toEqual([good]);
    expect(result.skipped).toEqual([{ url: bad.url, reason: "unreadable" }]);
  });

  it.each([
    "unauthenticated",
    "forbidden",
    "network",
  ] as const)("propagates %s failures from individual reads and either container", async (code) => {
    const { store, storage, good, planContainer } = await setup(protocol);
    const failure = new StorageError(code, { url: good.url, method: "GET" });
    vi.spyOn(storage, "read").mockRejectedValueOnce(failure);
    await expect(store.list()).rejects.toBe(failure);
    const list = storage.listAll.bind(storage);
    vi.spyOn(storage, "listAll").mockImplementation(async function* (url, options) {
      if (url === planContainer) throw failure;
      yield* list(url, options);
    });
    await expect(store.list()).rejects.toBe(failure);
  });
});

it("creates safely only with an observed strong ETag", async () => {
  const { store, storage } = await setup();
  const read = storage.read.bind(storage);
  vi.spyOn(storage, "read").mockImplementation(async (url, options) => ({
    ...(await read(url, options)),
    etag: null,
  }));
  const write = vi.spyOn(storage, "write");
  await expect(store.create(data)).rejects.toThrow("safe version");
  expect(write).not.toHaveBeenCalled();
});

it("saves destructured plan methods without relisting recipes, including after reopening", async () => {
  const { store, storage, good, container, planContainer } = await setup();
  const another = recipeStore(storage, container, planContainer, OWNER);
  await another.list();
  const list = vi.spyOn(storage, "listAll");
  const read = vi.spyOn(storage, "read");
  const { savePlan } = another;
  const plan = await savePlan({ name: "2026-11-09", monday: recipeSubject(good.url) });
  expect(plan.url.startsWith(planContainer)).toBe(true);
  await savePlan({ ...plan.data, tuesday: recipeSubject(good.url) }, plan);
  expect(list).not.toHaveBeenCalled();
  expect(read.mock.calls.every(([url]) => url !== good.url)).toBe(true);
  await expect(savePlan({ name: "week", monday: "https://evil.example/r#it" })).rejects.toThrow(
    "Choose a recipe",
  );
  const listed = await store.list();
  expect(listed.recipes).toEqual([good]);
  expect(listed.plans).toHaveLength(1);
});

it("still discovers old plans in recipes/ while new plans use meal-plans/", async () => {
  const { store, storage, container } = await setup();
  const legacy = await storage.create(container, null, {
    name: "old-plan.ttl",
    contentType: "text/turtle",
  });
  const version = await storage.read(legacy.url);
  await storage.write(legacy.url, await serializeMealPlan(legacy.url, { name: "old week" }), {
    contentType: "text/turtle",
    ifMatch: version.etag as string,
  });
  const result = await store.list();
  expect(result.recipes).toHaveLength(1);
  expect(result.plans[0]?.data.name).toBe("old week");
  expect(result.skipped).toEqual([]);
});

it("refreshes the known recipe set and refuses weak plan validators before writing", async () => {
  const { store, storage, good } = await setup();
  const plan = await store.savePlan({ name: "week", monday: recipeSubject(good.url) });
  const write = vi.spyOn(storage, "write");
  await expect(store.savePlan(plan.data, { ...plan, etag: 'W/"weak"' })).rejects.toThrow(
    "safe version",
  );
  expect(write).not.toHaveBeenCalled();
  await storage.delete(good.url, { ifMatch: good.etag as string });
  await store.list();
  const next = await store.create({ ...data, name: "Toast" });
  const changed = await store.savePlan({ ...plan.data, tuesday: recipeSubject(next.url) }, plan);
  expect(changed).toMatchObject({
    data: { monday: recipeSubject(good.url), tuesday: recipeSubject(next.url) },
  });
  await expect(
    store.savePlan({ ...changed.data, tuesday: recipeSubject(good.url) }, changed),
  ).rejects.toThrow("Choose a recipe");
});

it.each([
  "solid",
  "lws",
] as const)("rejects outside and auxiliary targets on %s", async (protocol) => {
  const { store, storage, good, container, planContainer } = await setup(protocol);
  const outside = await storage.create(storage.root, "", { contentType: "text/turtle" });
  const auxiliary = await storage.create(container, "", {
    name: "external.acl",
    contentType: "text/turtle",
  });
  const linked = await store.create({ ...good.data, name: "Advertised auxiliary" });
  const head = storage.head.bind(storage);
  vi.spyOn(storage, "head").mockImplementation(async (url, options) => {
    const result = await head(url, options);
    if (url !== container) return result;
    const links = new Map(result.links);
    links.set("acl", [{ target: linked.url, params: {} }]);
    return { ...result, links };
  });
  const write = vi.spyOn(storage, "write");
  for (const target of [outside, auxiliary, linked]) {
    await expect(store.update({ ...good, ...target }, data)).rejects.toMatchObject({
      code: "scope",
    });
  }
  const plan = { name: "week" };
  await expect(store.savePlan(plan, { ...outside, data: plan })).rejects.toMatchObject({
    code: "scope",
  });
  await expect(store.update({ ...good, url: planContainer }, data)).rejects.toMatchObject({
    code: "scope",
  });
  expect(write).not.toHaveBeenCalled();
});

it("rejects a server-assigned create follow-up outside its collection", async () => {
  const { store, storage } = await setup("lws");
  const other = await storage.create(storage.root, "", { contentType: "text/turtle" });
  vi.spyOn(storage, "create").mockResolvedValueOnce(other);
  const write = vi.spyOn(storage, "write");
  await expect(store.create(data)).rejects.toMatchObject({ code: "scope" });
  expect(write).not.toHaveBeenCalled();
});

it("refuses an auxiliary Solid filename before allocating it", async () => {
  const { store, storage } = await setup();
  const create = vi.spyOn(storage, "create");
  await expect(store.create(data, "external.acr")).rejects.toMatchObject({ code: "scope" });
  expect(create).not.toHaveBeenCalled();
});

it("preserves unrelated RDF and only replaces changed recipe predicates", async () => {
  const { store, storage, good } = await setup();
  // Fixture from a compatible producer with properties outside the generated profile.
  const external = `
    <#it> <http://schema.org/aggregateRating> <#aggregate>;
      <http://schema.org/nutrition> <#nutrition> .
    <#aggregate> <http://schema.org/ratingValue> 4.6 .
    <#nutrition> a <http://schema.org/NutritionInformation>;
      <http://schema.org/calories> "400 kcal";
      <http://schema.org/proteinContent> "20 g" .
  `;
  const original = await (await storage.read(good.url)).text();
  const written = await storage.write(good.url, original + external, {
    contentType: "text/turtle",
    ifMatch: good.etag as string,
  });
  const before = (await store.list()).recipes[0] as typeof good;
  expect(before.etag).toBe(written.etag);
  const updated = await store.update(before, {
    ...before.data,
    favourite: true,
    calories: undefined,
  });
  expect(updated.data.favourite).toBe(true);
  expect(updated.data.calories).toBeUndefined();
  expect((await store.list()).recipes).toEqual([updated]);
  const turtle = await (await storage.read(good.url)).text();
  expect(turtle).toContain("aggregateRating");
  expect(turtle).toContain("ratingValue");
  expect(turtle).toContain("proteinContent");
  expect(turtle).toContain("NutritionInformation");
  expect(turtle).toContain("schema.org/nutrition");
  expect(turtle).not.toContain("400 kcal");
});
