// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import { incomeCategoryIds, withIncomeStated } from "../src/apps/money/lib/data/budget";
import {
  deleteCategory,
  loadCategories,
  reparent,
  saveCategories,
} from "../src/apps/money/lib/data/categories";
import { type MoneyClient, provision, storeOf } from "../src/apps/money/lib/data/container";
import { deleteUnusedCategory } from "../src/apps/money/lib/data/merge-category";
import { withCategoryBack } from "../src/apps/money/lib/data/undo-merge";
import { type Category, V } from "../src/apps/money/lib/model";
import { createDemoPod } from "../src/lib/demo-pod/pod";

const c = (name: string) => `https://income.example/money/categories.ttl#${name}`;
const setup = async (body?: string) => {
  const pod = createDemoPod({ root: "https://income.example/", latency: 0 });
  const written: string[] = [];
  const client: MoneyClient = {
    storageUrl: pod.root,
    webId: `${pod.root}me`,
    mode: "demo",
    fetch: (input, init) => {
      if (init?.method === "PUT") written.push(String(input));
      return pod.fetch(input, init);
    },
  };
  await provision(client);
  const url = storeOf(client).resolve("categories.ttl");
  if (body !== undefined)
    await pod.fetch(url, { method: "PUT", headers: { "content-type": "text/turtle" }, body });
  written.length = 0;
  const read = async () => {
    const { categories } = await loadCategories(client);
    const ids = incomeCategoryIds(categories);
    return {
      stated: Object.fromEntries(categories.map((row) => [row.label, row.income])),
      income: categories
        .filter((row) => ids.has(row.id))
        .map((row) => row.label)
        .sort(),
    };
  };
  const change = (label: string, to: (row: Category) => Category) =>
    saveCategories(client, (now) => now.map((row) => (row.label === label ? to(row) : row)));
  const text = async () => (await pod.fetch(url)).text();
  return { client, id: (name: string) => `${url}#${name}`, read, change, text, written };
};

