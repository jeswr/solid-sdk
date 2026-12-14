// AUTHORED-BY Claude Opus 5.5
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "vitest";
import { ensureDisposeSymbols } from "../src/disposeSymbols.js";

test("defines registered disposal symbols on an engine that lacks them", () => {
  const target = {};
  ensureDisposeSymbols(target);
  assert.equal(target.dispose, Symbol.for("Symbol.dispose"));
  assert.equal(target.asyncDispose, Symbol.for("Symbol.asyncDispose"));
  const descriptor = Object.getOwnPropertyDescriptor(target, "dispose");
  assert.deepEqual(
    {
      writable: descriptor.writable,
      enumerable: descriptor.enumerable,
      configurable: descriptor.configurable,
    },
    { writable: false, enumerable: false, configurable: false },
  );
  // A second call (another module, another flow) is a no-op.
  ensureDisposeSymbols(target);
  assert.equal(target.dispose, Symbol.for("Symbol.dispose"));
});

test("keeps an engine's built-in disposal symbols", () => {
  const dispose = Symbol("built-in dispose");
  const target = { dispose, asyncDispose: Symbol.asyncDispose };
  ensureDisposeSymbols(target);
  assert.equal(target.dispose, dispose);
  assert.equal(target.asyncDispose, Symbol.asyncDispose);
  ensureDisposeSymbols();
  assert.equal(typeof Symbol.dispose, "symbol");
});

test("every source path that uses or builds a disposable guards the symbols first", () => {
  const root = fileURLToPath(new URL("../src/", import.meta.url));
  const files = readdirSync(root, { recursive: true }).filter((f) => String(f).endsWith(".ts"));
  const users = [];
  for (const file of files) {
    const source = readFileSync(join(root, String(file)), "utf8");
    const lines = source.split("\n");
    lines.forEach((line, index) => {
      if (!/^\s*(?:await\s+)?using\s|\[Symbol\.(?:async)?[dD]ispose\]/.test(line)) return;
      if (line.trimStart().startsWith("*") || line.trimStart().startsWith("//")) return;
      users.push(String(file));
      const before = lines.slice(Math.max(0, index - 3), index).join("\n");
      assert.match(
        before,
        /ensureDisposeSymbols\(\);/,
        `${file}:${index + 1} must call ensureDisposeSymbols() first`,
      );
    });
  }
  assert.ok(users.length >= 4, "the guard found the package's disposal sites");
});
