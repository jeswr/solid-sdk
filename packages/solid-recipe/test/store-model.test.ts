// AUTHORED-BY Codex GPT-6.3-Astra
import { expect, it, vi } from "vitest";

vi.mock(import("../src/generated/model.js"), async (importOriginal) => {
  const generated = await importOriginal();
  const { manifest } = generated.default;
  const entities = manifest.entities.filter((entity) => entity.name !== "Recipe");
  return {
    ...generated,
    default: { ...generated.default, manifest: { ...manifest, entities } },
  };
});

it("identifies the missing Recipe entity when the store loads", async () => {
  await expect(import("../src/store.js")).rejects.toThrow(
    "Generated model is missing the Recipe entity",
  );
});
