// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
import {
  applyMealPlanOperations,
  applyShoppingListOperations,
  EMPTY_SHOPPING_LIST,
  type MealPlanData,
  type MealPlanOperation,
  type RecipeRecord,
  type ShoppingListData,
  type ShoppingListOperation,
} from "@jeswr/solid-recipe";
import { describe, expect, it } from "vitest";
import {
  dishesOfWeek,
  mealFor,
  placeName,
  todaysDishes,
  undoOf,
} from "../src/apps/recipes/lib/meals";
import { longDay } from "../src/apps/recipes/lib/recipes";
import {
  addItems,
  addRecipe,
  clearRows,
  extraKey,
  forgetOld,
  type ListRow,
  moveToPod,
  pastedItems,
  recipeRows,
  removeItem,
  renameItem,
  tickRow,
  weekList,
} from "../src/apps/recipes/lib/shopping";

const recipe = (name: string, ingredients: string[] = []): RecipeRecord => ({
  url: `https://pod.example/recipes/${name}`,
  etag: '"1"',
  data: { name, ingredients, instructions: [] },
});
const it$ = ({ url }: RecipeRecord) => `${url}#it`;
const soup = recipe("soup", ["200 g carrots", "1 onion"]);
const stew = recipe("stew", ["300 g carrots", "salt"]);
const porridge = recipe("porridge", ["100 g oats"]);
const box = [stew, soup, porridge];
const WEEK = "2026-12-21";
const planOf = (data: Omit<MealPlanData, "name">) => ({
  url: "https://pod.example/recipes/plan",
  etag: '"1"',
  data: { name: WEEK, ...data },
});

describe("a week's meals", () => {
  const plan = planOf({
    monday: it$(stew),
    mondayAlso: [it$(soup), "https://pod.example/recipes/gone#it"],
    mondayBreakfast: [it$(porridge)],
    wednesdayLunch: [it$(soup)],
  });
  it("come in the order they are eaten, the first dinner dish first", () => {
    expect(
      dishesOfWeek(plan, box, WEEK).map(({ date, meal, record }) => [
        date,
        meal,
        record?.data.name,
      ]),
    ).toEqual([
      ["2026-12-21", "breakfast", "porridge"],
      ["2026-12-21", "dinner", "stew"],
      ["2026-12-21", "dinner", undefined],
      ["2026-12-21", "dinner", "soup"],
      ["2026-12-23", "lunch", "soup"],
    ]);
    expect(dishesOfWeek(undefined, box, WEEK)).toEqual([]);
  });
  it("show today's own, without what has gone from the box", () => {
    const names = (today?: string) =>
      todaysDishes([plan], box, today).map(({ record }) => record.data.name);
    expect(names("2026-12-21")).toEqual(["porridge", "stew", "soup"]);
    expect(names("2026-12-22")).toEqual([]);
    expect(names("2027-01-04")).toEqual([]);
    expect(names()).toEqual(expect.any(Array));
  });
  it("suggests the meal that a recipe's category names, and dinner otherwise", () => {
    expect(
      [" Breakfast ", "Lunch", "Dessert", undefined].map((category) => mealFor({ category })),
    ).toEqual(["breakfast", "lunch", "dinner", "dinner"]);
    expect(placeName("2026-12-25", "dinner")).toBe(longDay("2026-12-25"));
    expect(placeName("2026-12-25", "breakfast")).toBe(`breakfast on ${longDay("2026-12-25")}`);
  });
  it("undoes a change without touching anything planned since", () => {
    const tidy = (data: MealPlanData): MealPlanData => ({
      ...data,
      mondayAlso: (data.mondayAlso ?? []).toSorted(),
    });
    const before = tidy(plan.data);
    const back = (changes: MealPlanOperation[], since: MealPlanOperation[] = []) =>
      tidy(
        applyMealPlanOperations(
          applyMealPlanOperations(applyMealPlanOperations(before, changes), since),
          undoOf(before, changes),
        ),
      );
    const stewOff = { op: "removeDish", day: "monday", meal: "dinner", recipe: it$(stew) } as const;
    expect(back([stewOff])).toEqual(before);
    const friday = { op: "addDish", day: "friday", meal: "dinner", recipe: it$(soup) } as const;
    expect(back([stewOff], [friday])).toEqual({ ...before, friday: it$(soup) });
    const moved = {
      op: "moveDish",
      recipe: it$(soup),
      from: { day: "wednesday", meal: "lunch" },
      to: { day: "sunday", meal: "lunch" },
    } as const;
    expect(back([moved])).toEqual(before);
    // Adding what was already there changes nothing, so undoing must not take it off.
    expect(back([{ ...friday, day: "monday", recipe: it$(stew) }])).toEqual(before);
  });
});

