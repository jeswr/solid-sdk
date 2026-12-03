// AUTHORED-BY Claude Opus 5.5
// Sign-in lands on the account's chosen start page (02-suite-shell §9).

import { beforeEach, expect, it, vi } from "vitest";
import { h, mount } from "./drive-ui-dom";

const fixture = vi.hoisted(() => ({
  status: "loading",
  active: null as { id: string; name: string } | null,
  params: new URLSearchParams(),
  router: { replace: vi.fn(), prefetch: vi.fn() },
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
vi.mock("../src/shell/environment", () => ({
  useSuiteEnvironment: () => ({ NEXT_PUBLIC_SUITE_KNOWN_PROVIDERS: [] }),
}));
vi.mock("../src/shell/app-frame-loaders", () => ({ preloadAppFrame: async () => {} }));
vi.mock("../src/shell/registration/use-registration", () => ({
  useRegistration: () => ({ available: false }),
  SIGNUP_UNAVAILABLE_PARAM: "signup",
  SIGNUP_UNAVAILABLE_KEY: "signin.unavailable",
}));
vi.mock("../src/shell/public/demo-button", () => ({ DemoButton: () => null }));
vi.mock("../src/shell/public/pod-explainer", () => ({ PodExplainer: () => null }));

import SignInPage from "../src/shell/public/sign-in-page";

beforeEach(() => {
  localStorage.clear();
  fixture.status = "loading";
  fixture.active = null;
  fixture.params = new URLSearchParams();
  fixture.router.replace.mockClear();
});

it("lands on the signed-in account's start page when no destination was asked for", async () => {
  localStorage.setItem("suite.prefs.v1.alice", JSON.stringify({ startPage: "/tasks" }));
  fixture.status = "ready";
  fixture.active = { id: "alice", name: "Alice" };
  await mount(h(SignInPage));
  expect(fixture.router.replace).toHaveBeenCalledWith("/tasks");
});

it("keeps an explicit safe destination over the start page", async () => {
  localStorage.setItem("suite.prefs.v1.alice", JSON.stringify({ startPage: "/tasks" }));
  fixture.status = "ready";
  fixture.active = { id: "alice", name: "Alice" };
  fixture.params.set("next", "/docs");
  await mount(h(SignInPage));
  expect(fixture.router.replace).toHaveBeenCalledWith("/docs");
});

it("falls back to Home for an account without a start page", async () => {
  fixture.status = "ready";
  fixture.active = { id: "bob", name: "Bob" };
  await mount(h(SignInPage));
  expect(fixture.router.replace).toHaveBeenCalledWith("/home");
});
