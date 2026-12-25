// AUTHORED-BY Claude Opus 5.6
import { createMemoryStorage } from "@jeswr/storage-client/memory";
import { expect, it, vi } from "vitest";
import {
  MAX_NOTE_LENGTH,
  parseRecipe,
  readSharedRecipe,
  recipeStore,
  serializeRecipe,
} from "../src/index.js";

vi.mock("@jeswr/pod-access", async (original) => ({
  ...(await original<typeof import("@jeswr/pod-access")>()),
  checkOwnerOnly: vi.fn(async () => ({ private: true })),
}));
const url = "https://alice.example/recipes/soup.ttl";
const recipe = { name: "Soup", ingredients: [], instructions: [] };
const note = 'Less salt.\n\nThe children like it with "stars".';

it("keeps the cook's notes, changes them and clears them", async () => {
  const storage = createMemoryStorage({ root: "https://pod.example/", protocol: "solid" });
  const { url: box } = await storage.create(storage.root, null, {
    kind: "container",
    name: "recipes",
  });
  const store = recipeStore(storage, box, box, "https://pod.example/profile#me");
  const saved = await store.create({ ...recipe, note });
  expect(saved.data.note).toBe(note);
  const changed = await store.update(saved, { ...saved.data, note: "More salt." });
  expect((await store.list()).recipes[0]?.data.note).toBe("More salt.");
  const cleared = await store.update(changed, { ...changed.data, note: undefined });
  expect(cleared.data).not.toHaveProperty("note");
});
it("refuses notes that are too long, and cuts them short in a recipe someone shared", async () => {
  const longest = "a".repeat(MAX_NOTE_LENGTH);
  const body = await serializeRecipe(url, { ...recipe, note: longest });
  expect((await parseRecipe(url, body))?.note).toBe(longest);
  await expect(serializeRecipe(url, { ...recipe, note: `${longest}a` })).rejects.toThrow(
    "Keep your notes to 10,000 characters",
  );
  const fetch = async () =>
    new Response(body.replace(longest, `${longest}${longest}`), {
      headers: { "content-type": "text/turtle" },
    });
  expect((await readSharedRecipe(fetch, url))?.note).toBe(longest);
});
