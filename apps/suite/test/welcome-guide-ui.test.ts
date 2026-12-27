// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import { I18nProvider } from "@jeswr/suite-i18n/react";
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
import * as provider from "../src/welcome/walkthrough-provider";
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
const stepBox = (host: Element, name: string) => {
  const input = host.querySelector<HTMLInputElement>(`#step-${name} input`);
  if (!input) throw new Error(`Missing walkthrough step: ${name}`);
  return input;
};
const click = (element: Element | null | undefined) =>
  act(async () => {
    element?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  });

it("keeps each tick visible while the guide's next render is pending", async () => {
  // During startup React may defer the provider's update beyond the native input event.
  // Keep its old snapshot until the next render, as on a busy phone.
  const toggle = vi.fn();
  const state = {
    ready: true,
    ui: { started: true, dismissed: false, collapsed: false },
    progress: { done: [] as string[] },
    toggle,
    start: vi.fn(),
    collapse: vi.fn(),
    dismiss: vi.fn(),
  };
  vi.spyOn(provider, "useWalkthrough").mockReturnValue(state);
  const { host, render } = await mount(h(WalkthroughPage));
  const drive = stepBox(host, "drive");
  drive.focus();
  const seen: boolean[] = [];
  drive.addEventListener("input", () => seen.push(drive.checked));
  await click(drive);
  expect(drive.checked).toBe(true);
  await render(h(WalkthroughPage));
  expect(drive.checked).toBe(true);
  await click(drive);
  expect(drive.checked).toBe(false);
  expect(seen).toEqual([true, false]);
  expect(toggle.mock.calls).toEqual([["drive"], ["drive"]]);
  // A change made from the dock while the page was hidden still reaches the same input.
  state.progress = { done: ["drive"] };
  await render(h(WalkthroughPage));
  expect(drive.checked).toBe(true);
  expect(document.activeElement).toBe(drive);
});

it("reads saved progress before enabling the steps and keeps edits from the dock and page", async () => {
  phone = false;
  localStorage.setItem("suite.walkthrough.v1", JSON.stringify({ done: ["home"] }));
  const { host } = await guide();
  const box = (name: string) => stepBox(host, name);
  expect(box("home").checked).toBe(true);
  expect(box("drive").checked).toBe(false);
  await click(dock(host).querySelector("input"));
  expect(box("drive").checked).toBe(true);
  await click(box("home"));
  expect(box("home").checked).toBe(false);
  expect(JSON.parse(localStorage.getItem("suite.walkthrough.v1") ?? "null")).toEqual({
    done: ["drive"],
  });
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
it.each([
  ["es", "Tus datos son tuyos en todas las aplicaciones", "Documentos", "Guía paso a paso"],
  ["fr", "Vos données vous appartiennent dans chaque application", "Documents", "Visite guidée"],
  ["de", "Deine Daten gehören dir. In jeder App.", "Dokumente", "Rundgang"],
  ["pt", "Os seus dados são seus em todas as aplicações", "Documentos", "Visita guiada"],
  ["ar", "بياناتك ملكك في كل التطبيقات", "المستندات", "جولة إرشادية"],
] as const)("translates the welcome, app cards and guide together in %s", async (locale, title, docs, guideTitle) => {
  const { host, render } = await mount(h(I18nProvider, { locale, children: h(WelcomePage) }));
  expect(host.querySelector("h1")?.textContent).toBe(title);
  expect(card(host)?.querySelector("h3")?.textContent).toBe(docs);
  expect(card(host)?.querySelector("p")?.textContent).not.toContain("Write and edit");
  expect(host.querySelector('[href="/permissions"] p')?.textContent).not.toContain("Now part of");
  expect(host.textContent).not.toContain("Ready to try");
  await render(
    h(I18nProvider, {
      locale,
      children: h(WalkthroughProvider, null as never, h(WalkthroughPage), h(WalkthroughDock)),
    }),
  );
  expect(host.querySelector("h1")?.textContent).toBe(guideTitle);
  expect(host.querySelector("#step-docs h2")?.textContent).toContain(docs);
  expect(host.textContent).not.toContain("I have tried");
  expect(dock(host).textContent).not.toContain("Open a folder");
});
it("names the tab after the current heading on the welcome and walkthrough pages", async () => {
  const page = (body: ReturnType<typeof h>) =>
    h(I18nProvider, { locale: "de", children: h("main", { id: "main-content" }, body) });
  const { render } = await mount(page(h(WelcomePage)));
  expect(document.title).toBe("Deine Daten gehören dir. In jeder App. · Solid Suite");
  await render(page(h(WalkthroughProvider, null as never, h(WalkthroughPage))));
  expect(document.title).toBe("Rundgang · Solid Suite");
});

it("opens the demo from a welcome card when signed out", async () => {
  const { host } = await mount(h(WelcomePage));
  expect(host.textContent).toContain("try it with example data");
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
