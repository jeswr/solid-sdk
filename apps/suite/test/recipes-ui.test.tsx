// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
import "./drive-ui-dom";

import {
  applyMealPlanOperations,
  type PlanRecord,
  type RecipeData,
  type RecipeRecord,
  type RecipeStore,
} from "@jeswr/solid-recipe";
import { toast } from "@jeswr/suite-ui";
import { type ReactNode, useSyncExternalStore } from "react";
import { renderToString } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import { RecipeForm } from "../src/apps/recipes/components/recipe-form";
import { RecipesApp } from "../src/apps/recipes/components/recipes-app";
import { HOME, type RecipesRoute, routeHref } from "../src/apps/recipes/lib/address";
import { recipeFromForm, shortDay } from "../src/apps/recipes/lib/recipes";
import { useDevice } from "../src/apps/recipes/state/device";
import { createPictures, type RecipePictures } from "../src/apps/recipes/state/pictures";
import { createRecipeState, type RecipeState } from "../src/apps/recipes/state/recipe-state";
import { act, click, h, key, mount } from "./drive-ui-dom";

const frame: { search?: { onSubmit?: (query: string) => void } | undefined } = {};
let currentState: RecipeState;
let currentPictures: RecipePictures;
// Sharing has its own tests, against a pod's own access rules.
const currentSharing = {
  check: async () => ({ access: undefined, picture: { hidden: false, exposed: false } }),
};
const session = { webId: "https://pod.example/profile#me", storageUrl: "https://pod.example/" };
vi.mock("../src/apps/recipes/state/recipes-context", () => ({
  RecipesProvider: ({ children }: { children: ReactNode }) => children,
  RecipeReaderProvider: ({ children }: { children: ReactNode }) => children,
  useRecipeReader: () => ({ webId: session.webId, pictures: currentPictures }),
  useRecipes: () => ({
    ...useSyncExternalStore(currentState.subscribe, currentState.getSnapshot),
    actions: currentState,
    pictures: currentPictures,
    sharing: currentSharing,
    session,
  }),
}));
// Next.js keeps useSearchParams in step with the history API; so does this.
const moved = new Set<() => void>();
vi.stubGlobal("location", window.location);
vi.stubGlobal("history", {
  pushState: (...args: Parameters<History["pushState"]>) => {
    window.history.pushState(...args);
    for (const listener of moved) listener();
  },
  replaceState: (...args: Parameters<History["replaceState"]>) => {
    window.history.replaceState(...args);
    for (const listener of moved) listener();
  },
});
vi.mock("next/navigation", () => ({
  useSearchParams: () =>
    new URLSearchParams(
      useSyncExternalStore(
        (listener) => {
          moved.add(listener);
          return () => moved.delete(listener);
        },
        () => window.location.search,
      ),
    ),
}));
vi.mock("@/lib/session/pod-session", () => ({
  PodSessionProvider: ({ children }: { children: ReactNode }) => children,
  usePodSessionState: () => ({ status: "ready", session: { webId: "demo", storageUrl: "demo" } }),
}));
vi.mock("@/shell/app-frame", () => ({
  AppSessionGuard: ({ children }: { children: ReactNode }) => children,
  AppFrame: ({
    children,
    actions,
    search,
  }: {
    children: ReactNode;
    actions: ReactNode;
    search: typeof frame.search;
  }) => {
    frame.search = search;
    return h("main", {}, actions, children);
  },
  AppHeading: ({ children }: { children: ReactNode }) => h("h1", { children }),
}));
vi.mock("@/shell/sync/connection-state", () => ({ useConnectionState: () => "online" }));

