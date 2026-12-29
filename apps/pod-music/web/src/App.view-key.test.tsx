// AUTHORED-BY Claude Fable 5.2
//
// Pins the library view's `key` (account and music base). In the running app the shared
// session gate and `useSessionResource` already unmount the view between two accounts, so
// removing the key would pass every other test. Here both are replaced by a fixture that
// moves straight from one value to the next, which leaves the key as the only thing that
// can give the library a fresh mount.
import type { DerivedSession } from "@jeswr/app-session";
import type { SignedInSession } from "@jeswr/app-session/react";
import { ThemeProvider } from "@jeswr/app-shell";
import { act, cleanup, render, screen } from "@testing-library/react";
import { type ReactNode, useEffect } from "react";
import { afterEach, expect, it, vi } from "vitest";
import type { MusicBase } from "./music-base";

const ALICE = "https://alice.example/profile/card#me";
const BOB = "https://bob.example/profile/card#me";
const ROOT = "https://storage.example/shared/";

const fixture = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  const state = { current: undefined as unknown };
  return {
    lifecycle: vi.fn(),
    get: () => state.current,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    set(next: unknown) {
      state.current = next;
      for (const listener of listeners) listener();
    },
  };
});
interface Fixture {
  session: DerivedSession;
  musicBase: MusicBase;
}
const sessionFor = (webId: string): DerivedSession => ({
  webId,
  podRoot: ROOT,
  podRootIsFallback: false,
});
const show = (webId: string, base: string) =>
  fixture.set({ session: sessionFor(webId), musicBase: { base, isFallback: false } });

vi.mock("@jeswr/app-session/react", async (original) => {
  const { useSyncExternalStore } = await import("react");
  const useFixture = () => useSyncExternalStore(fixture.subscribe, fixture.get) as Fixture;
  return {
    ...(await original<typeof import("@jeswr/app-session/react")>()),
    SessionGate: ({ children }: { children: (signedIn: SignedInSession) => ReactNode }) => {
      const { session } = useFixture();
      return children({ webId: session.webId, session });
    },
    useSession: () => ({ ...useFixture(), logout: vi.fn(), fetch: globalThis.fetch }),
  };
});
vi.mock("@jeswr/app-shell", async (original) => {
  const { useSyncExternalStore } = await import("react");
  return {
    ...(await original<typeof import("@jeswr/app-shell")>()),
    // No pass through `null` between two values, unlike the real hook.
    useSessionResource: () =>
      (useSyncExternalStore(fixture.subscribe, fixture.get) as Fixture).musicBase,
  };
});
vi.mock("@jeswr/pod-music", () => ({ MusicStore: class {} }));
vi.mock("@jeswr/pod-music/ui", () => ({
  MusicLibrary: ({ base }: { base: string }) => {
    // biome-ignore lint/correctness/useExhaustiveDependencies: records each mount once.
    useEffect(() => {
      fixture.lifecycle("mount", base);
      return () => fixture.lifecycle("unmount", base);
    }, []);
    return <div data-testid="music-library">{base}</div>;
  },
}));

import { App } from "./App";

afterEach(() => {
  cleanup();
  fixture.lifecycle.mockReset();
});

function mount() {
  show(ALICE, `${ROOT}music/`);
  render(
    <ThemeProvider>
      <App />
    </ThemeProvider>,
  );
  expect(fixture.lifecycle.mock.calls).toEqual([["mount", `${ROOT}music/`]]);
}

it("gives the library a fresh mount when the account changes and the base does not", async () => {
  mount();
  await act(async () => show(BOB, `${ROOT}music/`));
  expect(fixture.lifecycle.mock.calls).toEqual([
    ["mount", `${ROOT}music/`],
    ["unmount", `${ROOT}music/`],
    ["mount", `${ROOT}music/`],
  ]);
});

it("gives the library a fresh mount when the same account's music base changes", async () => {
  mount();
  await act(async () => show(ALICE, `${ROOT}library/`));
  expect(screen.getByTestId("music-library")).toHaveTextContent(`${ROOT}library/`);
  expect(fixture.lifecycle.mock.calls).toEqual([
    ["mount", `${ROOT}music/`],
    ["unmount", `${ROOT}music/`],
    ["mount", `${ROOT}library/`],
  ]);
});

it("keeps the mounted library across a re-render that changes neither", async () => {
  mount();
  await act(async () => show(ALICE, `${ROOT}music/`));
  expect(fixture.lifecycle.mock.calls).toEqual([["mount", `${ROOT}music/`]]);
});