describe("income", () => {
  it("is still read by its name when nothing is stored, and opening writes nothing", async () => {
    const f = await setup();
    const rows: Category[] = [
      { id: c("a"), label: " income " },
      { id: c("b"), label: "Salary", parent: c("a") },
      { id: c("c"), label: "Food" },
    ];
    expect([...incomeCategoryIds(rows)]).toEqual([c("a"), c("b")]);
    await f.read();
    expect(f.written).toEqual([]);
  });

  it("goes by what is stored before the name and the parent", () => {
    const rows: Category[] = [
      { id: c("a"), label: "Income", income: false },
      { id: c("b"), label: "Salary", parent: c("a") },
      { id: c("c"), label: "Pay", income: true },
      { id: c("d"), label: "Bonus", parent: c("c") },
      { id: c("e"), label: "Work lunches", parent: c("c"), income: false },
    ];
    expect([...incomeCategoryIds(rows)].sort()).toEqual([c("c"), c("d")]);
  });

  it("is stated only where a name or a place said it, not on those that follow a parent", () => {
    const before: Category[] = [
      { id: c("a"), label: "Income" },
      { id: c("b"), label: "Salary", parent: c("a") },
      { id: c("c"), label: "Bonus", parent: c("b") },
      { id: c("d"), label: "Food" },
    ];
    expect(withIncomeStated(before, before)).toEqual([
      { ...before[0], income: true },
      ...before.slice(1),
    ]);
    const moved = before.map((row) => (row.id === c("b") ? reparent(row, undefined) : row));
    expect(withIncomeStated(before, moved)).toEqual([
      { id: c("a"), label: "Income", income: true },
      { id: c("b"), label: "Salary", income: true },
      { id: c("c"), label: "Bonus", parent: c("b") },
      { id: c("d"), label: "Food" },
    ]);
    // What the person says goes, and spending that is renamed stays spending.
    const said = [
      { id: c("a"), label: "Income", income: false },
      { id: c("d"), label: "Meals" },
    ];
    expect(withIncomeStated(before, said)).toEqual(said);
  });

  it("survives a new name and a new place, saved and read again", async () => {
    const f = await setup();
    await saveCategories(f.client, () => [
      { id: f.id("income"), label: "Income" },
      { id: f.id("salary"), label: "Salary", parent: f.id("income") },
      { id: f.id("food"), label: "Food" },
    ]);
    expect((await f.read()).stated).toEqual({ Income: true, Salary: undefined, Food: undefined });
    await f.change("Income", (row) => ({ ...row, label: "Money in" }));
    expect((await f.read()).income).toEqual(["Money in", "Salary"]);
    await f.change("Salary", (row) => reparent(row, undefined));
    expect(await f.read()).toEqual({
      stated: { "Money in": true, Salary: true, Food: undefined },
      income: ["Money in", "Salary"],
    });
    await f.change("Money in", (row) => ({ ...row, income: false }));
    expect((await f.read()).income).toEqual(["Salary"]);
  });

  it("is stated in a file from before on the next change to it, also a delete", async () => {
    const f = await setup();
    await saveCategories(f.client, () => [
      { id: f.id("income"), label: "Income" },
      { id: f.id("fun"), label: "Fun" },
    ]);
    const old = (await f.text())
      .split("\n")
      .map((line) => line.replace(/fin:categoryConcept fin:class-income\s*([;.])/, "$1"))
      .join("\n");
    expect(old).not.toBe(await f.text());
    const g = await setup(old.replace(/;\s*\./g, ".").replace(/;\s*;/g, ";"));
    expect(await g.read()).toEqual({
      stated: { Income: undefined, Fun: undefined },
      income: ["Income"],
    });
    expect(g.written).toEqual([]);
    await deleteUnusedCategory(g.client, g.id("fun"));
    expect((await g.read()).stated).toEqual({ Income: true });
  });

  it("goes with a category that is deleted, and comes back with it", async () => {
    const f = await setup();
    await saveCategories(f.client, () => [{ id: f.id("pay"), label: "Pay", income: true }]);
    const [gone] = (await loadCategories(f.client)).categories;
    if (!gone) throw new Error("Expected a category");
    await deleteCategory(f.client, gone.id);
    expect(await f.text()).not.toContain("class-income");
    await saveCategories(f.client, (now) => withCategoryBack(now, gone, []));
    expect((await f.read()).income).toEqual(["Pay"]);
  });

  it("leaves what another app says about a category", async () => {
    const f = await setup();
    await saveCategories(f.client, () => [{ id: f.id("pay"), label: "Pay" }]);
    const g = await setup(
      `${await f.text()}\n<${f.id("pay")}> <${V.concept}> <https://other.example/essential> .\n`,
    );
    await g.change("Pay", (row) => ({ ...row, income: true }));
    expect(await g.text()).toContain("https://other.example/essential");
    expect((await g.read()).income).toEqual(["Pay"]);
  });

  /** Saves over a file that another copy of Money changes just before. */
  const raced = async (
    f: Awaited<ReturnType<typeof setup>>,
    theirs: Category[],
    ours: Category[],
  ) => {
    let first = true;
    const client: MoneyClient = {
      ...f.client,
      fetch: async (input, init) => {
        if (init?.method === "PUT" && first) {
          first = false;
          await saveCategories(f.client, () => theirs);
        }
        return f.client.fetch(input, init);
      },
    };
    await saveCategories(client, () => ours);
  };

  it("is saved when another device made the same change just before", async () => {
    const f = await setup();
    const rows = [
      { id: f.id("pay"), label: "Pay" },
      { id: f.id("food"), label: "Food" },
    ];
    await saveCategories(f.client, () => rows);
    const same = [{ id: f.id("pay"), label: "Pay", income: true }, ...rows.slice(1)];
    await raced(f, same, same);
    expect((await f.read()).income).toEqual(["Pay"]);
  });

  it("isn't taken for saved when another device's change says something else about income", async () => {
    const f = await setup();
    const row = { id: f.id("pay"), label: "Pay" };
    await saveCategories(f.client, () => [row]);
    // The names and parents are the same, so income is all that tells the two apart.
    await expect(
      raced(f, [{ ...row, income: false }], [{ ...row, income: true }]),
    ).rejects.toMatchObject({ status: 412 });
    expect((await f.read()).stated).toEqual({ Pay: false });
  });
});