const data: RecipeData = {
  name: "Test soup",
  ingredients: ["2 eggs"],
  instructions: ["Mix", "Serve"],
  favourite: false,
};
const record: RecipeRecord = { url: "https://pod.example/recipes/soup", etag: '"1"', data };
beforeEach(() => {
  localStorage.clear();
  window.history.replaceState(null, "", "/recipes");
});
function setup(
  recipes: RecipeRecord[] = [record],
  skipped: { url: string; reason: "invalid-data" }[] = [],
) {
  const store = {
    container: "https://pod.example/recipes/",
    list: vi.fn(async () => ({ recipes, plans: [], skipped })),
    create: vi.fn(),
    update: vi.fn(async (original, next) => ({ ...original, data: next, etag: '"2"' })),
    savePlan: vi.fn(async (next) => ({
      url: "https://pod.example/recipes/p",
      etag: '"1"',
      data: next,
    })),
    remove: vi.fn(async () => undefined),
    ownsPicture: (url) => url.startsWith("https://pod.example/"),
    addPicture: vi.fn(),
    readPicture: vi.fn(),
    removePicture: vi.fn(),
    changePlan: vi.fn(async (week, operations, known) => ({
      url: "https://pod.example/recipes/p",
      etag: '"1"',
      data: applyMealPlanOperations((known as PlanRecord)?.data ?? { name: week }, operations),
    })),
    readShoppingList: vi.fn(),
    changeShoppingList: vi.fn(),
  } satisfies RecipeStore;
  currentState = createRecipeState(store, vi.fn());
  currentPictures = createPictures(store);
  return store;
}
async function type(field: Element, value: string) {
  const prototype = field.tagName === "INPUT" ? HTMLInputElement : window.HTMLTextAreaElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(prototype.prototype, "value")?.set?.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const visit = (route: Partial<RecipesRoute>) =>
  window.history.replaceState(null, "", routeHref({ ...HOME, ...route }));
const labelled = (host: Element, label: string) => {
  const element = host.querySelector(`[aria-label="${label}"]`);
  if (!element) throw new Error(`Missing control: ${label}`);
  return element;
};
const button = (host: Element, name: string) => {
  const element = [...host.querySelectorAll("button, a")].find((item) => item.textContent === name);
  if (!element) throw new Error(`Missing button: ${name}`);
  return element;
};
it.each([
  ["loads a bounded picture", "https://93.184.216.34/soup.png", 4, "loaded"],
  ["refuses an oversized picture", "https://93.184.216.34/soup.png", 10_485_761, "refused"],
  ["blocks loopback", "https://127.0.0.1/soup.png", 4, "blocked"],
] as const)("%s only after the person asks for web pictures", async (_test, image, bytes, outcome) => {
  const transport = vi.fn(
    async () => new Response(new Uint8Array(bytes), { headers: { "content-type": "image/png" } }),
  );
  const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(transport);
  const create = vi.spyOn(URL, "createObjectURL");
  try {
    setup([{ ...record, data: { ...data, image } }]);
    await currentState.refresh();
    const view = await mount(h(RecipesApp));
    expect(transport).not.toHaveBeenCalled();
    expect(view.host.innerHTML).not.toContain(image);
    await click(button(view.host, "Load pictures"));
    await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
    if (outcome === "blocked") expect(transport).not.toHaveBeenCalled();
    else
      expect(transport).toHaveBeenCalledExactlyOnceWith(
        image,
        expect.objectContaining({
          credentials: "omit",
          redirect: "manual",
          referrerPolicy: "no-referrer",
        }),
      );
    expect(view.host.querySelector("img")?.getAttribute("src") ?? "").toBe(
      outcome === "loaded" ? create.mock.results[0]?.value : "",
    );
    await view.unmount();
    // The choice holds for the whole box, on this device, until it is changed back.
    const again = await mount(h(RecipesApp));
    await click(button(again.host, "Stop loading them"));
    expect(again.host.querySelector("img")).toBeNull();
  } finally {
    fetch.mockRestore();
    create.mockRestore();
  }
});

it("keeps servings, ticked ingredients and the step after a favourite write and a reload", async () => {
  const store = setup();
  await currentState.refresh();
  let view = await mount(h(RecipesApp));
  await click(button(view.host, "Test soup"));
  // Without a yield to count in, servings are a multiple of the recipe, by halves.
  await click(labelled(view.host, "Make more"));
  await click(labelled(view.host, "Make more"));
  expect(view.host.textContent).toContain("2× recipe");
  expect(view.host.textContent).toContain("4 eggs");
  const ingredient = view.host.querySelector("#ingredient-0") as Element;
  await click(ingredient);
  await click(labelled(view.host, "Add to favourites"));
  expect(store.update).toHaveBeenCalled();
  expect(currentState.getSnapshot().recipes[0]?.data.modified).toBeInstanceOf(Date);
  expect(view.host.querySelector("#ingredient-0")).toBe(ingredient);
  expect(ingredient.getAttribute("aria-checked")).toBe("true");
  await click(button(view.host, "Start cooking"));
  expect(document.body.textContent).toContain("Step 1 of 2");
  await click(button(document.body, "Next step"));
  expect(document.body.textContent).toContain("Step 2 of 2");
  await view.unmount();
  view = await mount(h(RecipesApp));
  expect(document.body.textContent).toContain("Step 2 of 2");
  expect(document.querySelector("#cook-ingredient-0")?.getAttribute("aria-checked")).toBe("true");
  expect(document.body.textContent).toContain("4 eggs");
  await act(async () => {
    document
      .querySelector(".recipes-cook")
      ?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
  });
  expect(document.body.textContent).toContain("Step 1 of 2");
});

// The card of a recipe that was still being saved used to crash the page: its temporary address
// can't go in a link.
it("shows a new recipe in the box while it is being saved, then opens it", async () => {
  const store = setup();
  let finish: (value: RecipeRecord) => void = () => {};
  store.create.mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  await currentState.refresh();
  const view = await mount(h(RecipesApp));
  await act(async () => currentState.save({ ...data, name: "Toast" }));
  expect(button(view.host, "Toast").getAttribute("href")).toBe("/recipes");
  await act(async () =>
    finish({ ...record, url: `${record.url}2`, data: { ...data, name: "Toast" } }),
  );
  await click(button(view.host, "Toast"));
  expect(view.host.querySelector("h1")?.textContent).toBe("Toast");
});

it("starts and stops several timers from the words of a step", async () => {
  const steps = ["Simmer for 20 minutes, then rest for 5 minutes."];
  setup([{ ...record, data: { ...data, instructions: steps } }]);
  await currentState.refresh();
  visit({ recipe: record.url, cook: true });
  await mount(h(RecipesApp));
  await click(button(document.body, "Start 20 min timer"));
  await click(button(document.body, "Start 5 min timer"));
  const timers = () => document.querySelectorAll(".recipes-timers li").length;
  expect(timers()).toBe(2);
  expect(document.querySelector(".recipes-timer-time")?.textContent).toMatch(/^(20:00|19:59)$/);
  await click(labelled(document.body, "Cancel Rest, step 1"));
  expect(timers()).toBe(1);
});

it("deletes at once, names the planned days, and puts the recipe back", async () => {
  const store = setup();
  store.create.mockImplementation(async (next: RecipeData) => ({ ...record, data: next }));
  await currentState.refresh();
  currentState.changeMeals("2026-12-21", [
    { op: "addDish", day: "thursday", meal: "dinner", recipe: `${record.url}#it` },
  ]);
  await vi.waitFor(() => expect(currentState.getSnapshot().pending).toBe(0));
  visit({ recipe: record.url });
  const shown = vi.spyOn(toast, "success");
  const view = await mount(h(RecipesApp));
  const planned = shortDay("2026-12-24");
  expect(view.host.textContent).toContain(`In your meal plan: ${planned}`);
  await act(async () => {
    labelled(view.host, "More actions").dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
    );
  });
  const item = [...document.querySelectorAll("[role=menuitem]")].find(
    (entry) => entry.textContent === "Delete",
  );
  await click(item as Element);
  await vi.waitFor(() => expect(store.remove).toHaveBeenCalledOnce());
  expect(window.location.search).toBe("");
  await vi.waitFor(() =>
    expect(shown).toHaveBeenCalledWith(
      "Deleted 'Test soup'",
      expect.objectContaining({ description: `It was planned for ${planned}.` }),
    ),
  );
  expect(currentState.getSnapshot().recipes).toEqual([]);
  const [, { action }] = shown.mock.lastCall as unknown as [
    string,
    { action: { onClick: () => void } },
  ];
  await act(async () => action.onClick());
  await vi.waitFor(() => expect(currentState.getSnapshot().pending).toBe(0));
  expect(button(view.host, "Test soup")).toBeTruthy();
  expect(currentState.getSnapshot().plans[0]?.data.thursday).toBe(`${record.url}#it`);
});

