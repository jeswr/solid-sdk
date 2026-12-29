// AUTHORED-BY Claude Opus 5.6
import { suiteApps } from "@jeswr/suite-ui";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { hasApp, inLeftOutApp } from "../src/lib/left-out-apps";

beforeEach(() => vi.resetModules());
afterEach(() => vi.unstubAllEnvs());

it("has every app unless the build leaves one out", async () => {
  expect(suiteApps.every(({ slug }) => hasApp(slug))).toBe(true);
  expect(inLeftOutApp("chat/rooms/a/")).toBe(false);
  const { appRegistry } = await import("../src/shell/lib/registry");
  expect(appRegistry).toHaveLength(suiteApps.length);
});

it("offers every app but the one left out", async () => {
  vi.stubEnv("NEXT_PUBLIC_SUITE_WITHOUT", "chat");
  const { appRegistry, visibleApps } = await import("../src/shell/lib/registry");
  const others = suiteApps.map(({ slug }) => slug).filter((slug) => slug !== "chat");
  expect(appRegistry.map(({ slug }) => slug)).toEqual(others);
  const { companionApps } = await import("../src/welcome/apps");
  expect(companionApps.map(({ id }) => id)).not.toContain("pod-chat");
  expect(visibleApps(true).map(({ slug }) => slug)).toEqual(others);
});

it("knows the folder of an app left out, and nothing that only looks like it", () => {
  vi.stubEnv("NEXT_PUBLIC_SUITE_WITHOUT", "chat");
  for (const path of ["chat/", "chat/rooms/a/index.ttl"]) expect(inLeftOutApp(path)).toBe(true);
  for (const path of ["", "/", "chats/", "docs/chat/", "agent/chat.ttl"])
    expect(inLeftOutApp(path)).toBe(false);
});
