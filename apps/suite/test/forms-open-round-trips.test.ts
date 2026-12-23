// AUTHORED-BY Claude Opus 5.6
import { expect, it } from "vitest";
import { openForms } from "../src/apps/forms/lib/data/open-store";
import { countedPod } from "./open-round-trips";

it("reopens Forms with its reads side by side", async () => {
  const { counted, session } = await countedPod();
  await openForms(session());
  counted.reset();

  const { store } = await openForms(session());
  const { forms, skipped } = await store.list();

  expect(skipped).toEqual([]);
  expect(forms.length).toBeGreaterThan(1);
  expect(counted.trips.length).toBeLessThanOrEqual(5);
});
