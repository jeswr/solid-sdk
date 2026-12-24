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
- `lib/sharing.ts`: who can open a recipe and its picture, from each file's own access rules.
  `components/share-recipe.tsx` holds the dialog and what the recipe's page says about sharing.
- `lib/shared-recipe.ts` and `components/shared-recipe.tsx`: a recipe in someone else's pod, to cook
  from and copy. `/recipes/view` shows it without an account; with one, it opens in Recipes, which
  keeps a list of them on this device.
- `lib/shopping.ts`: which meals to shop for, and "Send to Tasks", which adds tasks to a project
  called Shopping through the Tasks store and skips items already open there.
- `lib/import-file.ts` and `lib/import-zip.ts`: every recipe in the files of Paprika, Mela, Recipe
  Keeper, Nextcloud Cookbook, Tandoor and Mealie, or in JSON and pages, with size limits throughout.
  `lib/export.ts` writes "Download all recipes", a zip of schema.org JSON and photos that reads back.
- `state/import-run.ts` runs one import over `addAll` and `removeAll` of `state/import-recipes.ts`,
  eight recipes at a time, and `components/import-*.tsx` show it. It carries on while its dialog is
  closed, and stops when Recipes is left.

## Behaviour to keep

- One recipe per day: that is the stored meal plan. Moving a meal onto a planned day swaps them.
- Deleting a recipe happens at once and offers Undo. It names the days it was planned for, clears
  them, and removes its picture once no other recipe uses it. A duplicate shares the picture.
- Importing from a link happens on a click and tells the person plainly when the site refuses;
  most recipe sites do, because browsers need their permission. The alternatives are the page's
  text, its source, or a saved file. One recipe opens in the form before it is saved.
- Several recipes open in a list to choose from. Those already in the box start unticked, and those
  that can't be read are named. Every recipe added passes the same access checks as one saved by hand.
- One failure doesn't stop the rest of an import. What failed is named, and "Try again" adds only
  that. One Undo removes everything the import added, and leaves what was changed or planned since.
- The box, plans, new recipes and new pictures need verified owner-only access. A single recipe or
  picture may also be open to people, groups or the link that its owner chose in the Share dialog.
  Anything else, and access that can't be read, refuses the save.
- Opening or saving never changes who can open something. The one exception is a new photo on a
  shared recipe: the form says that it is shared too, before it is saved.
- A picture stays shared while a shared recipe shows it. When a recipe and its picture have come
  apart, the recipe's page says so and puts it right with one press.
- Undo gives a deleted recipe the access it had. When that couldn't be read, it comes back private
  and the message says so.
- A recipe in another pod is read without the reader's account until they agree, and is untrusted:
  its size is bounded, and links and pictures must be `http(s)`.
- Recipes that are open stay usable offline. Saving waits for a connection.

`test/recipes*` covers `lib`, `state` and the main journeys; `e2e/recipes.spec.ts` drives them
in a browser on a phone and a desktop, with axe checks. `e2e/recipes-import.spec.ts` does the same for
importing and downloading a collection, with made-up files in `e2e/recipes-import-files.ts`.