// The box had a second search field of its own, under the one in the header.
it("filters the box from the header's search, and clears it from the page", async () => {
  setup([record, { ...record, url: `${record.url}2`, data: { ...data, name: "Toast" } }]);
  await currentState.refresh();
  visit({ view: "plan" });
  const view = await mount(h(RecipesApp));
  await act(async () => frame.search?.onSubmit?.("toa"));
  expect(view.host.querySelector("input[type=search]")).toBeNull();
  expect(view.host.textContent).not.toContain("Test soup");
  expect(button(view.host, "Toast")).toBeTruthy();
  await click(labelled(view.host, "Clear the search for toa"));
  expect(button(view.host, "Test soup")).toBeTruthy();
});

// The floating button covered the pages where there is something else to press.
it("offers a new recipe on phones only over the box and the meal plan", async () => {
  setup();
  await currentState.refresh();
  const view = await mount(h(RecipesApp));
  const floating = () => view.host.querySelector(".create-button-phone");
  expect(floating()).toBeTruthy();
  await click(floating() as Element);
  expect(floating()).toBeNull();
  await view.unmount();
  visit({ recipe: record.url, cook: true });
  const cooking = await mount(h(RecipesApp));
  expect(cooking.host.querySelector(".create-button-phone")).toBeNull();
});

