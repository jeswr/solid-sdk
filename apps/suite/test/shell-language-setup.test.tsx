// AUTHORED-BY GPT-6.3 Astra
import { I18nProvider } from "@jeswr/suite-i18n/react";
import type { ReactNode } from "react";
import { expect, it, vi } from "vitest";
import { act, click, mount } from "./drive-ui-dom";

const fixture = vi.hoisted(() => ({
  update: vi.fn(),
  account: { kind: "demo", id: "1", name: "ياسمين", storageUrl: "https://pod.example/" },
  registration: {
    available: true,
    ready: true,
    mode: "provider",
    methods: ["password"],
    providerHost: "pod.example",
    previewUrls: vi.fn(),
    checkUsername: vi.fn(),
  },
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }) }));
vi.mock("next/link", () => ({
  default: ({ children, href }: { children: ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
}));
vi.mock("../src/shell/sync/online", () => ({ useSyncSnapshot: () => ({ online: true }) }));
vi.mock("../src/shell/registration/provider-run", () => ({ activeProviderRun: () => undefined }));
vi.mock("../src/shell/registration/use-registration", () => ({
  useRegistration: () => fixture.registration,
  registrationJustFinished: () => false,
}));
vi.mock("../src/shell/public/sign-up-help", () => ({ SignUpHelp: () => null }));
vi.mock("../src/shell/public/demo-button", () => ({ DemoButton: () => null }));
vi.mock("../src/shell/session/accounts-provider", () => ({
  useAccounts: () => ({ active: fixture.account }),
}));
vi.mock("../src/shell/session/session-guard", () => ({
  SessionGuard: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("../src/shell/settings/preferences", () => ({
  useAllPreferences: () => ({ ready: true, preferences: { onboarding: "not-started" } }),
  usePreferences: () => ({ value: "system", update: fixture.update }),
}));
vi.mock("../src/shell/settings/start-page", () => ({ useStartPage: () => "/tasks" }));

import Privacy from "../src/app/(public)/privacy/page";
import { OnboardingPage } from "../src/shell/onboarding/onboarding";
import { ProgressPanel } from "../src/shell/registration/progress-panel";
import { SignupFlow } from "../src/shell/registration/signup";

it("explains storage and sharing in the language of the consent link, with the same disclosures", async () => {
  const renderPage = (locale: string) => (
    <I18nProvider locale={locale}>
      <main id="main-content">
        <Privacy />
      </main>
    </I18nProvider>
  );
  const { host } = await mount(renderPage("fr"));
  expect(host.querySelector("h1")?.textContent).toBe("Comment vos données sont stockées");
  expect(document.title).toBe("Comment vos données sont stockées · Solid Suite");
  expect(host.querySelectorAll("li")).toHaveLength(4);
  for (const name of ["Solid Suite", "Anthropic", "Google", "Apple", "GitHub", "Spotify"])
    expect(host.textContent).toContain(name);
  expect(host.querySelector('a[href="/signup"]')?.textContent).toBe(
    "Revenir à la création du compte",
  );
});
it("updates validation messages when switching language without submitting again", async () => {
  const page = (locale: string) => (
    <I18nProvider locale={locale}>
      <SignupFlow />
    </I18nProvider>
  );
  const { host, render } = await mount(page("es"));
  expect(host.querySelector("h1")?.textContent).toBe("Crea tu cuenta");
  expect(host.textContent).toContain("pod.example");
  expect(host.querySelector("#signup-email")?.getAttribute("dir")).toBe("ltr");
  await act(() => host.querySelector("form")?.requestSubmit());
  expect(host.querySelector("#signup-display-name-error")?.textContent).toBe("Escribe tu nombre.");
  expect(host.querySelector("#signup-email-error")?.textContent).toBe(
    "Escribe tu correo electrónico.",
  );
  await render(page("ar"));
  expect(host.querySelector("#signup-display-name-error")?.textContent).toBe("أدخل اسمك.");
  expect(host.textContent).not.toContain("password");
  expect(host.querySelector("#signup-username-error")?.textContent).toBe("اختر اسم مستخدم.");
  expect(host.querySelector("#signup-display-name")).toBe(document.activeElement);
  expect(fixture.registration.checkUsername).not.toHaveBeenCalled();
});
it("announces translated progress, including the hidden step status and retry actions", async () => {
  const retry = vi.fn();
  const { host } = await mount(
    <I18nProvider locale="de">
      <ProgressPanel
        onChangeDetails={vi.fn()}
        onRetry={retry}
        progress={{
          phase: "failed",
          steps: { pod: "failed", "account-id": "pending", "sign-in": "pending" },
          error: { step: "pod", message: "Eigener Hinweis" },
        }}
      />
    </I18nProvider>,
  );
  expect(host.querySelector("h2")?.textContent).toBe("Dein Konto wird eingerichtet");
  expect(host.querySelector("[role=status]")?.textContent).toContain("nicht abgeschlossen");
  expect(host.querySelector('[data-status="pending"]')?.textContent).toContain(
    "Noch nicht begonnen",
  );
  expect(host.querySelector('[role="alert"]')?.textContent).toBe("Eigener Hinweis");
  expect(document.activeElement?.textContent).toBe("Erneut versuchen");
  await click(document.activeElement as Element);
  expect(retry).toHaveBeenCalledOnce();
});
it("gives all three first-run steps and the actual preferred start page in the chosen language", async () => {
  const { host } = await mount(
    <I18nProvider locale="pt">
      <OnboardingPage />
    </I18nProvider>,
  );
  const next = () =>
    click(
      [...host.querySelectorAll("button")].find((el) => el.textContent === "Seguinte") as Element,
    );
  expect(host.querySelector("h1")?.textContent).toBe("Este é o seu pod");
  expect(host.querySelector("strong")?.getAttribute("dir")).toBe("auto");
  await next();
  expect(document.activeElement).toBe(host.querySelector("h1"));
  expect(host.querySelector("h1")?.textContent).toBe("Personalize o seu espaço");
  expect(host.textContent).toContain("Escuro");
  await next();
  expect(host.querySelector("h1")?.textContent).toBe("Adicione os seus dados");
  expect(host.querySelector('[href="/tasks"]')?.textContent).toContain("Tarefas");
  expect(host.textContent).not.toContain("Skip");
});
