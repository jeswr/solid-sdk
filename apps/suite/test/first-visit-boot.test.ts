// AUTHORED-BY Claude Opus 5.6
import { afterEach, expect, it, vi } from "vitest";
import { FIRST_VISIT_BOOT_SCRIPT } from "../src/shell/lib/first-visit-boot";

afterEach(() => vi.unstubAllGlobals());

function boot(pathname: string, stored: string | null | Error) {
  const replace = vi.fn();
  vi.stubGlobal("location", { pathname, replace });
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => {
      expect(key).toBe("suite.accounts.v1");
      if (stored instanceof Error) throw stored;
      return stored;
    },
  });
  new Function(FIRST_VISIT_BOOT_SCRIPT)();
  return replace.mock.calls;
}

it("sends somebody who never signed in here from / to the welcome page", () => {
  expect(boot("/", null)).toEqual([["/welcome"]]);
});

it("leaves everyone else, and every other page, to the app", () => {
  expect(boot("/", '{"accounts":[],"activeId":null}')).toEqual([]);
  expect(boot("/home", null)).toEqual([]);
  expect(boot("/", new Error("Storage is blocked"))).toEqual([]);
});