// Escape, a click outside and the X threw away a pasted recipe.
it("asks before the import dialog closes with something in it", async () => {
  setup();
  await currentState.refresh();
  const view = await mount(h(RecipesApp));
  const dialog = () => document.querySelector("[role=dialog]");
  const pressEscape = () => key(document.activeElement ?? document.body, "Escape");
  const load = async () =>
    click(
      [...document.querySelectorAll("button")].find(
        (item) => item.textContent === "Import",
      ) as Element,
    );
  await load();
  await pressEscape();
  expect(dialog()).toBeNull();
  await load();
  await type(document.querySelector("#recipe-import-source") as Element, "Leek soup");
  await pressEscape();
  expect(document.querySelector("[role=alertdialog]")?.textContent).toContain(
    "Discard this import?",
  );
  await click(button(document.body, "Keep editing"));
  expect((document.querySelector("#recipe-import-source") as HTMLTextAreaElement).value).toBe(
    "Leek soup",
  );
  await pressEscape();
  await click(button(document.body, "Discard"));
  expect(dialog()).toBeNull();
  await view.unmount();
});
// A save that failed after the form had been closed lost the recipe.
it("asks before a changed recipe closes, also while it is being saved", async () => {
  setup();
  const onClose = vi.fn();
  const form = (saving: boolean) =>
    h(RecipeForm, {
      title: "Edit recipe",
      initial: data,
      offline: false,
      saving,
      onSave: vi.fn(),
      onClose,
    });
  const view = await mount(form(false));
  await type(document.querySelector("#recipe-name") as Element, "Leek soup");
  await view.render(form(true));
  await click(button(document.body, "Cancel"));
  expect(onClose).not.toHaveBeenCalled();
  expect(document.body.textContent).toContain("Discard your changes?");
  await click(button(document.body, "Discard"));
  expect(onClose).toHaveBeenCalledOnce();
});

it("shows a quiet skipped-file notice while keeping valid recipes available", async () => {
  setup([record], [{ url: "https://pod.example/recipes/bad", reason: "invalid-data" }]);
  await currentState.refresh();
  const view = await mount(h(RecipesApp));
  expect(view.host.querySelector('[role="status"]')?.textContent).toMatch(
    /could(n't| not) be read/,
  );
  expect(button(view.host, "Test soup")).toBeTruthy();
});

it("renders on the server without the device's memory", () => {
  function Consumer() {
    const [value] = useDevice("me", "x", (stored) => String(stored));
    return h("p", { children: value });
  }
  expect(renderToString(h(Consumer))).toContain("undefined");
});

it("accepts the fractional minutes it displays when editing a PT45S recipe", async () => {
  setup();
  await mount(
    h(RecipeForm, {
      title: "Edit recipe",
      initial: { ...data, prepTime: "PT45S", cookTime: "PT1M30S", totalTime: "PT2M15S" },
      offline: false,
      saving: false,
      onSave: vi.fn(),
      onClose: vi.fn(),
    }),
  );
  const form = new FormData();
  form.set("name", data.name);
  for (const name of ["prepTime", "cookTime", "totalTime"]) {
    const input = document.getElementById(`recipe-${name}`) as HTMLInputElement;
    expect(input.step).toBe("any");
    expect(input.checkValidity()).toBe(true);
    form.set(name, input.value);
  }
  expect(recipeFromForm(form)).toMatchObject({
    prepTime: "PT45S",
    cookTime: "PT1M30S",
    totalTime: "PT2M15S",
  });
});
