// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY GPT-6.3 Astra

import { I18nProvider } from "@jeswr/suite-i18n/react";
import { beforeEach, expect, it, vi } from "vitest";
import { act, h, mount } from "./drive-ui-dom";

const fixture = vi.hoisted(() => ({
  canSignUp: false,
  ready: true,
  status: "loading",
  signingOut: false,
  active: null as { name: string } | null,
  params: new URLSearchParams(),
  router: { replace: vi.fn(), prefetch: vi.fn() },
  preloadAppFrame: vi.fn(async () => {}),
  signIn: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => fixture.router,
  useSearchParams: () => fixture.params,
}));
vi.mock("../src/shell/session/accounts-provider", () => ({
  useAccounts: () => ({ ...fixture, accounts: [], backendKinds: [] }),
}));
vi.mock("../src/lib/session/extension-session", () => ({
  useSolidExtension: () => ({ present: false }),
}));
const environment = vi.hoisted(() => ({ NEXT_PUBLIC_SUITE_KNOWN_PROVIDERS: [] as string[] }));
vi.mock("../src/shell/environment", () => ({ useSuiteEnvironment: () => environment }));
vi.mock("../src/shell/app-frame-loaders", () => ({ preloadAppFrame: fixture.preloadAppFrame }));
vi.mock("../src/shell/registration/use-registration", () => ({
  useRegistration: () => ({ ready: fixture.ready, available: fixture.canSignUp }),
}));
vi.mock("../src/shell/public/demo-button", () => ({ DemoButton: () => "demo button" }));
vi.mock("../src/shell/public/pod-explainer", () => ({ PodExplainer: () => null }));

import SignInPage from "../src/shell/public/sign-in-page";
import { SignInError } from "../src/shell/session/types";

beforeEach(() => {
  fixture.status = "loading";
  fixture.signingOut = false;
  fixture.active = null;
  fixture.params = new URLSearchParams();
  fixture.router.replace.mockClear();
  fixture.router.prefetch.mockClear();
  fixture.preloadAppFrame.mockClear();
});

it("waits for sign-in to start before fetching the app and its frame", async () => {
  fixture.status = "signed-out";
  fixture.params.set("next", "/docs/new");
  const reply = Promise.withResolvers<never>();
  const view = await mount(h(SignInPage));
  const input = view.host.querySelector("input[type=url]") as HTMLInputElement;
  await act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(
      input,
      "https://alice.example/profile/card#me",
    );
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(fixture.router.prefetch).not.toHaveBeenCalled();
  expect(fixture.preloadAppFrame).not.toHaveBeenCalled();
  fixture.signIn.mockReturnValueOnce(reply.promise);
  await act(() => input.form?.requestSubmit());
  expect(fixture.router.prefetch).toHaveBeenCalledWith("/docs/new");
  expect(fixture.preloadAppFrame).toHaveBeenCalledOnce();
  await act(() => reply.reject(new SignInError("cancelled")));
});

it("navigates when a session restores after the popup's submit handler was lost", async () => {
  const view = await mount(h(SignInPage));
  expect(fixture.router.replace).not.toHaveBeenCalled();
  fixture.status = "ready";
  fixture.active = { name: "Alice" };
  await view.render(h(SignInPage));
  expect(fixture.router.replace).toHaveBeenCalledWith("/home");
  fixture.active = { name: "Alice" };
  await view.render(h(SignInPage));
  expect(fixture.router.replace).toHaveBeenCalledOnce();
});

it.each([
  "/search?q=notes",
  "//foreign.example",
  "https://foreign.example",
])("validates the restored session's next destination %s", async (next) => {
  fixture.status = "ready";
  fixture.active = { name: "Alice" };
  fixture.params.set("next", next);
  await mount(h(SignInPage));
  expect(fixture.router.replace).toHaveBeenCalledWith(next === "/search?q=notes" ? next : "/home");
});

it("keeps add-account sign-in open and never redirects an expired session", async () => {
  fixture.status = "ready";
  fixture.active = { name: "Alice" };
  fixture.params.set("add", "1");
  const view = await mount(h(SignInPage));
  expect(fixture.router.replace).not.toHaveBeenCalled();
  fixture.params.delete("add");
  fixture.status = "expired";
  await view.render(h(SignInPage));
  expect(fixture.router.replace).not.toHaveBeenCalled();
});

it("waits with its buttons while a sign-out finishes, and says so", async () => {
  fixture.status = "signed-out";
  fixture.signingOut = true;
  const view = await mount(h(SignInPage));
  const input = () => view.host.querySelector("input[type=url]") as HTMLInputElement;
  expect(input().matches(":disabled")).toBe(true);
  expect(view.host.textContent).toContain("Finishing signing out…");
  fixture.signingOut = false;
  await view.render(h(SignInPage));
  expect(input().matches(":disabled")).toBe(false);
  expect(view.host.textContent).not.toContain("Finishing signing out…");
});

