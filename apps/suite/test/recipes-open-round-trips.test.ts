// AUTHORED-BY Claude Opus 5.6
import { expect, it } from "vitest";
import { SAMPLE_RECIPES } from "../src/apps/recipes/demo/sample";
import { RecipesProvider, useRecipes } from "../src/apps/recipes/state/recipes-context";
import type { PodSession } from "../src/lib/session/pod-session";
import { h, mount } from "./drive-ui-dom";
import { countedPod, repeatedReads, until } from "./open-round-trips";

async function open(session: PodSession) {
  let current: ReturnType<typeof useRecipes> | undefined;
  function Consumer() {
    current = useRecipes();
    return null;
  }
  const view = await mount(h(RecipesProvider, { session, children: h(Consumer) }));
  await until(() => current?.status === "ready");
  return { view, recipes: current?.recipes ?? [], plans: current?.plans ?? [] };
}

it.each([
  ["demo", 5],
  ["solid", 9],
] as const)("reopens a %s recipe box in a few round trips, reading each file once", async (mode, most) => {
  const { counted, session } = await countedPod();
  // The first opening finds an empty pod: it makes both folders and seeds the samples.
  const first = await open(session());
  expect(first.recipes).toHaveLength(SAMPLE_RECIPES.length);
  await first.view.unmount();
  await new Promise((resolve) => setTimeout(resolve, 300));

  counted.reset();
  const again = await open(session(mode));
  expect(again.recipes).toHaveLength(SAMPLE_RECIPES.length);
  expect(again.plans).toHaveLength(1);
  expect(counted.trips.length).toBeLessThanOrEqual(most);
  // Registration in the Type Index finishes behind the content.
  await new Promise((resolve) => setTimeout(resolve, 300));
  expect(repeatedReads(counted.trips)).toEqual([]);
  await again.view.unmount();
});
