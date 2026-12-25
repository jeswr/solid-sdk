// AUTHORED-BY Claude Opus 5.6
import { expect, it, vi } from "vitest";
import { createBreather } from "../src/breather.js";

it("gives way now and then, for everyone who asks, and not in between", async () => {
  const now = vi.spyOn(Date, "now").mockReturnValue(0);
  const breathe = createBreather();
  expect(breathe()).toBeUndefined();
  now.mockReturnValue(60);
  const order: string[] = [];
  setImmediate(() => order.push("drawn"));
  const first = breathe();
  expect(breathe()).toBe(first);
  await first?.then(() => order.push("carried on"));
  expect(breathe()).toBeUndefined();
  now.mockRestore();
  expect(order.at(-1)).toBe("carried on");
});
