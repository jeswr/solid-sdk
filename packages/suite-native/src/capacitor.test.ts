// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
import { expect, test, vi } from "vitest";

vi.mock("@capacitor/core", () => ({
  registerPlugin: (name: string) => ({ pluginName: name }),
  SystemBars: { pluginName: "SystemBars" },
}));

test("registers the native plugins by their native names", async () => {
  const bindings = await import("./capacitor.js");
  expect(bindings.authSessionPlugin).toEqual({ pluginName: "SuiteAuthSession" });
  expect(bindings.shareIntakePlugin).toEqual({ pluginName: "SuiteShareIntake" });
  expect(bindings.shareStagingPlugin).toEqual({ pluginName: "SuiteShareStaging" });
  expect(bindings.secureStorePlugin).toEqual({ pluginName: "SuiteSecureStore" });
  expect(bindings.filesPlugin).toEqual({ pluginName: "SuiteFiles" });
  expect(bindings.pushPlugin).toEqual({ pluginName: "SuitePush" });
  expect(bindings.sharePlugin).toEqual({ pluginName: "Share" });
  expect(bindings.appPlugin).toEqual({ pluginName: "App" });
  expect(bindings.systemBarsPlugin).toEqual({ pluginName: "SystemBars" });
});

test("warns that plugin proxies must never be resolved from a promise (sst-swjn)", async () => {
  const { readFile } = await import("node:fs/promises");
  const source = await readFile(new URL("./capacitor.ts", import.meta.url), "utf8");
  expect(source).toMatch(/Never return one from an async function, resolve a\s+\* promise with it/);
  // The hazard itself: a proxy that answers every property, `then` included, is adopted by
  // `await`, while a plain object that delegates to it resolves as itself.
  const proxy = new Proxy(
    {},
    {
      get: (_target, key) => (_resolve: unknown, reject?: (error: Error) => void) =>
        reject?.(new Error(`${String(key)}() is not implemented`)),
    },
  );
  await expect(Promise.resolve(proxy)).rejects.toThrow("then() is not implemented");
  const plain = { authenticate: () => (proxy as { authenticate: () => void }).authenticate() };
  await expect(Promise.resolve(plain)).resolves.toBe(plain);
});
