// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import "./drive-ui-dom";

import {
  applyMealPlanOperations,
  applyShoppingListOperations,
  EMPTY_SHOPPING_LIST,
  type PlanRecord,
  type RecipeData,
  type RecipeRecord,
  type RecipeStore,
} from "@jeswr/solid-recipe";
import { StorageError } from "@jeswr/storage-client";
import { toast } from "@jeswr/suite-ui";
import { type ReactNode, useSyncExternalStore } from "react";
import { renderToString } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { RecipeForm } from "../src/apps/recipes/components/recipe-form";
import { RecipesApp } from "../src/apps/recipes/components/recipes-app";
import { RecipeShoppingList } from "../src/apps/recipes/components/shopping-list";
import { HOME, type RecipesRoute, routeHref } from "../src/apps/recipes/lib/address";
import { isoDay, recipeFromForm, shortDay, weekDays } from "../src/apps/recipes/lib/recipes";
import { extraKey, tickRow, weekList } from "../src/apps/recipes/lib/shopping";
import { noteKey, readDevice, useDevice } from "../src/apps/recipes/state/device";
import { createPictures, type RecipePictures } from "../src/apps/recipes/state/pictures";
import { createRecipeState, type RecipeState } from "../src/apps/recipes/state/recipe-state";
import { createShoppingState, type ShoppingState } from "../src/apps/recipes/state/shopping-state";
import { act, click, h, key, mount } from "./drive-ui-dom";

