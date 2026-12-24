// AUTHORED-BY Claude Opus 5.6
import { beforeEach, expect, it, vi } from "vitest";
import { act, h, mount } from "./drive-ui-dom";

const fixture = vi.hoisted(() => ({
  replace: vi.fn(),
  registration: { ready: true, available: false },
  own: "https://login.inrupt.com/" as string | undefined,
  known: ["https://pods.example/"],
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: fixture.replace, push: vi.fn(), prefetch: vi.fn() }),
}));
vi.mock("../src/shell/environment", () => ({
  useSuiteEnvironment: () => ({
    NEXT_PUBLIC_SUITE_DEMO: true,
    NEXT_PUBLIC_SUITE_IDP: fixture.own,
    NEXT_PUBLIC_SUITE_IDP_NAME: "Inrupt",
    NEXT_PUBLIC_SUITE_KNOWN_PROVIDERS: fixture.known,
  }),
}));
vi.mock("../src/shell/session/accounts-context", () => ({
  useAccounts: () => ({ status: "signed-out", signInDemo: vi.fn() }),
}));
vi.mock("../src/shell/sync/online", () => ({ useSyncSnapshot: () => ({ online: true }) }));
vi.mock("../src/shell/registration/provider-run", () => ({ activeProviderRun: () => undefined }));
vi.mock("../src/shell/registration/use-registration", () => ({
  useRegistration: () => fixture.registration,
  registrationJustFinished: () => false,
  clearRegistrationFinished: vi.fn(),
}));

import { PodExplainer } from "../src/shell/public/pod-explainer";
import { SignupFlow } from "../src/shell/registration/signup";

beforeEach(() => fixture.replace.mockClear());

it("says where to get an account instead of leading back to sign-in", async () => {
  const view = await mount(h(SignupFlow));
  expect(fixture.replace).not.toHaveBeenCalled();
  expect(view.host.querySelector("h1")?.textContent).toBe("Get an account");
  expect(
    [...view.host.querySelectorAll("a")].map((link) => [
      link.textContent,
      link.getAttribute("href"),
    ]),
  ).toEqual([
    ["Inrupt (opens in a new tab)", "https://start.inrupt.com/"],
    ["pods.example (opens in a new tab)", "https://pods.example/"],
    ["I have an account", "/signin"],
  ]);
  expect(view.host.querySelector("button")?.textContent).toBe("Try it with a demo pod");
});

it("doesn't suggest Inrupt for a first account unless it is the suite's own provider", async () => {
  fixture.own = undefined;
  fixture.known = ["https://login.inrupt.com/", "https://pods.example/"];
  const view = await mount(h(SignupFlow));
  expect(view.host.textContent).toContain("pods.example");
  expect(view.host.innerHTML).not.toContain("inrupt");
});

it("explains a pod in the small sheet at the bottom", async () => {
  const view = await mount(h(PodExplainer));
  await act(() => view.host.querySelector("button")?.click());
  const sheet = document.querySelector("[data-slot=sheet-content]");
  expect(sheet?.className).toContain("bottom-0");
  expect(sheet?.textContent).toContain("A pod is a place to keep your data online.");
});
