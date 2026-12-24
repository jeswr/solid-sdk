// AUTHORED-BY Claude Opus 5.6
import { checkOwnerOnly, type OwnerOnlyReason } from "@jeswr/pod-access";
import { createMemoryStorage } from "@jeswr/storage-client/memory";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { readSharedPicture, readSharedRecipe, recipeStore, serializeRecipe } from "../src/index.js";

vi.mock("@jeswr/pod-access", async (original) => ({
  ...(await original<typeof import("@jeswr/pod-access")>()),
  checkOwnerOnly: vi.fn(),
}));
const recipe = { name: "Soup", ingredients: ["2 tins beans"], instructions: ["Boil"] };
const reader = (change: Partial<OwnerOnlyReason> = {}): OwnerOnlyReason => ({
  subject: "agent",
  modes: ["read"],
  reason: "non-owner",
  ...change,
});
/** A box where only `open` has readers besides its owner. */
async function setup() {
  const storage = createMemoryStorage({ root: "https://pod.example/", protocol: "solid" });
  const { url: container } = await storage.create(storage.root, null, {
    kind: "container",
    name: "recipes",
  });
  const store = recipeStore(storage, container, container, "https://pod.example/profile#me");
  const saved = await store.create(recipe);
  const open = (at: string, ...reasons: OwnerOnlyReason[]) =>
    vi
      .mocked(checkOwnerOnly)
      .mockImplementation(async ({ url }) =>
        url === at ? { private: false, reasons } : { private: true },
      );
  return { storage, container, store, saved, open };
}
beforeEach(() => {
  vi.mocked(checkOwnerOnly).mockReset().mockResolvedValue({ private: true });
});

describe("a recipe its owner has shared", () => {
  it.each([
    ["a named reader", [reader()]],
    ["a named editor", [reader({ modes: ["read", "append", "write"] })]],
    ["a group", [reader({ subject: "group" })]],
    ["anyone with the link", [reader({ subject: "public" })]],
    ["people and the link", [reader(), reader({ subject: "public" })]],
  ])("can still be changed when it is open to %s", async (_who, reasons) => {
    const { store, saved, open } = await setup();
    open(saved.url, ...reasons);
    const changed = await store.update(saved, { ...recipe, favourite: true });
    expect(changed.data.favourite).toBe(true);
  });
  it.each([
    ["someone else controls it", [reader({ modes: ["read", "control"] })]],
    ["a group controls it", [reader({ subject: "group", modes: ["control"] })]],
    ["the public may change it", [reader({ subject: "public", modes: ["read", "write"] })]],
    ["everyone signed in may read it", [reader({ subject: "authenticated" })]],
    ["an app may read it", [reader({ subject: "origin/client-scoped" })]],
    ["its access can't be read", [reader({ subject: "unknown", modes: [], reason: "unknown" })]],
    ["a rule isn't understood", [reader({ reason: "unrepresentable" })]],
    ["a rule names no access", [reader({ modes: [] })]],
    ["one of several rules isn't sharing", [reader(), reader({ modes: ["control"] })]],
    ["the check gives no reason", []],
  ])("isn't changed when %s", async (_why, reasons) => {
    const { store, storage, saved, open } = await setup();
    open(saved.url, ...reasons);
    const write = vi.spyOn(storage, "write");
    await expect(store.update(saved, { ...recipe, rating: 4 })).rejects.toThrow("owner-only");
    expect(write).not.toHaveBeenCalled();
  });
  it("isn't changed when its access check fails", async () => {
    const { store, saved, container } = await setup();
    vi.mocked(checkOwnerOnly).mockImplementation(async ({ url }) => {
      if (url === container) return { private: true };
      throw new Error("offline");
    });
    await expect(store.update(saved, recipe)).rejects.toThrow("owner-only");
  });
  it("needs its folder to stay owner-only, whoever the recipe is shared with", async () => {
    const { store, saved, container, open } = await setup();
    open(container, reader());
    await expect(store.update(saved, recipe)).rejects.toThrow("owner-only");
  });
  it("never opens a new recipe, picture or meal plan", async () => {
    const { store, container } = await setup();
    vi.mocked(checkOwnerOnly).mockImplementation(async ({ url }) =>
      url.endsWith("/") ? { private: true } : { private: false, reasons: [reader()] },
    );
    await expect(store.create(recipe)).rejects.toThrow("owner-only");
    await expect(store.addPicture(new Blob(["a"], { type: "image/webp" }))).rejects.toThrow(
      "owner-only",
    );
    await expect(store.savePlan({ name: "2026-11-09" })).rejects.toThrow("owner-only");
    expect(container).toContain("recipes");
  });
});

describe("someone else's recipe", () => {
  const url = "https://alice.example/recipes/soup.ttl";
  const answer = (body: ConstructorParameters<typeof Response>[0], init: ResponseInit) =>
    vi.fn<typeof fetch>(async () => new Response(body, init));
  const turtle = { headers: { "content-type": "text/turtle" } };
  it("is read from its own address only", async () => {
    const fetch = answer(await serializeRecipe(url, recipe), turtle);
    expect(await readSharedRecipe(fetch, url)).toMatchObject({ name: "Soup" });
    expect(fetch.mock.calls.map(([input]) => String(input))).toEqual([url]);
  });
  it("is nothing when the file holds something else", async () => {
    expect(await readSharedRecipe(answer("<#a> <#b> <#c>.", turtle), url)).toBeUndefined();
    expect(await readSharedRecipe(answer("not turtle <<", turtle), url)).toBeUndefined();
  });
  it("keeps the status of a refusal, and stops at the size limit", async () => {
    await expect(readSharedRecipe(answer(null, { status: 401 }), url)).rejects.toMatchObject({
      status: 401,
    });
    const long = `# ${"a".repeat(1_048_577)}`;
    await expect(readSharedRecipe(answer(long, turtle), url)).rejects.toMatchObject({
      code: "payload-too-large",
    });
  });
  it("shows only a real picture format", async () => {
    const at = "https://alice.example/recipes/pictures/a.png";
    const png = answer("png", { headers: { "content-type": "image/png" } });
    expect((await readSharedPicture(png, at)).type).toBe("image/png");
    const svg = answer("<svg/>", { headers: { "content-type": "image/svg+xml" } });
    await expect(readSharedPicture(svg, at)).rejects.toMatchObject({ code: "unsupported" });
  });
});