const frame: { search?: { onSubmit?: (query: string) => void } | undefined } = {};
let currentState: RecipeState;
let currentPictures: RecipePictures;
let shopping: ShoppingState;
// Sharing has its own tests, against a pod's own access rules.
const currentSharing = {
  check: async () => ({ access: undefined, picture: { hidden: false, exposed: false } }),
};
const session = { webId: "https://pod.example/profile#me", storageUrl: "https://pod.example/" };
vi.mock("../src/apps/recipes/state/recipes-context", () => ({
  RecipesProvider: ({ children }: { children: ReactNode }) => children,
  RecipeReaderProvider: ({ children }: { children: ReactNode }) => children,
  useRecipeReader: () => ({ webId: session.webId, pictures: currentPictures }),
  useShopping: () => ({
    ...shopping,
    ...useSyncExternalStore(shopping.subscribe, shopping.getSnapshot),
  }),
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
  useRouter: () => ({}),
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
const network = vi.hoisted(() => ({ state: "online" }));
vi.mock("@/shell/sync/connection-state", () => ({ useConnectionState: () => network.state }));

const data: RecipeData = {
  name: "Test soup",
  ingredients: ["2 eggs"],
  instructions: ["Mix", "Serve"],
  favourite: false,
};
const record: RecipeRecord = { url: "https://pod.example/recipes/soup", etag: '"1"', data };
beforeEach(() => {
  localStorage.clear();
  network.state = "online";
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
  "before sending",
  "after saving",
])("undoing a recipe %s keeps another recipe's matching tick on the pod", async (when) => {
  const stew = {
    ...record,
    url: `${record.url}-stew`,
    data: { ...data, name: "Stew", ingredients: ["2 carrots"] },
  };
  const soup = { ...record, data: { ...data, ingredients: ["2 carrots", "1 onion"] } };
  const box = [soup, stew];
  setup(box);
  await currentState.refresh();
  const today = isoDay(new Date());
  const week = weekDays(today)[0] as string;
  const list = applyShoppingListOperations(EMPTY_SHOPPING_LIST, [
    { op: "setAmount", key: extraKey(week, stew.url), amount: 1 },
  ]);
  const [carrots] = weekList(undefined, box, week, today, list).rows;
  if (!carrots) throw new Error("Missing carrots");
  const before = applyShoppingListOperations(list, tickRow(carrots, true));
  let saved = before;
  const changeShoppingList: RecipeStore["changeShoppingList"] = async (changes) => {
    saved = applyShoppingListOperations(
      saved,
      typeof changes === "function" ? changes(saved) : changes,
    );
    return saved;
  };
  const write = vi.fn(changeShoppingList);
  shopping = createShoppingState(
    {
      shoppingListUrl: `${session.storageUrl}recipes/shopping/list.ttl`,
      readShoppingList: vi.fn(async () => saved).mockRejectedValueOnce(new TypeError("offline")),
      changeShoppingList: write,
    },
    session,
    vi.fn(),
  );
  const shown = vi.spyOn(toast, "success");
  shopping.open();
  await vi.waitFor(() => expect(shopping.getSnapshot().status).toBe("error"));
  const view = await mount(
    h(RecipeShoppingList, { route: HOME, go: vi.fn(), only: soup, offline: true }),
  );
  try {
    await click(labelled(view.host, "2 carrots"));
    await click(labelled(view.host, "1 onion"));
    await click(button(view.host, "Add to shopping list"));
    expect(shopping.getSnapshot().waiting).toBe(3);
    if (when === "after saving") {
      await act(() => shopping.retry());
      expect(saved.got).toHaveLength(2);
    }
    const action = shown.mock.lastCall?.[1]?.action;
    if (!action || typeof action !== "object" || !("onClick" in action))
      throw new Error("Missing shopping list action");
    const undo = await mount(h("button", { onClick: action.onClick }, action.label));
    await click(button(undo.host, "Undo"));
    await act(() => shopping.retry());
    expect(saved).toEqual(before);
    expect(shopping.getSnapshot().waiting).toBe(0);
    expect(labelled(view.host, "2 carrots").getAttribute("aria-checked")).toBe("true");
    if (when === "before sending") expect(write).not.toHaveBeenCalled();
  } finally {
    await view.unmount();
    shopping.dispose();
    shown.mockRestore();
  }
});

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

it("keeps the draft and offers manual paste when the page and clipboard are unavailable", async () => {
  setup();
  await currentState.refresh();
  const view = await mount(h(RecipesApp));
  const fetch = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Offline"));
  const clipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  const readText = vi.fn().mockRejectedValueOnce(new Error("Denied")).mockResolvedValue(" ");
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { readText } });
  try {
    await click(button(document.body, "Import"));
    const source = document.querySelector("#recipe-import-source") as HTMLTextAreaElement;
    await type(source, "Leek soup");
    await type(
      document.querySelector("#recipe-import-link") as Element,
      "https://recipe.example/soup",
    );
    await click(button(document.body, "Read page"));
    expect(document.querySelector(".recipes-refused")?.textContent).toContain("recipe.example");
    await click(button(document.body, "Paste it here"));
    expect(document.querySelector(".recipes-form-error")?.textContent).toContain(
      "Paste the recipe directly into the text box.",
    );
    expect(source.value).toBe("Leek soup");
    await click(button(document.body, "Paste it here"));
    expect(document.querySelector(".recipes-form-error")?.textContent).toContain(
      "Nothing is copied",
    );
    expect(source.value).toBe("Leek soup");
  } finally {
    if (clipboard) Object.defineProperty(navigator, "clipboard", clipboard);
    else Reflect.deleteProperty(navigator, "clipboard");
    fetch.mockRestore();
    await view.unmount();
  }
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

describe("notes that are being written", () => {
  const url = record.url;
  const draft = () => readDevice(noteKey(session.webId, url));
  const now = (note: string | undefined, etag = '"7"') => ({
    recipes: [{ ...record, etag, data: { ...data, note } }],
    plans: [],
    skipped: [],
  });
  const arrives = async (note: string | undefined) => {
    vi.mocked(currentStore.list).mockResolvedValue(now(note, `"${note}"`) as never);
    await act(async () => currentState.refresh());
  };
  let currentStore: ReturnType<typeof setup>;
  const box = (host: Element) => host.querySelector(".recipes-notes textarea");
  const saves = () => currentStore.update.mock.calls.map(([, next]) => next.note);
  async function open(route: Partial<RecipesRoute> = {}, note?: string) {
    currentStore = setup([{ ...record, data: { ...data, note } }]);
    await currentState.refresh();
    visit({ recipe: url, ...route });
    return mount(h(RecipesApp));
  }
  const back = (host: Element) => click(host.querySelector(".recipes-back") as Element);

  it("follows a note written elsewhere while nothing is typed in cook mode", async () => {
    // Leaving cook mode put the older note back over the newer one.
    const view = await open({ cook: true });
    await click(button(document.body, "Next step"));
    await click(button(document.body, "Last step done"));
    await arrives("Use the big pan");
    const field = document.querySelector<HTMLTextAreaElement>("#cook-note");
    expect(field?.value).toBe("Use the big pan");
    await click(button(document.body, "Finish"));
    expect(document.querySelector("#cook-note")).toBeNull();
    expect(saves()).toEqual([]);
    await view.unmount();
    expect(saves()).toEqual([]);
  });

  it("shows a newer note instead of replacing it, and keeps both, theirs or mine", async () => {
    const view = await open();
    await click(button(view.host, "Add a note"));
    await type(box(view.host) as Element, "Less salt");
    await arrives("Use the big pan");
    expect(view.host.textContent).toContain("They now say:Use the big pan");
    // Leaving now saves nothing, and what was typed is there again.
    await back(view.host);
    expect(saves()).toEqual([]);
    expect(draft()).toEqual({ text: "Less salt" });
    await view.unmount();
    visit({ recipe: url });
    const again = await mount(h(RecipesApp));
    expect((box(again.host) as HTMLTextAreaElement).value).toBe("Less salt");
    await click(button(again.host, "Keep both"));
    expect((box(again.host) as HTMLTextAreaElement).value).toBe("Use the big pan\n\nLess salt");
    await click(button(again.host, "Save"));
    expect(saves()).toEqual(["Use the big pan\n\nLess salt"]);
    expect(draft()).toBeUndefined();
    await click(labelled(again.host, "Edit notes"));
    await type(box(again.host) as Element, "Mine");
    await arrives("Theirs");
    await click(button(again.host, "Use these instead"));
    expect(draft()).toBeUndefined();
    expect((box(again.host) as HTMLTextAreaElement).value).toBe("Theirs");
    await type(box(again.host) as Element, "Mine");
    await arrives(undefined);
    expect(again.host.textContent).toContain("These notes were deleted somewhere else");
    await click(button(again.host, "Save"));
    expect(saves().at(-1)).toBe("Mine");
    await again.unmount();
  });

  it("asks again when the notes changed just before saving", async () => {
    const view = await open();
    await click(button(view.host, "Add a note"));
    await type(box(view.host) as Element, "Less salt");
    currentStore.update.mockRejectedValueOnce(
      new StorageError("precondition-failed", { method: "PUT", url }),
    );
    vi.mocked(currentStore.list).mockResolvedValue(now("Use the big pan") as never);
    await click(button(view.host, "Save"));
    await act(async () => {
      await vi.waitFor(() => expect(view.host.textContent).toContain("They now say:"));
    });
    await click(button(view.host, "Replace with mine"));
    expect(saves().at(-1)).toBe("Less salt");
    expect(draft()).toBeUndefined();
    await view.unmount();
  });

  it("keeps a note that couldn't be saved on leaving, until it can be", async () => {
    // The text was gone, and a message said to try again.
    const view = await open();
    await click(button(view.host, "Add a note"));
    await type(box(view.host) as Element, "Less salt");
    currentStore.update.mockRejectedValueOnce(new Error("offline"));
    await back(view.host);
    expect(saves()).toEqual(["Less salt"]);
    expect(draft()).toEqual({ text: "Less salt" });
    await view.unmount();
    visit({ recipe: url });
    const again = await mount(h(RecipesApp));
    expect(again.host.textContent).toContain("You haven't saved this yet.");
    await click(button(again.host, "Save"));
    expect(draft()).toBeUndefined();
    expect(again.host.querySelector(".recipes-note")?.textContent).toBe("Less salt");
    await again.unmount();
  });

  it("asks nothing of the pod without a connection, in cook mode too", async () => {
    network.state = "offline";
    const told = vi.spyOn(toast, "info");
    const view = await open({ cook: true });
    await click(button(document.body, "Next step"));
    await click(button(document.body, "Last step done"));
    await type(document.querySelector("#cook-note") as Element, "Less salt");
    await click(button(document.body, "Finish"));
    expect(document.querySelector("#cook-note")).toBeNull();
    expect((box(view.host) as HTMLTextAreaElement).value).toBe("Less salt");
    await back(view.host);
    expect(told).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("kept on this device"), {
      position: "top-center",
    });
    expect(currentStore.update).not.toHaveBeenCalled();
    await view.unmount();
    network.state = "online";
    visit({ recipe: url });
    const again = await mount(h(RecipesApp));
    await click(button(again.host, "Discard"));
    expect(box(again.host)).toBeNull();
    expect(draft()).toBeUndefined();
    await again.unmount();
    expect(currentStore.update).not.toHaveBeenCalled();
    told.mockRestore();
  });

  it("warns when a note only lives in this tab, and keeps it editable until it reaches the pod", async () => {
    const view = await open();
    await click(button(view.host, "Add a note"));
    const refused = vi
      .spyOn(Object.getPrototypeOf(localStorage), "setItem")
      .mockImplementation(() => {
        throw new DOMException("full", "QuotaExceededError");
      });
    const told = vi.spyOn(toast, "info");
    try {
      network.state = "offline";
      await type(box(view.host) as Element, "Less salt");
      await view.render(h(RecipesApp));
      expect(view.host.querySelector(".recipes-notes")?.textContent).toContain("only in this tab");
      expect(view.host.textContent).not.toContain("stays on this device");
      await back(view.host);
      expect(told).toHaveBeenCalledWith(expect.stringContaining("only in this tab"), {
        position: "top-center",
      });
      expect(currentStore.update).not.toHaveBeenCalled();
    } finally {
      refused.mockRestore();
      told.mockRestore();
      await view.unmount();
    }
    network.state = "online";
    visit({ recipe: url });
    const again = await mount(h(RecipesApp));
    expect((box(again.host) as HTMLTextAreaElement).value).toBe("Less salt");
    expect(again.host.textContent).toContain("only in this tab");
    await type(box(again.host) as Element, "Less salt and more pepper");
    expect(again.host.textContent).not.toContain("only in this tab");
    expect(draft()).toEqual({ text: "Less salt and more pepper" });
    await click(button(again.host, "Save"));
    expect(saves()).toEqual(["Less salt and more pepper"]);
    expect(draft()).toBeUndefined();
    await again.unmount();
  });

  it("goes on with what is typed while an earlier version is being saved", async () => {
    const view = await open({ cook: true });
    await click(button(document.body, "Next step"));
    await click(button(document.body, "Last step done"));
    const field = () => document.querySelector("#cook-note") as HTMLTextAreaElement;
    await type(field(), "Less salt");
    let answer = () => {};
    currentStore.update.mockImplementationOnce(
      (original, next) =>
        new Promise((resolve) => {
          answer = () => resolve({ ...original, data: next, etag: '"3"' });
        }),
    );
    await click(button(document.body, "Finish"));
    await type(field(), "Less salt, more pepper");
    expect(document.body.textContent).not.toContain("They now say:");
    // Cook mode closes once the first is saved, which saves the rest.
    await act(async () => answer());
    await vi.waitFor(() => expect(saves()).toEqual(["Less salt", "Less salt, more pepper"]));
    await view.unmount();
    expect(draft()).toBeUndefined();
  });

  it("saves what was typed before the recipe is deleted, for Undo", async () => {
    const view = await open();
    await click(button(view.host, "Add a note"));
    await type(box(view.host) as Element, "Less salt");
    const more = labelled(view.host, "More actions");
    await key(more, "Enter");
    const item = [...document.querySelectorAll('[role="menuitem"]')].find(
      ({ textContent }) => textContent === "Delete",
    );
    await click(item as Element);
    await vi.waitFor(() => expect(currentStore.remove).toHaveBeenCalledOnce());
    expect(currentStore.remove.mock.calls).toMatchObject([[{ data: { note: "Less salt" } }]]);
    expect(saves()).toEqual(["Less salt"]);
    expect(draft()).toBeUndefined();
    await view.unmount();
  });
});

it("offers a backup only of the whole box, and names what isn't in it", async () => {
  setup([record], [{ url: `${record.url}2`, reason: "invalid-data" }]);
  const before = await mount(h(RecipesApp));
  const save = () => labelled(before.host, "Download all recipes");
  expect(save().getAttribute("aria-disabled")).toBe("true");
  await act(async () => currentState.refresh());
  expect(save().getAttribute("aria-disabled")).toBeNull();
  const said = vi.spyOn(toast, "warning");
  const link = vi.spyOn(window.HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  await click(save());
  await act(async () => {
    await vi.waitFor(() =>
      expect(said).toHaveBeenCalledWith("Downloaded 1 recipe", {
        description:
          "1 file in your recipes folder couldn't be read, so it is not in the download.",
      }),
    );
  });
  link.mockRestore();
  said.mockRestore();
  await before.unmount();
});
