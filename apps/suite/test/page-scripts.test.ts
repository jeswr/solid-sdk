// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it, vi } from "vitest";

const src = join(import.meta.dirname, "../src");
const pushModules = vi.hoisted(() => new Set<string>());
const registry = vi.hoisted(() => vi.fn(() => []));
const docsParts = vi.hoisted(() => new Set<string>());
vi.mock("../src/apps/docs/components/document-editor", async (original) => {
  docsParts.add("editor");
  return original();
});
vi.mock("../src/apps/docs/editor/copy", async (original) => {
  docsParts.add("copy");
  return original();
});
vi.mock("../src/apps/docs/editor/import-document", async (original) => {
  docsParts.add("import");
  return original();
});
vi.mock("../src/apps/docs/editor/export-document", async (original) => {
  docsParts.add("export");
  return original();
});
vi.mock("../src/apps/docs/lib/convert/docx-import", async (original) => {
  docsParts.add("Word");
  return original();
});
vi.mock("docx", async (original) => {
  docsParts.add("Word writer");
  return original();
});

import "../src/apps/docs/components/docs-workspace";

it("opens the document list without the editor and edits without file converters", async () => {
  expect([...docsParts]).toEqual([]);
  await import("../src/apps/docs/components/document-editor");
  expect([...docsParts].sort()).toEqual(["copy", "editor"]);
  await Promise.all([
    import("../src/apps/docs/editor/import-document"),
    import("../src/apps/docs/editor/export-document"),
  ]);
  // Importing plain text and downloading HTML have no use for Word's archive readers.
  expect([...docsParts].sort()).toEqual(["copy", "editor", "export", "import"]);
});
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

// The app layout normally supplies the outline around a suspended route. The layout
// itself (or a standalone page) has no such safety net.
it("always shows a fallback when a whole app suspends", () => {
  const root = join("app", "(suite)");
  const found = sources(root)
    .filter(({ name }) => {
      const [app = "", leaf, nested] = name.slice(root.length + 1).split("/");
      return (
        !nested &&
        (leaf === "layout.tsx" ||
          (leaf === "page.tsx" && !existsSync(join(src, root, app, "layout.tsx"))))
      );
    })
    .filter(({ text }) => /<Suspense\s*>/.test(text))
    .map(({ name }) => name);
  expect(found).toEqual([]);
});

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
