// AUTHORED-BY GPT-6.3 Astra
import type { StoredSite } from "@jeswr/solid-publish";
import { toast } from "@jeswr/suite-ui";
import { afterEach, expect, it, vi } from "vitest";
import { deleteSite } from "../src/apps/publish/components/deleting";
import type { PublishWorkspace } from "../src/apps/publish/state/workspace";

afterEach(() => vi.restoreAllMocks());

it("keeps the explanation on screen when a private site stays in place", async () => {
  const dismiss = vi.spyOn(toast, "dismiss");
  const workspace = { trashSite: async () => undefined } as unknown as PublishWorkspace;
  expect(await deleteSite(workspace, { url: "", data: { name: "Notes" } } as StoredSite)).toBe(
    false,
  );
  expect(dismiss).not.toHaveBeenCalled();
});
