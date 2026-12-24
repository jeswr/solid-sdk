// AUTHORED-BY Claude Opus 5.6
import type { RecipeData, RecipeRecord } from "@jeswr/solid-recipe";
import { describe, expect, it, vi } from "vitest";
import { HOME, parseRoute, type RecipesRoute, routeHref } from "../src/apps/recipes/lib/address";
import {
  clearProgress,
  clock,
  extendTimer,
  goToStep,
  isDone,
  type KitchenTimer,
  parseKitchen,
  pauseTimer,
  progressOf,
  remaining,
  removeTimer,
  startTimer,
  toggleIngredient,
} from "../src/apps/recipes/lib/kitchen";
import { methodSteps } from "../src/apps/recipes/lib/method";
import {
  changeList,
  EMPTY_LIST,
  itemsFor,
  type ListMemory,
  listText,
  parseShopping,
  type ShoppingTasks,
  sendToShopping,
  subjectOf,
  weekMeals,
} from "../src/apps/recipes/lib/shopping";

const NOW = Date.parse("2026-12-23T18:00:00Z");
const HOUR = 3_600_000;
const SOUP = "https://pod.example/recipes/soup";

describe("recipe addresses", () => {
  const parse = (query: string) => parseRoute(new URLSearchParams(query));
  it("keeps the plain address for the recipe box", () => {
    expect(routeHref(HOME)).toBe("/recipes");
    expect(parse("")).toEqual({ ...HOME, recipe: undefined, week: undefined });
  });
  it("carries everything on screen through the address and back", () => {
    const route: RecipesRoute = {
      view: "plan",
      recipe: SOUP,
      cook: true,
      factor: 1.5,
      week: "2026-12-21",
      query: "bean stew",
      category: "Dinner",
      cuisine: "Thai",
      tag: "quick",
      favourites: true,
      within: 30,
      sort: "rating",
    };
    const href = routeHref(route);
    expect(href).not.toContain("pod.example");
    expect(parseRoute(new URL(href, "https://suite.example").searchParams)).toEqual(route);
    expect(parse("view=shopping").view).toBe("shopping");
  });
  it("ignores what it can't understand", () => {
    expect(
      parse(
        "view=oven&recipe=%25&cook=1&x=-2&week=2026-13-45&sort=toString&favourites=yes&time=31",
      ),
    ).toEqual({ ...HOME, recipe: undefined, week: undefined });
    expect(parse("x=1000").factor).toBe(1);
    expect(parse("week=tomorrow").week).toBeUndefined();
  });
});

