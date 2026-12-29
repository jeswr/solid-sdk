// AUTHORED-BY Claude Fable 5.2
//
// The file browser holds per-account state. This pins that it is a fresh instance for each
// account, both through the real provider (sign-in as another account) and when the session
// is replaced in a single render, which only the `key` protects against.
import type { SignedInSession } from "@jeswr/app-session/react";
import { SessionProvider } from "@jeswr/app-session/react";
import { fakePodAuth, identity, POD_ROOT, WEB_ID } from "@jeswr/app-session/testing";
import { ThemeProvider } from "@jeswr/app-shell";
import { act, cleanup, render, screen } from "@testing-library/react";
import { type ReactNode, useEffect } from "react";
import { afterEach, expect, it, vi } from "vitest";

const seams = vi.hoisted(() => ({
  replaced: null as SignedInSession | null,
  lifecycle: vi.fn(),
}));
vi.mock("@jeswr/app-session/react", async (original) => {
  const actual = await original<typeof import("@jeswr/app-session/react")>();
  return {
    ...actual,
    // With `replaced` set, the gate and hook hand out that session directly.
    SessionGate: (props: Parameters<typeof actual.SessionGate>[0]) =>
      seams.replaced
        ? (props.children as (signedIn: SignedInSession) => ReactNode)(seams.replaced)
        : actual.SessionGate(props),
    useSession: () => {
      const real = actual.useSession();
      return seams.replaced ? { ...real, ...seams.replaced } : real;
    },
  };
});
vi.mock("@jeswr/pod-drive/ui", () => ({
  FileBrowser: ({ rootUrl }: { rootUrl: string }) => {
    // biome-ignore lint/correctness/useExhaustiveDependencies: records each mount once.
    useEffect(() => {
      seams.lifecycle("mount", rootUrl);
      return () => seams.lifecycle("unmount", rootUrl);
    }, []);
    return <div data-testid="browser">{rootUrl}</div>;
  },
}));
vi.mock("@jeswr/solid-elements/react", () => ({
  Loading: ({ label }: { label: string }) => <span role="status">{label}</span>,
}));

import { App } from "./App";

const BOB = "https://bob.example/profile/card#me";
const BOB_ROOT = "https://storage.example/bob/";

function tree(fake: ReturnType<typeof fakePodAuth>) {
  return (
    <SessionProvider
      appName="Pod Drive"
      getPodAuth={() => Promise.resolve(fake.auth)}
      auth={fake.auth}
      readProfile={async (webId) => ({ webId, name: "User", storages: [], oidcIssuers: [] })}
    >
      <ThemeProvider>
        <App />
      </ThemeProvider>
    </SessionProvider>
  );
}

afterEach(() => {
  cleanup();
  seams.replaced = null;
  seams.lifecycle.mockReset();
});

it("unmounts the first account's browser and mounts a fresh one for the second", async () => {
  const fake = fakePodAuth();
  fake.auth.restore.mockResolvedValue(identity);
  render(tree(fake));
  expect(await screen.findByTestId("browser")).toHaveTextContent(POD_ROOT);
  await act(async () =>
    fake.emit("login", { ...identity, webId: BOB, subject: BOB, storages: [BOB_ROOT] }),
  );
  expect(await screen.findByTestId("browser")).toHaveTextContent(BOB_ROOT);
  expect(seams.lifecycle.mock.calls).toEqual([
    ["mount", POD_ROOT],
    ["unmount", POD_ROOT],
    ["mount", BOB_ROOT],
  ]);
});

it("remounts the browser when the session is replaced without a signed-out step", async () => {
  const fake = fakePodAuth();
  fake.auth.restore.mockResolvedValue(identity);
  const view = render(tree(fake));
  await screen.findByTestId("browser");
  // Same pod root, different account (a shared pod): only the key tells them apart.
  seams.replaced = {
    webId: BOB,
    session: { webId: BOB, podRoot: POD_ROOT, podRootIsFallback: false },
  };
  view.rerender(tree(fake));
  expect(screen.getByTestId("browser")).toHaveTextContent(POD_ROOT);
  expect(seams.lifecycle.mock.calls).toEqual([
    ["mount", POD_ROOT],
    ["unmount", POD_ROOT],
    ["mount", POD_ROOT],
  ]);
  expect(WEB_ID).not.toBe(BOB);
});
