// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
"use client";
import { type ComponentType, type LazyExoticComponent, lazy } from "react";

/**
 * A lazy component that renders at once when its code is already here. A plain `lazy` always
 * suspends on its first render, even for a chunk that has loaded, and React then holds the
 * screen that replaces the placeholder back for up to 300 ms. Every app opens through the
 * guard and the shell, so every app paid for it.
 */
function preloadable<P>(load: () => Promise<ComponentType<P>>): {
  load: () => Promise<void>;
  Component: LazyExoticComponent<ComponentType<P>>;
} {
  let ready: ComponentType<P> | undefined;
  const run = async () => {
    ready = await load();
    return { default: ready };
  };
  return {
    load: async () => {
      await run();
    },
    Component: lazy(() => {
      const loaded = ready;
      if (!loaded) return run();
      // React reads a thenable that answers synchronously without suspending.
      return {
        // biome-ignore lint/suspicious/noThenProperty: React.lazy takes a thenable.
        then: (resolve: (module: { default: ComponentType<P> }) => void) =>
          resolve({ default: loaded }),
      } as unknown as Promise<{ default: ComponentType<P> }>;
    }),
  };
}

const shell = preloadable(async () => (await import("./suite-shell")).SuiteShell);
const guard = preloadable(async () => (await import("./session/session-guard")).SessionGuard);

export const LazyShell = shell.Component;
export const LazyGuard = guard.Component;

/** Load authenticated chrome while signing in, without opening any pod data. */
export async function preloadAppFrame() {
  await Promise.all([shell.load(), guard.load()]);
}