it("keeps sign-in failures as codes and translates them at render", async () => {
  fixture.status = "signed-out";
  fixture.signIn.mockRejectedValueOnce(new SignInError("cancelled"));
  const page = (locale: string) => h(I18nProvider, { locale, children: h(SignInPage) });
  const view = await mount(page("es"));
  const input = view.host.querySelector("input[type=url]") as HTMLInputElement;
  await act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(
      input,
      "https://alice.example/profile/card#me",
    );
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(() => input.form?.requestSubmit());
  expect(view.host.textContent).toContain("Se canceló el inicio de sesión.");
  await view.render(page("fr"));
  expect(view.host.textContent).toContain("La connexion a été annulée.");
  await view.render(page("de"));
  expect(view.host.textContent).toContain("Die Anmeldung wurde abgebrochen.");
});

it("greets someone without an account first: the demo, then the providers' own websites", async () => {
  fixture.status = "signed-out";
  environment.NEXT_PUBLIC_SUITE_KNOWN_PROVIDERS = [
    "https://solidcommunity.net/",
    "https://login.inrupt.com/",
  ];
  const view = await mount(h(SignInPage));
  environment.NEXT_PUBLIC_SUITE_KNOWN_PROVIDERS = [];
  const text = view.host.textContent ?? "";
  expect(text.indexOf("New here?")).toBeGreaterThan(-1);
  expect(text.indexOf("demo button")).toBeLessThan(text.indexOf("also called a WebID"));
  expect(
    [...view.host.querySelectorAll("a[target=_blank]")].map((a) => a.getAttribute("href")),
  ).toEqual(
    // Inrupt's service is offered for signing in only, not for a first account.
    ["https://solidcommunity.net/"],
  );
});

it("has one way to an account where /signup offers one, not a second list of providers", async () => {
  // The same names stand on the sign-in buttons below, which left people unsure which to press.
  fixture.status = "signed-out";
  fixture.canSignUp = true;
  environment.NEXT_PUBLIC_SUITE_KNOWN_PROVIDERS = ["https://solidcommunity.net/"];
  const view = await mount(h(SignInPage));
  environment.NEXT_PUBLIC_SUITE_KNOWN_PROVIDERS = [];
  fixture.canSignUp = false;
  expect(view.host.querySelector('a[href="/signup"]')?.textContent).toBe("Create an account");
  expect(view.host.querySelector("a[target=_blank]")).toBeNull();
});

it("lists no providers while /signup's answer is awaited: the buttons below would move", async () => {
  fixture.status = "signed-out";
  fixture.ready = false;
  environment.NEXT_PUBLIC_SUITE_KNOWN_PROVIDERS = ["https://solidcommunity.net/"];
  const view = await mount(h(SignInPage));
  environment.NEXT_PUBLIC_SUITE_KNOWN_PROVIDERS = [];
  fixture.ready = true;
  expect(view.host.querySelector("a[target=_blank]")).toBeNull();
  // The link is there from the start: added later, it would move the buttons too.
  expect(view.host.querySelector('a[href="/signup"]')?.textContent).toBe("Create an account");
});

it.each([
  "issuer-not-authorized",
  "ambiguous-issuer",
  "session-elsewhere",
  "invalid-identity",
] as const)("explains %s without the word WebID", async (code) => {
  fixture.status = "signed-out";
  fixture.signIn.mockRejectedValueOnce(new SignInError(code));
  const view = await mount(h(SignInPage));
  const input = view.host.querySelector("input[type=url]") as HTMLInputElement;
  await act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(
      input,
      "https://alice.example/profile/card#me",
    );
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(() => input.form?.requestSubmit());
  const alert = view.host.querySelector("[role=alert]")?.textContent;
  expect(alert).toMatch(/\bID\b/);
  expect(alert).not.toContain("WebID");
});

it("says that the account's profile isn't public, and who can open it", async () => {
  fixture.status = "signed-out";
  fixture.signIn.mockRejectedValueOnce(new SignInError("profile-closed"));
  const view = await mount(h(SignInPage));
  const input = view.host.querySelector("input[type=url]") as HTMLInputElement;
  await act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(
      input,
      "https://alice.example/profile/card#me",
    );
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(() => input.form?.requestSubmit());
  const alert = view.host.querySelector("[role=alert]")?.textContent;
  expect(alert).toContain("profile isn't public");
  expect(alert).toContain("Whoever runs your pod service can open it again.");
});
