// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it, vi } from "vitest";

const src = join(import.meta.dirname, "../src");
const pushModules = vi.hoisted(() => new Set<string>());
const registry = vi.hoisted(() => vi.fn(() => []));
vi.mock("@jeswr/pod-connectors", () => ({
  allCatalogEntries: registry,
  adapterContainerUrl: vi.fn(),
}));
vi.mock("../src/shell/push/topics", () => {
  pushModules.add("chat rooms");
  return { discoverPushTopics: vi.fn() };
});
vi.mock("../src/shell/push/subscriptions", () => {
  pushModules.add("subscriptions");
  return { createPushSubscriptions: vi.fn() };
});

it("keeps native push subscriptions and chat discovery out of a web visit", async () => {
  const { createPushRuntime } = await import("../src/shell/push/runtime");
  expect(
    await createPushRuntime({ accounts: vi.fn(), relayUrl: "https://relay.example" }),
  ).toBeNull();
  expect([...pushModules]).toEqual([]);
});

it("names every service on Home without opening the import registry", async () => {
  const { CATALOGUE_IDS } = await import("../src/apps/home/lib/model/provenance");
  expect(registry).not.toHaveBeenCalled();
  const { allCatalogEntries } = await import("@jeswr/pod-connectors/registry");
  const { connectorNames } = await import("../src/lib/connector-names");
  const entries = allCatalogEntries();
  expect(connectorNames, "Run node scripts/connector-names.mjs in apps/suite").toEqual(
    entries.map(({ id, name }) => ({ id, name })),
  );
  expect(CATALOGUE_IDS).toEqual(entries.map(({ id }) => id));
});

const sources = (folder: string) =>
  readdirSync(join(src, folder), { recursive: true, encoding: "utf8" })
    .filter((name) => /\.tsx?$/.test(name))
    .map((name) => ({
      name: join(folder, name),
      text: readFileSync(join(src, folder, name), "utf8"),
    }));

// Next sends every component of the index to a page whose server component imports it, about
// 390 KB, and `not-found.tsx` is part of every page. "use client" files are cut to what they use.
// The component gallery under `app/dev` is not a page people open.
it("no page's server component imports the suite-ui index", () => {
  const found = sources("app")
    .filter(({ name }) => !name.startsWith(join("app", "dev")))
    .filter(({ text }) => !/^\s*(\/\/.*\n|\/\*[\s\S]*?\*\/\s*)*["']use client["']/.test(text))
    .filter(({ text }) => /^(import|export) (?!type )[^;]*from "@jeswr\/suite-ui";/m.test(text))
    .map(({ name }) => name);
  expect(found).toEqual([]);
});

// The demo pod is over a megabyte, and only people in the demo need it.
it("the session code opens the demo pod only on request", () => {
  const found = [...sources("lib/session"), ...sources("shell")]
    .filter(({ text }) =>
      /^(import|export) (?!type )[^;]*demo-pod\/(browser|seed|pod)";/m.test(text),
    )
    .map(({ name }) => name);
  expect(found).toEqual([]);
});
