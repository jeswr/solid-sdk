// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import { readdirSync } from "node:fs";
import { afterEach, expect, it, vi } from "vitest";
import { APP_VISIT_BOOT_SCRIPT, FIRST_VISIT_BOOT_SCRIPT } from "../src/shell/lib/first-visit-boot";

afterEach(() => vi.unstubAllGlobals());

function boot(path: string, stored: string | null | Error, script = FIRST_VISIT_BOOT_SCRIPT) {
  const replace = vi.fn();
  const { pathname, search, hash } = new URL(path, "https://suite.test");
  vi.stubGlobal("location", { pathname, search, hash, replace });
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => {
      expect(key).toBe("suite.accounts.v1");
      if (stored instanceof Error) throw stored;
      return stored;
    },
  });
  new Function(script)();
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

it("opens sign-in before fetching a private app on a device without accounts", () => {
  const roots = readdirSync(new URL("../src/app/(suite)/", import.meta.url), {
    withFileTypes: true,
  });
  for (const root of roots.filter((dir) => dir.isDirectory() && dir.name !== "share")) {
    const target = `/${root.name}`;
    expect(boot(target, null, APP_VISIT_BOOT_SCRIPT), target).toEqual([
      [`/signin?next=${encodeURIComponent(target)}`],
    ]);
  }
  const path = "/tasks/inbox?q=test%20me&mode=list";
  expect(boot(path, '{"accounts":[],"activeId":null}', APP_VISIT_BOOT_SCRIPT)).toEqual([
    [`/signin?next=${encodeURIComponent(path)}`],
  ]);
});

it("keeps public links, callbacks, fragment links and unknown paths out of the shortcut", () => {
  for (const path of [
    "/",
    "/welcome",
    "/signup",
    "/signin",
    "/privacy",
    "/feedback",
    "/offline",
    "/dev/cards",
    "/forms/f?form=demo",
    "/forms/f/",
    "/events/view",
    "/media/shared?list=aHR0cHM6Ly9wb2QuZXhhbXBsZS8",
    "/recipes/view/",
    "/share",
    "/unlisted",
    "/tasks-extra",
    "/connect/service?code=123&state=abc",
    "/connect?error=unavailable",
    "/docs/d/abc#heading",
    "/home?state=abc",
  ])
    expect(boot(path, null, APP_VISIT_BOOT_SCRIPT), path).toEqual([]);
});

it("leaves remembered accounts and uncertain storage to session restore", () => {
  for (const stored of [
    '{"accounts":[{"id":"alice"}],"activeId":"alice"}',
    '{"accounts":[{"id":"bob"}],"activeId":null}',
    '{"accounts":[]}',
    "{}",
    "null",
    "broken",
    new Error("Storage is blocked"),
  ])
    expect(boot("/drive/my", stored, APP_VISIT_BOOT_SCRIPT)).toEqual([]);
});
