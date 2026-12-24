<!-- AUTHORED-BY Codex (GPT-6.1 Sol) -->
<!-- AUTHORED-BY Codex GPT-6 -->
<!-- AUTHORED-BY Claude Opus 5.6 -->
# Recipes

`/recipes` holds a recipe box, a meal plan and a shopping list over
[`@jeswr/solid-recipe`](../../../../../packages/solid-recipe/README.md). Demo mode seeds
fictional recipes, their illustrations and a week's plan through the same store that a live
pod uses.

## Where things are

- `lib/address.ts`: the address is the state. The view, open recipe, cook mode, servings, week,
  filters and sort are query parameters, changed through the history API so that moving about
  needs no request and works without a connection.
- `state/recipe-state.ts`: paints changes at once and saves them one at a time. A failed change
  is dropped and the rest are recomputed from what the pod confirmed.
- `state/device.ts`: what belongs to this device and not the pod, kept per account in
  localStorage and removed on signing out: shopping ticks and choices, cooking progress, timers,
  units, and whether to load web pictures.
- `state/pictures.ts`: pictures in the pod show by themselves. Pictures on other websites are
  fetched, without credentials or a referrer, only after the person chooses "Load pictures" or
  "Save a copy of the picture to my pod".
- `lib/kitchen.ts`: where each recipe has got to, and the running timers. `components/alarm.ts`
  sounds them while Recipes is open.
- `lib/shopping.ts`: which meals to shop for, and "Send to Tasks", which adds tasks to a project
  called Shopping through the Tasks store and skips items already open there.

## Behaviour to keep

- One recipe per day: that is the stored meal plan. Moving a meal onto a planned day swaps them.
- Deleting a recipe asks first, names the days it is planned for, clears them, and removes its
  picture once no other recipe uses it. A duplicate shares the picture.
- Importing from a link happens on a click and tells the person plainly when the site refuses;
  most recipe sites do, because browsers need their permission. The alternatives are the page's
  text, its source, or a saved file. Every import opens in the form before it is saved.
- Recipe, plan and picture writes need verified owner-only access.
- Recipes that are open stay usable offline. Saving waits for a connection.

`test/recipes*` covers `lib`, `state` and the main journeys; `e2e/recipes.spec.ts` drives them
in a browser on a phone and a desktop, with axe checks.