describe("cooking progress and timers", () => {
  const timer = {
    id: "soup:1",
    recipe: SOUP,
    recipeName: "Soup",
    label: "Simmer, step 2",
    seconds: 600,
  };
  const empty = parseKitchen(undefined, NOW);
  it("remembers the step and what is ready, and starts afresh when asked", () => {
    let kitchen = goToStep(empty, SOUP, 2, NOW);
    kitchen = toggleIngredient(kitchen, SOUP, 0, NOW);
    kitchen = toggleIngredient(kitchen, SOUP, 3, NOW);
    kitchen = toggleIngredient(kitchen, SOUP, 0, NOW);
    expect(progressOf(kitchen, SOUP)).toEqual({ step: 2, ticked: [3], at: NOW });
    expect(progressOf(kitchen, "other")).toEqual({ step: 0, ticked: [], at: 0 });
    expect(progressOf(clearProgress(kitchen, SOUP), SOUP).step).toBe(0);
    // A reload the same evening carries on; the next day does not.
    const stored = JSON.parse(JSON.stringify(kitchen));
    expect(parseKitchen(stored, NOW + HOUR)).toEqual(kitchen);
    expect(parseKitchen(stored, NOW + 13 * HOUR).progress).toEqual({});
  });
  it("runs several timers, and pauses, resumes, extends and removes each alone", () => {
    let kitchen = startTimer(empty, timer, NOW);
    kitchen = startTimer(kitchen, { ...timer, id: "rice", seconds: 60 }, NOW);
    const find = (id: string) => kitchen.timers.find((item) => item.id === id) as KitchenTimer;
    expect(remaining(find("soup:1"), NOW + 1000)).toBe(599_000);
    kitchen = pauseTimer(kitchen, "soup:1", NOW + 1000);
    expect(remaining(find("soup:1"), NOW + HOUR)).toBe(599_000);
    kitchen = extendTimer(kitchen, "soup:1", NOW + 2000);
    kitchen = pauseTimer(kitchen, "soup:1", NOW + 5000);
    expect(find("soup:1").endsAt).toBe(NOW + 5000 + 659_000);
    expect(isDone(find("rice"), NOW + 60_000)).toBe(true);
    expect(isDone(find("rice"), NOW + 59_000)).toBe(false);
    // One more minute means a minute from now, even if it went off a while ago.
    kitchen = extendTimer(kitchen, "rice", NOW + 90_000);
    expect(find("rice").endsAt).toBe(NOW + 150_000);
    kitchen = startTimer(kitchen, timer, NOW + 9000);
    expect(kitchen.timers).toHaveLength(2);
    expect(find("soup:1").endsAt).toBe(NOW + 609_000);
    expect(removeTimer(kitchen, "rice").timers.map((item) => item.id)).toEqual(["soup:1"]);
  });
  it("uses the clock when no time is given", () => {
    vi.useFakeTimers({ now: NOW });
    try {
      let kitchen = startTimer(toggleIngredient(goToStep(empty, SOUP, 1), SOUP, 1), timer);
      expect(progressOf(kitchen, SOUP).at).toBe(NOW);
      kitchen = pauseTimer(extendTimer(kitchen, timer.id), timer.id);
      expect(kitchen.timers[0]?.left).toBe(660_000);
      expect(parseKitchen(kitchen)).toEqual(kitchen);
    } finally {
      vi.useRealTimers();
    }
  });
  it("drops stored values it can't use, and timers that went off long ago", () => {
    const running = { ...timer, endsAt: NOW + 1000 };
    const parsed = parseKitchen(
      {
        progress: {
          bad: "x",
          list: [],
          noStep: { ticked: [], at: NOW },
          noTime: { step: 1, ticked: [] },
          noTicks: { step: 1, at: NOW },
          badTick: { step: 1, at: NOW, ticked: ["a"] },
        },
        timers: [
          null,
          { ...running, id: 4 },
          { ...running, seconds: Number.NaN },
          { ...running, left: 5 },
          { ...timer },
          { ...timer, endsAt: NOW - 2 * HOUR },
          running,
        ],
      },
      NOW,
    );
    expect(parsed).toEqual({ progress: {}, timers: [running] });
    expect(parseKitchen({ progress: [], timers: "x" }, NOW)).toEqual({ progress: {}, timers: [] });
  });
  it("shows time as a clock", () => {
    expect([245_000, 3_729_000, 900, -5].map(clock)).toEqual(["4:05", "1:02:09", "0:01", "0:00"]);
  });
});

it("turns headings in a method into parts, and never into steps", () => {
  // The notes are the cook's own, not something to do.
  expect(methodSteps(["Boil the rice.", "Notes:", "Less salt"])).toEqual([
    { part: undefined, heading: undefined, text: "Boil the rice." },
  ]);
  expect(methodSteps(["Boil the rice.", "For the sauce:", "Fry the onion.", "Add cream."])).toEqual(
    [
      { part: undefined, heading: undefined, text: "Boil the rice." },
      { part: "For the sauce", heading: "For the sauce", text: "Fry the onion." },
      { part: "For the sauce", heading: undefined, text: "Add cream." },
    ],
  );
});

const recipe = (name: string, ingredients: string[]): RecipeRecord => ({
  url: `https://pod.example/recipes/${name}`,
  etag: '"1"',
  data: { name, ingredients, instructions: [] } satisfies RecipeData,
});

