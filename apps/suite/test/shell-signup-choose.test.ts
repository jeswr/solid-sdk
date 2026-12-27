// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import { I18nProvider } from "@jeswr/suite-i18n/react";
import { beforeEach, expect, it, vi } from "vitest";
import { act, click, h, mount } from "./drive-ui-dom";

vi.mock("../src/shell/public/demo-button", () => ({ DemoButton: () => null }));

import { ChooseProvider } from "../src/shell/registration/choose-provider";
import { SignInError } from "../src/shell/session/types";

const choices = [
  {
    issuer: "https://a.example/",
    host: "a.example",
    name: "A",
    signUpUrl: "https://a.example/join",
  },
  {
    issuer: "https://b.example/",
    host: "b.example",
    name: "B",
    description: "Free",
    signUpUrl: "https://start.b.example/",
  },
];
const signInAt = vi.fn<(issuer: string, signal: AbortSignal) => Promise<void>>(async () => {});
const onSignedIn = vi.fn();
beforeEach(() => {
  signInAt.mockClear();
  onSignedIn.mockClear();
});
const page = async (offered = choices) =>
  (
    await mount(
      h(I18nProvider, null, h(ChooseProvider, { choices: offered, signInAt, onSignedIn })),
    )
  ).host;
const button = (host: Element, text: string) =>
  [...host.querySelectorAll("button")].find((item) => item.textContent === text);
const visit = async (host: Element, href: string) => {
  const link = host.querySelector<HTMLAnchorElement>(`a[href="${href}"]`) as HTMLAnchorElement;
  expect(link.target).toBe("_blank");
  link.addEventListener("click", (event) => event.preventDefault());
  await click(link);
};

it("signs in at the provider whose sign-up page was opened", async () => {
  const host = await page();
  expect(host.querySelectorAll("button")).toHaveLength(0);
  await visit(host, "https://start.b.example/");
  await click(button(host, "Sign in with B") as Element);
  expect(signInAt).toHaveBeenCalledExactlyOnceWith("https://b.example/", expect.any(AbortSignal));
  expect(onSignedIn).toHaveBeenCalledOnce();
});

it("needs no choice when there is one provider", async () => {
  const host = await page(choices.slice(0, 1));
  expect(host.textContent).toContain("a.example looks after it for you.");
  await click(button(host, "Sign in with A") as Element);
  expect(signInAt).toHaveBeenCalledWith("https://a.example/", expect.any(AbortSignal));
});

it("keeps the chosen provider but translates its error if the language changes", async () => {
  const app = (locale: string) =>
    h(I18nProvider, {
      locale,
      children: h(ChooseProvider, { choices, signInAt, onSignedIn }),
    });
  const view = await mount(app("es"));
  const { host } = view;
  expect(host.querySelector("h1")?.textContent).toBe("Consigue tu pod");
  await visit(host, "https://start.b.example/");
  signInAt.mockRejectedValueOnce(new SignInError("no-storage"));
  await click(button(host, "Iniciar sesión con B") as Element);
  expect(host.querySelector("[role=alert]")?.textContent).toContain(
    "b.example aún no tiene un pod",
  );
  await view.render(app("fr"));
  expect(host.querySelector("[role=alert]")?.textContent).toContain(
    "b.example n’a pas encore de pod",
  );
  expect(button(host, "Se connecter avec B")).toBeDefined();
  expect(signInAt).toHaveBeenCalledTimes(1);
});

it("says what is missing when the new account has no pod yet", async () => {
  signInAt.mockRejectedValueOnce(new SignInError("no-storage"));
  const host = await page();
  await visit(host, "https://a.example/join");
  await click(button(host, "Sign in with A") as Element);
  expect(host.querySelector("[role=alert]")?.textContent).toBe(
    "Your account at a.example has no pod yet. Create one there, then sign in again.",
  );
  expect(onSignedIn).not.toHaveBeenCalled();
  // Going back to the provider's page clears what went wrong before.
  await visit(host, "https://a.example/join");
  expect(host.querySelector("[role=alert]")).toBeNull();
});

it.each([
  [new SignInError("popup-blocked"), "Allow popups for Solid Suite"],
  [new Error("no detail"), "sign you in"],
])("explains %s", async (failure, text) => {
  signInAt.mockRejectedValueOnce(failure);
  const host = await page(choices.slice(0, 1));
  await click(button(host, "Sign in with A") as Element);
  expect(host.querySelector("[role=alert]")?.textContent).toContain(text);
});

it("can be cancelled while the sign-in window is open", async () => {
  signInAt.mockImplementationOnce(
    (_issuer, signal) =>
      new Promise((_resolve, reject) => {
        signal.addEventListener("abort", () => reject(new SignInError("cancelled")));
      }),
  );
  const host = await page(choices.slice(0, 1));
  await click(button(host, "Sign in with A") as Element);
  const waiting = button(host, "Waiting for the sign-in window…");
  expect(waiting?.getAttribute("aria-disabled")).toBe("true");
  // It keeps the keyboard's place, so pressing it again must not open a second window.
  await click(waiting as Element);
  expect(signInAt).toHaveBeenCalledOnce();
  button(host, "Cancel")?.focus();
  await act(() => button(host, "Cancel")?.click());
  expect(host.querySelector("[role=alert]")?.textContent).toBe("Sign-in was cancelled.");
  const again = button(host, "Sign in with A");
  expect(again?.getAttribute("aria-disabled")).toBe("false");
  expect(document.activeElement).toBe(again);
});
