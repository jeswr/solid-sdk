// AUTHORED-BY Claude Opus 5.6
import type { ReactNode } from "react";
import { expect, it, vi } from "vitest";
import { h, mount } from "./drive-ui-dom";

const mocks = vi.hoisted(() => ({ path: "/home", frame: vi.fn() }));
vi.mock("next/navigation", () => ({
  usePathname: () => mocks.path,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
vi.mock("../src/lib/session/pod-session", () => ({
  PodSessionProvider: ({ children }: { children: ReactNode }) => children,
  usePodSessionState: () => ({ status: "ready", session: { storageUrl: "https://pod.test/" } }),
}));
vi.mock("../src/shell/app-frame", () => ({
  AppSessionGuard: ({ children }: { children: ReactNode }) => children,
  AppHeading: "h1",
  AppFrame: (props: { children: ReactNode }) => {
    mocks.frame(props);
    return props.children;
  },
}));
vi.mock("../src/apps/home/state/use-domain-items", () => ({
  useDomainItems: () => ({ counts: new Map(), apps: [] }),
}));

import { HomeApp } from "../src/apps/home/components/home-app";

it.each([
  ["/home", "home", undefined],
  ["/home/documents", "home", "Documents"],
  ["/home/personal", "home", "Personal"],
  ["/home/personal/i/abc", "home", "Personal"],
  ["/shared", "home", "Shared with me"],
  ["/connect", "home", "Connect services"],
  ["/permissions", "permissions", "Permissions"],
  ["/permissions/a/abc", "permissions", "Permissions"],
  ["/permissions/requests", "permissions", "Requests"],
  ["/permissions/history", "permissions", "History"],
])("names %s for the tab, and marks %s in the rail", async (path, app, pageTitle) => {
  mocks.path = path;
  const view = await mount(h(HomeApp, null, "page"));
  expect(mocks.frame.mock.lastCall?.[0]).toMatchObject({ app });
  expect(mocks.frame.mock.lastCall?.[0].pageTitle).toBe(pageTitle);
  await view.unmount();
});
