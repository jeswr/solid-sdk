// AUTHORED-BY Claude Opus 5.5
// sst-94cf and sst-3b9o: a native first launch with no account offers sign-in, and says why
// sign-in cannot finish while the device is offline (MOB-P3 §4).
import { I18nProvider } from "@jeswr/suite-i18n/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, h, mount } from "./drive-ui-dom";

const fixture = vi.hoisted(() => ({
  router: { replace: vi.fn(), prefetch: vi.fn() },
}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/drive/my/",
  useRouter: () => fixture.router,
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("../src/lib/session/pod-session", () => ({
  PodSessionProvider: ({ children }: { children: ReactNode }) => children,
  usePodSessionState: () => ({ status: "signed-out" }),
}));
vi.mock("../src/shell/session/accounts-provider", () => ({
  useAccounts: () => ({
    status: "signed-out",
    active: null,
    accounts: [],
    backendKinds: [],
    signIn: vi.fn(),
  }),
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
vi.mock("../src/components/native-migration-notice", () => ({ NativeMigrationNotice: () => null }));

import { AppSession } from "../src/shell/app-session";
import SignInPage from "../src/shell/public/sign-in-page";

const OFFLINE = "You're offline. Connect to sign in.";
let online = true;
beforeEach(() => {
  online = true;
  Object.defineProperty(navigator, "onLine", { configurable: true, get: () => online });
});
afterEach(() => {
  vi.unstubAllEnvs();
});

const drive = () =>
  h(AppSession, {
    name: "Drive",
    className: "drv-boot",
    signedOut: h("p", null, "Sign-in is not available in this preview build."),
    children: () => h("p", null, "Drive"),
  });

async function goOffline() {
  online = false;
  await act(() => {
    window.dispatchEvent(new Event("offline"));
  });
}

it("links the native Drive entry to sign-in instead of the preview dead end", async () => {
  vi.stubEnv("NEXT_PUBLIC_SUITE_TARGET", "native");
  const view = await mount(drive());
  expect(view.host.querySelector("h1")?.textContent).toBe("Sign in to open your Drive");
  expect(view.host.querySelector('a[href="/signin"]')?.textContent).toBe("Sign in");
  expect(view.host.textContent).not.toContain("preview build");
  expect(view.host.textContent).not.toContain(OFFLINE);
  await goOffline();
  const notice = [...view.host.querySelectorAll("p")].find((p) => p.textContent === OFFLINE);
  // The gate is already a status region, so the notice is not a nested one.
  expect(notice?.getAttribute("role")).toBeNull();
  expect(view.host.querySelector('a[href="/signin"]')).not.toBeNull();
  await view.unmount();
});

it("keeps the standalone web preview's own signed-out copy, offline or not", async () => {
  online = false;
  const view = await mount(drive());
  expect(view.host.textContent).toContain("Sign-in is not available in this preview build.");
  expect(view.host.querySelector('a[href="/signin"]')).toBeNull();
  expect(view.host.textContent).not.toContain(OFFLINE);
  await view.unmount();
});

it("says why sign-in cannot finish on a native offline cold start", async () => {
  vi.stubEnv("NEXT_PUBLIC_SUITE_TARGET", "native");
  online = false;
  const view = await mount(h(I18nProvider, { locale: "en", children: h(SignInPage) }));
  const notice = view.host.querySelector('[role="status"].shell-public-note');
  expect(notice?.textContent).toBe(OFFLINE);
  online = true;
  await act(() => {
    window.dispatchEvent(new Event("online"));
  });
  expect(view.host.textContent).not.toContain(OFFLINE);
  await view.unmount();
});

it("leaves the web sign-in page to the shell's own offline handling", async () => {
  online = false;
  const view = await mount(h(I18nProvider, { locale: "en", children: h(SignInPage) }));
  expect(view.host.textContent).not.toContain(OFFLINE);
  await view.unmount();
});
