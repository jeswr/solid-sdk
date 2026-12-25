// AUTHORED-BY Claude Opus 5.6
import { useEffect } from "react";
import { expect, it, vi } from "vitest";
import type { PodSession } from "../src/lib/session/pod-session";
import type { SearchSource } from "../src/shell/lib/search-results";
import type { SuiteAccount } from "../src/shell/session/types";
import { h, mount } from "./drive-ui-dom";
import { eventually, healthUi } from "./health-ui-harness";

const signedIn = vi.hoisted(() => ({ session: {} as unknown, accounts: {} as unknown }));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/health",
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
}));
vi.mock("../src/shell/session/accounts-provider", () => ({
  useAccounts: () => signedIn.accounts,
}));
vi.mock("../src/shell/app-frame", () => ({
  AppFrame: ({ children }: { children: unknown }) => children,
  AppSessionGuard: ({ children }: { children: unknown }) => children,
}));
vi.mock("../src/lib/session/pod-session", async (original) => ({
  ...(await original<typeof import("../src/lib/session/pod-session")>()),
  PodSessionProvider: ({ children }: { children: unknown }) => children,
  usePodSessionState: () => ({ status: "ready", session: signedIn.session }),
}));
const { HealthApp } = await import("../src/apps/health/components/health-app");
const { ShellSearchProvider, useShellSearchSource } = await import(
  "../src/shell/search/search-context"
);

// Only pressing Enter found them: a measure has no document that search could suggest.
it("suggests the page of a measure by its name and by what people call it", async () => {
  const ui = await healthUi("https://measure-suggestions.test/");
  const session: PodSession = ui.session;
  const active: SuiteAccount = {
    id: "alice",
    webId: session.webId,
    storageUrl: session.storageUrl,
    name: "Alice",
    kind: "demo",
  };
  signedIn.session = session;
  signedIn.accounts = { active, accounts: [active], status: "ready", fetch: session.fetch };
  let source: SearchSource | undefined;
  function Probe() {
    const current = useShellSearchSource();
    useEffect(() => {
      source = current;
    }, [current]);
    return null;
  }
  const page = await mount(
    h(ShellSearchProvider, null, h(HealthApp, { children: h("p") }), h(Probe)),
  );
  const { signal } = new AbortController();
  for (const [query, id] of [
    ["weight", "weight"],
    ["weig", "weight"],
    ["glucose", "glucose"],
    ["blood sugar", "glucose"],
    ["blood pressure", "blood-pressure"],
    ["pulse", "heartRate"],
  ])
    await eventually(async () => {
      const found = await source?.search(query as string, { scope: "health", signal });
      expect(found?.results.map(({ href }) => href)).toContain(`/health/m/${id}`);
    });
  await page.unmount();
});
