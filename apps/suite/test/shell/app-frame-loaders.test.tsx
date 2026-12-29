// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom

import { type ReactNode, Suspense } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  cleanup,
  render,
  screen,
} from "../../../../packages/suite-ui/node_modules/@testing-library/react";

vi.mock("../../src/shell/suite-shell", () => ({
  SuiteShell: ({ children }: { children: ReactNode }) => <main>{children}</main>,
}));
vi.mock("../../src/shell/session/session-guard", () => ({
  SessionGuard: ({ children }: { children: ReactNode }) => <section>{children}</section>,
}));

beforeEach(() => vi.resetModules());
afterEach(cleanup);

async function frame() {
  const { LazyGuard, LazyShell, preloadAppFrame } = await import(
    "../../src/shell/app-frame-loaders"
  );
  const show = () =>
    render(
      <Suspense fallback={<p>Opening</p>}>
        <LazyGuard>
          <LazyShell app="tasks" pageTitle="Tasks">
            Inbox
          </LazyShell>
        </LazyGuard>
      </Suspense>,
    );
  return { preloadAppFrame, show };
}

it("shows the app at once, with no placeholder, when the shell has already loaded", async () => {
  // A plain lazy component shows its placeholder first even for code that is here, and React
  // then keeps the placeholder up for as long as 300 ms. Every app paid that on every opening.
  const { preloadAppFrame, show } = await frame();
  await preloadAppFrame();
  show();
  expect(screen.queryByText("Opening")).toBeNull();
  expect(screen.getByText("Inbox")).toBeTruthy();
});

it("shows a placeholder until the shell arrives when it has not", async () => {
  const { show } = await frame();
  show();
  expect(screen.getByText("Opening")).toBeTruthy();
  expect(await screen.findByText("Inbox")).toBeTruthy();
});

it("starts loading the shell with the signed-in pages' own code", async () => {
  const { show } = await frame();
  const { PreloadAppFrame } = await import("../../src/shell/preload-app-frame");
  render(<PreloadAppFrame />);
  await vi.dynamicImportSettled();
  show();
  expect(screen.queryByText("Opening")).toBeNull();
});
