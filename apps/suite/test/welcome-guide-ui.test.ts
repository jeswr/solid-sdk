// AUTHORED-BY Claude Opus 5.6
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, h, mount } from "./drive-ui-dom";

const fixture = vi.hoisted(() => ({
  pathname: "/drive/my",
  push: vi.fn(),
  signInDemo: vi.fn(async () => {}),
  accounts: { active: null as object | null, status: "signed-out" },
  env: { NEXT_PUBLIC_SUITE_DEMO: true },
}));
vi.mock("next/navigation", () => ({
  usePathname: () => fixture.pathname,
  useParams: () => ({}),
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: fixture.push, replace: vi.fn(), prefetch: vi.fn() }),
}));
vi.mock("next/link", async () => {
  const { createElement } = await import("react");
  return { default: (props: object) => createElement("a", props) };
});
vi.mock("../src/shell/environment", () => ({ useSuiteEnvironment: () => fixture.env }));
vi.mock("../src/shell/session/accounts-context", () => ({
  useAccounts: () => ({ ...fixture.accounts, signInDemo: fixture.signInDemo }),
}));
vi.mock("../src/shell/registration/use-registration", () => ({
  useRegistration: () => ({ available: false }),
}));
vi.mock("../src/welcome/videos", () => ({ WelcomeVideos: () => null }));

import { WalkthroughDock, WalkthroughPage } from "../src/welcome/walkthrough";
import { WalkthroughProvider } from "../src/welcome/walkthrough-provider";
import { WelcomePage } from "../src/welcome/welcome-page";

let phone = false;
beforeEach(() => {
  localStorage.clear();
  fixture.push.mockClear();
  fixture.signInDemo.mockClear();
  fixture.accounts = { active: null, status: "signed-out" };
  fixture.env = { NEXT_PUBLIC_SUITE_DEMO: true };
  vi.spyOn(window, "matchMedia").mockImplementation(
    () => ({ matches: phone }) as unknown as MediaQueryList,
  );
});
afterEach(() => vi.restoreAllMocks());

const guide = () =>
  mount(h(WalkthroughProvider, null as never, h(WalkthroughPage), h(WalkthroughDock)));
const dock = (host: Element) => host.querySelector("aside") as HTMLElement;
const click = (element: Element | null | undefined) =>
  act(async () => {
    element?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  });

it("starts as one line on a phone, for the page that is open, and folds away after Go", async () => {
  phone = true;
  const { host } = await guide();
  const [toggle, dismiss] = dock(host).querySelectorAll("button");
  expect(dock(host).dataset.collapsed).toBe("true");
  expect(toggle?.textContent).toBe("Open guide: Drive");
  expect(dismiss?.getAttribute("aria-label")).toBe("Dismiss guide");
  await click(toggle);
  expect(dock(host).querySelector("h2")?.textContent).toBe("Try now: Drive");
  expect(dock(host).dataset.collapsed).toBeUndefined();
  await click(dock(host).querySelector(".welcome-actions a"));
  expect(dock(host).dataset.collapsed).toBe("true");
});

it("starts open on a wide screen, and stays open after Go", async () => {
  phone = false;
  const { host } = await guide();
  expect(dock(host).dataset.collapsed).toBeUndefined();
  await click(dock(host).querySelector(".welcome-actions a"));
  expect(dock(host).dataset.collapsed).toBeUndefined();
});

const card = (host: Element) => host.querySelector('a[data-app="docs"]');
it("opens the demo from a welcome card when signed out", async () => {
  const { host } = await mount(h(WelcomePage));
  expect(host.textContent).toContain("made-up things in the demo pod");
  await click(card(host));
  expect(fixture.signInDemo).toHaveBeenCalledOnce();
  expect(fixture.push).toHaveBeenCalledWith("/docs");
});

it("says so when the demo can't be opened", async () => {
  fixture.signInDemo.mockRejectedValueOnce(new Error("no"));
  const { host } = await mount(h(WelcomePage));
  await click(card(host));
  expect(fixture.push).not.toHaveBeenCalled();
  expect(host.querySelector('[aria-labelledby="apps-title"] [role=alert]')?.textContent).toContain(
    "couldn't open the demo",
  );
});

it("leaves the cards as plain links when signed in, and leads to sign-in without a demo", async () => {
  fixture.accounts = { active: {}, status: "ready" };
  const signedIn = await mount(h(WelcomePage));
  await click(card(signedIn.host));
  expect(fixture.signInDemo).not.toHaveBeenCalled();
  expect(card(signedIn.host)?.getAttribute("href")).toBe("/docs");
  fixture.accounts = { active: null, status: "signed-out" };
  fixture.env = { NEXT_PUBLIC_SUITE_DEMO: false };
  const { host } = await mount(h(WelcomePage));
  expect(card(host)?.getAttribute("href")).toBe("/signin?next=%2Fdocs");
});
