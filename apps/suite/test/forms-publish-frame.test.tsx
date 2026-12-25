// AUTHORED-BY GPT-6.3 Astra
// @vitest-environment jsdom
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import {
  cleanup,
  render,
  screen,
} from "../../../packages/suite-ui/node_modules/@testing-library/react";
import { FormsApp } from "../src/apps/forms/components/forms-app";
import { PublishApp } from "../src/apps/publish/components/publish-app";

const session = vi.hoisted(() => ({ status: "loading" }));
vi.mock("../src/lib/session/pod-session", () => ({
  usePodSessionState: () => session,
  PodSessionProvider: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("../src/shell/app-frame", () => ({
  AppFrame: ({ app, children }: { app: string; children: ReactNode }) => (
    <main aria-label={app}>{children}</main>
  ),
  AppSessionGuard: ({ children }: { children: ReactNode }) => children,
  AppHeading: ({ children }: { children: ReactNode }) => <h1>{children}</h1>,
}));
vi.mock("../src/lib/route-params", () => ({ useRoutePathname: () => "/forms" }));
vi.mock("../src/shell/sync/offline-provider", () => ({ useConnectionState: () => "online" }));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
it.each([
  "loading",
  "error",
  "signed-out",
])("keeps the app frame while opening the session (%s)", (status) => {
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
  }));
  session.status = status;
  render(<PublishApp />);
  expect(screen.getByRole("main", { name: "publish" })).toBeTruthy();
  cleanup();
  render(
    <FormsApp>
      <span>Forms</span>
    </FormsApp>,
  );
  expect(screen.getByRole("main", { name: "forms" })).toBeTruthy();
});
