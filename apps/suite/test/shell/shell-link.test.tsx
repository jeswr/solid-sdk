// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom

import { BottomTabBar, NavigationLinkProvider } from "@jeswr/suite-ui";
import type { ComponentProps } from "react";
import { afterEach, expect, it, vi } from "vitest";
import {
  cleanup,
  render,
  screen,
} from "../../../../packages/suite-ui/node_modules/@testing-library/react";

type LinkProps = ComponentProps<"a"> & { onNavigate: (event: { preventDefault(): void }) => void };
const links = vi.hoisted(() => ({ onNavigate: new Map<string, LinkProps["onNavigate"]>() }));
vi.mock("next/link", () => ({
  default: ({ onNavigate, ...props }: LinkProps) => {
    links.onNavigate.set(String(props.href), onNavigate);
    return <a {...props} data-client-link="" />;
  },
}));

import { leavingNeedsWarning, warnBeforeLeaving } from "../../src/shell/lib/leave-warning";
import { ShellLink } from "../../src/shell/shell-link";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("moves between apps without reloading the page", () => {
  render(
    <NavigationLinkProvider value={ShellLink}>
      <BottomTabBar currentApp="tasks" />
    </NavigationLinkProvider>,
  );
  expect(screen.getByRole("link", { name: "Drive" }).hasAttribute("data-client-link")).toBe(true);
});

it("uses a page load, which warns, only while leaving would lose work", () => {
  const assign = vi.fn();
  vi.stubGlobal("location", { ...window.location, assign });
  render(<ShellLink href="/drive">Drive</ShellLink>);
  const navigate = () => {
    const preventDefault = vi.fn();
    links.onNavigate.get("/drive")?.({ preventDefault });
    return preventDefault.mock.calls.length;
  };
  expect(navigate()).toBe(0);
  const release = warnBeforeLeaving();
  const unload = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(unload);
  expect(unload.defaultPrevented).toBe(true);
  expect(navigate()).toBe(1);
  expect(assign).toHaveBeenCalledExactlyOnceWith("/drive");
  release();
  expect(leavingNeedsWarning()).toBe(false);
  expect(navigate()).toBe(0);
});