describe("the week's shopping list", () => {
  const plan = planOf({ monday: it$(soup), wednesday: it$(stew) });
  const listOf = (list: ShoppingListData, today = "2026-12-21") =>
    weekList(plan, box, WEEK, today, list);
  const apply = (list: ShoppingListData, changes: readonly ShoppingListOperation[]) =>
    applyShoppingListOperations(list, changes);
  const row = (list: ShoppingListData, name: string, today?: string) =>
    listOf(list, today).rows.find((item) => item.name === name) as ListRow;
  const own = apply(EMPTY_SHOPPING_LIST, [
    { op: "addItem", text: "Carrots" },
    { op: "addItem", text: "Washing-up liquid" },
  ]);

  it("adds up the meals and puts things typed in beside them, by aisle", () => {
    const { rows } = listOf(own);
    expect(rows.map(({ name, amount }) => `${amount} ${name}`.trim())).toEqual(
      expect.arrayContaining(["500 g carrots", "Carrots", "Washing-up liquid"]),
    );
    const at = rows.findIndex(({ name }) => name === "Carrots");
    expect(rows[at - 1]?.name.toLowerCase()).toBe("carrots");
    // The same thing twice is said, not added up: only the person knows whether they want both.
    expect(rows[at]).toMatchObject({ own: "Carrots", from: ["soup", "stew"] });
    expect(row(own, "Washing-up liquid").from).toEqual([]);
  });
  it("ticks and unticks, and shows something again when more of it is needed", () => {
    const bought = apply(own, tickRow(row(own, "carrots"), true));
    expect(row(bought, "carrots").ticked).toBe(true);
    expect(row(apply(bought, tickRow(row(bought, "carrots"), false)), "carrots").ticked).toBe(
      false,
    );
    const meal = listOf(bought).meals[0];
    const more = apply(bought, [{ op: "setAmount", key: meal?.key as string, amount: 3 }]);
    expect(row(more, "carrots")).toMatchObject({ amount: "900 g", ticked: false });
  });
  it("shares ticks for the same amount without checking off the larger shop for two meals", () => {
    const single = (data: ShoppingListData, ticked: string[] = []) =>
      recipeRows(soup, 1, ticked, listOf(data));
    const carrots = single(own).find(({ name }) => name === "carrots") as ListRow;
    const onion = single(own).find(({ name }) => name === "onion") as ListRow;
    expect(carrots).toMatchObject({ amount: "200 g", ticked: false, shared: false });
    expect(onion).toMatchObject({ amount: "1", ticked: false, shared: true });
    const bought = apply(own, tickRow(onion, true));
    expect(row(bought, "onion").ticked).toBe(true);
    expect(single(bought, [carrots.id]).every((item) => item.ticked)).toBe(true);
    expect(row(bought, "carrots").ticked).toBe(false);
    const gone = apply(bought, clearRows(WEEK, [row(bought, "onion")]).changes);
    const cleared = single(gone).find(({ name }) => name === "onion") as ListRow;
    expect(cleared).toMatchObject({ ticked: true, shared: true });
    const back = apply(gone, tickRow(cleared, false));
    expect(row(back, "onion").ticked).toBe(false);
    expect(single(back, [onion.id]).some((item) => item.ticked)).toBe(false);
    expect(recipeRows(soup, 2, [], listOf(bought)).some((item) => item.shared)).toBe(false);
  });
  it("adds a recipe's exact ticks but never a second meal's amount, and can undo both", () => {
    const empty = weekList(undefined, box, WEEK, WEEK, own);
    const ids = recipeRows(soup, 1, [], empty).map((item) => item.id);
    const key = extraKey(WEEK, soup.url);
    const other = extraKey(WEEK, stew.url);
    const before = apply(own, [{ op: "setAmount", key: other, amount: 1 }]);
    const offer = (data: ShoppingListData, factor: number) =>
      addRecipe(key, factor, data, ids, (list) => weekList(undefined, box, WEEK, WEEK, list));
    const { changes, undo, moved } = offer(before, 1);
    const after = apply(before, changes);
    const week = weekList(undefined, box, WEEK, WEEK, after);
    expect(week.rows.find((item) => item.name === "onion")?.ticked).toBe(true);
    expect(week.rows.find((item) => item.name === "carrots")).toMatchObject({
      amount: "500 g",
      ticked: false,
    });
    expect(moved).toEqual([week.rows.find((item) => item.name === "onion")?.id]);
    expect(apply(after, undo)).toEqual(before);
    expect(offer(after, 1).moved).toEqual([]);
    const more = offer(after, 2);
    expect(more.moved).toEqual([]);
    expect(apply(apply(after, more.changes), more.undo)).toEqual(after);
  });
  it("keeps what was bought for the whole week ticked as its days pass", () => {
    const bought = apply(own, tickRow(row(own, "carrots"), true));
    const later = row(bought, "carrots", "2026-12-23");
    expect(later).toMatchObject({ amount: "300 g", ticked: true });
    expect(row(apply(bought, tickRow(later, false)), "carrots", "2026-12-23").ticked).toBe(false);
  });
  it("clears what was ticked and puts it back", () => {
    const ticked = apply(
      own,
      ["carrots", "Washing-up liquid"].flatMap((name) => tickRow(row(own, name), true)),
    );
    const done = listOf(ticked).rows.filter((item) => item.ticked);
    const { changes, undo } = clearRows(WEEK, done);
    const cleared = apply(ticked, changes);
    expect(listOf(cleared).rows.map(({ name }) => name)).not.toContain("carrots");
    expect(listOf(cleared).cleared.map(({ name }) => name)).toEqual(["carrots"]);
    expect(cleared.ownItems).toEqual(["Carrots"]);
    expect(apply(cleared, undo)).toEqual(ticked);
  });
  it("changes and deletes something typed in with its tick", () => {
    const ticked = apply(own, tickRow(row(own, "Carrots"), true));
    const renamed = apply(ticked, renameItem(row(ticked, "Carrots"), "Baby carrots"));
    expect(row(renamed, "Baby carrots").ticked).toBe(true);
    expect(renamed.got).toHaveLength(1);
    const { changes, undo } = removeItem(row(ticked, "Carrots"));
    expect(apply(ticked, changes)).toEqual({
      ...EMPTY_SHOPPING_LIST,
      ownItems: ["Washing-up liquid"],
    });
    expect(apply(apply(ticked, changes), undo)).toEqual(ticked);
  });
  it("shops for recipes that aren't planned, in the week they were added to", () => {
    const list = apply(own, [
      { op: "setAmount", key: extraKey(WEEK, soup.url), amount: 1 },
      { op: "setAmount", key: extraKey(WEEK, porridge.url), amount: 2 },
    ]);
    expect(row(list, "oats").amount).toBe("200 g");
    expect(listOf(list).meals.map(({ recipe: { data }, day }) => [data.name, day])).toEqual([
      ["soup", "2026-12-21"],
      ["stew", "2026-12-23"],
      ["porridge", undefined],
      ["soup", undefined],
    ]);
    expect(weekList(undefined, box, "2026-12-28", WEEK, list).meals).toEqual([]);
  });

  it("keeps each meal's amount apart, and lists anything typed in", () => {
    const [meal] = weekList(planOf({ mondayLunch: [it$(soup)] }), box, WEEK, WEEK, own).meals;
    expect(meal?.key).toBe(`${WEEK} 2026-12-21 lunch ${soup.url}`);
    const odd = apply(EMPTY_SHOPPING_LIST, [{ op: "addItem", text: "For the sauce:" }]);
    expect(row(odd, "For the sauce:")).toMatchObject({ from: [], own: "For the sauce:" });
  });
  it("reads pasted lists without their bullets, boxes and numbers", () => {
    expect(
      pastedItems(
        "- milk\r\n• 2 kg potatoes\n* [x] bread\n[ ] eggs\n☐ tea\n3. rice\n\n  7up  \n2.5 l juice",
      ),
    ).toEqual(["milk", "2 kg potatoes", "bread", "eggs", "tea", "rice", "7up", "2.5 l juice"]);
  });
  it("adds things once, and wants one again that was ticked off", () => {
    const first = addItems(own, ["Milk", "carrots", "milk"]);
    expect(first).toMatchObject({ added: ["Milk"], already: ["Carrots", "Milk"] });
    expect(apply(apply(own, first.changes), first.undo)).toEqual(own);
    const ticked = apply(own, tickRow(row(own, "Carrots"), true));
    const again = addItems(ticked, ["carrots"]);
    expect(again.added).toEqual(["Carrots"]);
    expect(apply(ticked, again.changes)).toEqual(own);
    expect(apply(apply(ticked, again.changes), again.undo)).toEqual(ticked);
  });
  it("starts something new unticked where an old tick of that name was left", () => {
    const left = { ...EMPTY_SHOPPING_LIST, got: ["own Milk"] };
    const { changes, undo } = addItems(left, ["Milk"]);
    expect(apply(left, changes)).toEqual({ ...EMPTY_SHOPPING_LIST, ownItems: ["Milk"] });
    expect(undo).toEqual([{ op: "removeItem", text: "Milk" }]);
  });
  it("forgets weeks once they are twelve weeks old", () => {
    const list = apply(own, [
      { op: "tick", key: "2026-09-21 a" },
      { op: "setAmount", key: "2026-09-21 b", amount: 2 },
      { op: "tick", key: "2026-09-28 a" },
      { op: "tick", key: "own Carrots" },
    ]);
    expect(forgetOld(list, "2026-12-24")).toEqual([{ op: "forget", scope: "2026-09-21" }]);
  });
  it("moves what a device kept into the pod, except for single recipes", () => {
    const at = 5;
    const single = { ticked: ["x"], include: {}, factors: {}, at };
    expect(
      moveToPod({
        [WEEK]: { ticked: ["a"], include: { m: false, n: true }, factors: { m: 3, o: 2 }, at },
        [soup.url]: single,
      }),
    ).toEqual({
      kept: { [soup.url]: single },
      changes: [
        { op: "tick", key: `${WEEK} a` },
        { op: "setAmount", key: `${WEEK} m`, amount: 0 },
        { op: "setAmount", key: `${WEEK} n`, amount: 1 },
        { op: "setAmount", key: `${WEEK} o`, amount: 2 },
      ],
    });
  });
});
