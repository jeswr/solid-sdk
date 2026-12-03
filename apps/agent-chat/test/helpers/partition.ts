// AUTHORED-BY Claude Fable 5.2
// Splits one long test module across several test files. Each part file calls `selectPart`
// and then imports the module, whose `it` is `partitionedIt`: registrations are numbered in
// source order and a part keeps those whose number falls to it, so every test runs in
// exactly one part. An `it.each` table stays together as one registration. A `describe` whose
// tests all fall to other parts gets one skipped placeholder, because Vitest fails an empty suite.
import { describe, it } from "vitest";

let part = 0;
let parts = 1;
let next = 0;
const counts = new Map<number, number>();

export function selectPart(index: number, of: number): void {
  if (!Number.isInteger(of) || of < 1 || !Number.isInteger(index) || index < 0 || index >= of)
    throw new RangeError(`Invalid test part ${index} of ${of}`);
  part = index;
  parts = of;
  next = 0;
  counts.clear();
}

function mine(): boolean {
  const owner = next++ % parts;
  counts.set(owner, (counts.get(owner) ?? 0) + 1);
  return owner === part;
}

/** Registrations numbered so far, in every part alike. */
export function partitionCounts(): { readonly seen: number } {
  return { seen: next };
}

type Each = (typeof it)["each"];

export const partitionedIt = new Proxy(it, {
  apply(target, self, args) {
    return mine() ? Reflect.apply(target, self, args) : undefined;
  },
  get(target, key, receiver) {
    const value = Reflect.get(target, key, receiver);
    // `it.only`, `it.skip`, `it.concurrent` and the rest would register in every part.
    if (key !== "each") {
      if (typeof value === "function")
        throw new TypeError(`it.${String(key)} is not supported in a partitioned test module`);
      return value;
    }
    const each = (...table: Parameters<Each>) => {
      const register = (target.each as (...cases: Parameters<Each>) => unknown)(...table);
      return (...args: unknown[]) =>
        mine() ? (register as (...rest: unknown[]) => unknown)(...args) : undefined;
    };
    return each;
  },
}) as typeof it;

/**
 * Wraps a suite body so that a suite left without tests in this part is not empty. Suite
 * bodies must register their tests synchronously; a suite that only nests other suites gets
 * a placeholder it does not need, which is harmless.
 */
function filled(args: unknown[]): unknown[] {
  return args.map((arg) => {
    if (typeof arg !== "function") return arg;
    const body = arg as (...rest: unknown[]) => unknown;
    return (...rest: unknown[]) => {
      const before = counts.get(part) ?? 0;
      const result = body(...rest);
      if ((counts.get(part) ?? 0) === before) it.skip("runs in another part", () => {});
      return result;
    };
  });
}

type DescribeEach = (typeof describe)["each"];

export const partitionedDescribe = new Proxy(describe, {
  apply(target, self, args) {
    return Reflect.apply(target, self, filled(args));
  },
  get(target, key, receiver) {
    if (key !== "each") return Reflect.get(target, key, receiver);
    const each = (...table: Parameters<DescribeEach>) => {
      const register = (target.each as (...cases: Parameters<DescribeEach>) => unknown)(...table);
      return (...args: unknown[]) => (register as (...rest: unknown[]) => unknown)(...filled(args));
    };
    return each;
  },
}) as typeof describe;
