// AUTHORED-BY Claude Opus 5.6
import { expect, it, vi } from "vitest";
import { lendFirstLoad } from "../src/lib/lend-first-load";

class Shelf {
  #reads = 0;
  get reads() {
    return this.#reads;
  }
  async list(from = 0) {
    return ++this.#reads + from;
  }
  async add() {}
}

it("lends the check's listing to the first view once, then reads afresh", async () => {
  const shelf = new Shelf();
  const { store, take } = lendFirstLoad(shelf, "list");
  expect(await store.list(10)).toBe(11);
  expect(store.reads).toBe(1);
  expect(await take()).toBe(11);
  expect(shelf.reads).toBe(1);
  expect(await take()).toBe(2);
});

it("reads for the view when nothing was checked, or the check changed something", async () => {
  const shelf = new Shelf();
  const { store, take } = lendFirstLoad(shelf, "list");
  expect(await take()).toBe(1);
  await store.list();
  await store.add();
  expect(await take()).toBe(3);
});

it("passes a failed listing on to the view", async () => {
  const list = vi.fn(async () => {
    throw new Error("offline");
  });
  const { store, take } = lendFirstLoad({ list }, "list");
  await expect(store.list()).rejects.toThrow("offline");
  await expect(take()).rejects.toThrow("offline");
  expect(list).toHaveBeenCalledOnce();
});