describe("shopping list", () => {
  const soup = recipe("soup", ["200 g carrots", "1 onion"]);
  const stew = recipe("stew", ["300 g carrots", "salt"]);
  const plan = {
    url: "https://pod.example/recipes/plan",
    etag: '"1"',
    data: {
      name: "2026-12-21",
      monday: `${soup.url}#it`,
      wednesday: `${stew.url}#it`,
      friday: `${soup.url}#it`,
      sunday: "https://pod.example/recipes/gone#it",
    },
  };
  const meals = (list: ListMemory = EMPTY_LIST) =>
    weekMeals(plan, [soup, stew], "2026-12-23", "2026-12-23", list);
  it("shops for today and later unless told otherwise, and scales each meal", () => {
    expect(meals().map(({ day, included, factor }) => [day, included, factor])).toEqual([
      ["2026-12-21", false, 1],
      ["2026-12-23", true, 1],
      ["2026-12-25", true, 1],
    ]);
    const [monday, , friday] = meals().map((meal) => meal.key) as [string, string, string];
    const changed = meals({
      ...EMPTY_LIST,
      include: { [monday]: true, [friday]: false },
      factors: { [monday]: 2 },
    });
    expect(changed.map((meal) => meal.included)).toEqual([true, true, false]);
    expect(itemsFor(changed)[0]).toMatchObject({ amount: "700 g", from: ["soup", "stew"] });
    expect(listText(itemsFor(changed))).toContain("700 g");
    expect(weekMeals(undefined, [soup], "2026-12-23", "2026-12-23", EMPTY_LIST)).toEqual([]);
    expect(subjectOf({ url: "local:1" })).toBeUndefined();
  });
  it("remembers a dozen lists and reads back only what makes sense", () => {
    let memory = parseShopping(null);
    for (let index = 0; index < 14; index++)
      memory = changeList(
        memory,
        `week ${index}`,
        (list) => ({ ...list, ticked: ["a"] }),
        NOW + index,
      );
    expect(Object.keys(memory)).toHaveLength(12);
    expect(memory["week 0"]).toBeUndefined();
    memory = changeList(memory, "week 13", (list) => ({ ...list, ticked: [...list.ticked, "b"] }));
    expect(memory["week 13"]?.ticked).toEqual(["a", "b"]);
    expect(parseShopping(JSON.parse(JSON.stringify(memory)))).toEqual(memory);
    expect(
      parseShopping({
        odd: 3,
        week: { ticked: ["a", 1], include: { a: true, b: "no" }, factors: { a: 2, b: -1, c: "x" } },
        bare: { ticked: "a", at: NOW },
      }),
    ).toEqual({
      week: { ticked: ["a"], include: { a: true }, factors: { a: 2 }, at: 0 },
      bare: { ticked: [], include: {}, factors: {}, at: NOW },
    });
  });
});

describe("sending the list to Tasks", () => {
  const project = (title: string, extra: object = {}) => ({
    tracker: { title, stateStore: `https://pod.example/tasks/${title}`, ...extra },
  });
  const store = (projects: ReturnType<typeof project>[]) =>
    ({
      listProjects: vi.fn(async () => projects),
      createProject: vi.fn(async (title: string) => project(title)),
      listTasks: vi.fn(async () => []),
      createTask: vi.fn(async () => {}),
    }) satisfies ShoppingTasks<ReturnType<typeof project>>;
  const items = itemsFor([
    { key: "a", recipe: recipe("soup", ["200 g carrots", "1 onion"]), factor: 1, included: true },
  ]);
  const me = "https://pod.example/profile#me";
  it("makes the Shopping project the first time, ignoring archived ones", async () => {
    const tasks = store([project("Home"), project("Shopping", { archivedAt: new Date() })]);
    const result = await sendToShopping(tasks, items, me);
    expect(tasks.createProject).toHaveBeenCalledExactlyOnceWith("Shopping");
    expect(result).toMatchObject({ added: 2, existing: 0, failed: [] });
    expect(tasks.createTask).toHaveBeenLastCalledWith(result.project, {
      title: listText(items).split("\n")[1],
      state: "open",
      creator: me,
      rank: 2,
    });
  });
  it("adds nothing twice, puts new items last and reports the ones that failed", async () => {
    const tasks = store([project("Shopping")]);
    const [first, second] = listText(items).split("\n");
    vi.mocked(tasks.listTasks).mockResolvedValue([
      { task: { title: first, isOpen: true, rank: 7 } },
      { task: { title: second, isOpen: false } },
    ] as never);
    tasks.createTask.mockRejectedValueOnce(new Error("offline"));
    const result = await sendToShopping(tasks, items, me);
    expect(tasks.createProject).not.toHaveBeenCalled();
    expect(result).toMatchObject({ added: 0, existing: 1, failed: [items[1]] });
    expect(tasks.createTask).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ title: second, rank: 8 }),
    );
  });
  it("stops rather than risk a second Shopping project when some can't be read", async () => {
    const tasks = store([]);
    tasks.listProjects.mockImplementation(async (onError?: () => void) => {
      onError?.();
      return [];
    });
    await expect(sendToShopping(tasks, items, me)).rejects.toThrow("could not be read");
    expect(tasks.createProject).not.toHaveBeenCalled();
  });
});
