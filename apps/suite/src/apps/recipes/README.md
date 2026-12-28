<!-- AUTHORED-BY Codex (GPT-6.1 Sol) -->
<!-- AUTHORED-BY Codex GPT-6 -->
<!-- AUTHORED-BY Claude Opus 5.6 -->
<!-- AUTHORED-BY GPT-6.3-Astra (OpenAI Codex) -->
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
  localStorage and removed on signing out: a copy of the shopping list, ticks for a single recipe,
  cooking progress, timers, units, and whether to load web pictures.
- `state/shopping-state.ts`: the one shopping list, kept in the pod. A change shows at once, waits
  in localStorage under `recipes:list-changes:`, and goes to the pod with the others made in the
  same moment. It is tried again when the connection comes back, also after a reload or after
  signing out and in. On storage that can't hold a list it stays on the device, and says so.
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
- `state/box-copy.ts`: this week's and next week's plans with their recipes, kept on the device. When
  the pod can't be reached on opening, Recipes shows these to cook and shop from, read only apart
  from the shopping list, and opens the box as soon as the pod answers.
- `lib/meals.ts`: a week's dishes in the order they are eaten, today's, and how to undo a change.
- `components/recipe-notes.tsx` and `lib/note-draft.ts`: a person's notes on a recipe, on its page and
  after cooking. What is being typed is kept on the device under `recipes:note-drafts:`, with the
  notes it started from, until the pod has it.
- `lib/shopping.ts`: which meals to shop for, the lines of a week's list, and "Send to Tasks", which adds tasks to a project
  called Shopping through the Tasks store and skips items already open there.
- `lib/import-file.ts` and `lib/import-zip.ts`: every recipe in the files of Paprika, Mela, Recipe
  Keeper, Nextcloud Cookbook, Tandoor and Mealie, or in JSON and pages, with size limits throughout.
  `lib/export.ts` writes "Download all recipes", a zip of schema.org JSON and photos that reads back.
- `state/import-run.ts` runs one import over `addAll` and `removeAll` of `state/import-recipes.ts`,
  eight recipes at a time, and `components/import-*.tsx` show it. It carries on while its dialog is
  closed, and stops when Recipes is left.

## Behaviour to keep

- A day has breakfast, lunch and dinner, each with up to ten recipes. Dinner is the usual one: other
  meals show only once they are planned, so a plain week stays short. A dish moves to any day of
  its week or the next, and joins what is there. Nothing is ever swapped or replaced unless the person asks.
- Changes to a plan are merged with what another device planned meanwhile.
- "Copy last week" is offered only for an empty week.
- Something typed into the shopping list is there in every week until it is ticked and cleared. A
  tick on something the meals need belongs to that week and amount, so needing more shows it
  again. When the same thing is typed and needed, both lines stay and the typed one says so.
- A recipe can be put on this week's list without being planned. It is counted with the meals.
  Its ticks carry over and stay in step where the week needs the same amount. If another meal
  needs more, buying the smaller amount leaves the week's line unchecked.
  Undo cancels that addition by its ID while it waits. During a write the list copy keeps
  that ID so even another tab can finish the Undo if this one closes. Once the pod confirms
  the write, the copy records which ticks and amounts actually changed. Undo restores only
  those fields and leaves later edits alone.
- Ticking never waits for the pod and is never refused offline. The list and the note editor
  warn when browser storage is full or blocked. Those edits only last in the open tab until saved.
- Opening the list writes nothing. Ticks of weeks older than twelve go along with the next change.
- Notes that changed somewhere else are never replaced unseen: both versions show, and the person
  chooses. A note that couldn't be saved is there again when the recipe is opened.
- Notes are part of the recipe, so anyone it is shared with can read them, and the Share dialog
  and the notes say so. A copy of someone else's recipe leaves their notes out.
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
- What the device kept shows only when the pod can't be reached, never when it refuses, and goes on
  signing out.
- Recipes that are open stay usable offline. Saving waits for a connection, except for the
  shopping list.

`test/recipes*` covers `lib`, `state` and the main journeys. `e2e/recipes.spec.ts` drives them in a
browser on a phone and a desktop, with axe checks, and `e2e/recipes-import.spec.ts` does the same for
importing and downloading a collection, with made-up files in `e2e/recipes-import-files.ts`.
`e2e/live/recipes*.spec.ts` run against a real server, among them one shopping list on two devices.
