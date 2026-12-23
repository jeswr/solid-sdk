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

const router = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

import {
  answerLeaving,
  leavingNeedsWarning,
  warnBeforeLeaving,
} from "../../src/shell/lib/leave-warning";
import { ShellLink, useShellNavigate } from "../../src/shell/shell-link";

afterEach(() => {
  cleanup();
  router.push.mockClear();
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

it("lets the phone app ask for itself, and leaves only on its answer", () => {
  const assign = vi.fn();
  vi.stubGlobal("location", { ...window.location, assign });
  render(<ShellLink href="/drive">Drive</ShellLink>);
  const asked: (() => void)[] = [];
  const stop = answerLeaving((go) => asked.push(go));
  const release = warnBeforeLeaving();
  const preventDefault = vi.fn();
  links.onNavigate.get("/drive")?.({ preventDefault });
  expect(preventDefault).toHaveBeenCalledOnce();
  expect(router.push).not.toHaveBeenCalled();
  asked[0]?.();
  expect(router.push).toHaveBeenCalledExactlyOnceWith("/drive");
  expect(assign).not.toHaveBeenCalled();
  answerLeaving(() => {});
  // Releasing an older question leaves the newer one in place.
  stop();
  links.onNavigate.get("/drive")?.({ preventDefault });
  expect(assign).not.toHaveBeenCalled();
  answerLeaving(() => {})();
  links.onNavigate.get("/drive")?.({ preventDefault });
  expect(assign).toHaveBeenCalledOnce();
  release();
});

it("applies the same rule to search results, shortcuts and New actions", () => {
  const assign = vi.fn();
  vi.stubGlobal("location", { ...window.location, assign });
  let navigate!: (href: string) => void;
  function Probe() {
    navigate = useShellNavigate();
    return null;
  }
  render(<Probe />);
  navigate("/notes");
  expect(router.push).toHaveBeenCalledExactlyOnceWith("/notes");
  const release = warnBeforeLeaving();
  navigate("/tasks");
  expect(assign).toHaveBeenCalledExactlyOnceWith("/tasks");
  expect(router.push).toHaveBeenCalledOnce();
  release();
});

it("closes the page without asking once everything is saved", () => {
  let unsaved = true;
  const release = warnBeforeLeaving(() => unsaved);
  const close = () => {
    const unload = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(unload);
    return unload.defaultPrevented;
  };
  expect(close()).toBe(true);
  unsaved = false;
  expect(close()).toBe(false);
  expect(leavingNeedsWarning()).toBe(false);
  release();
});
