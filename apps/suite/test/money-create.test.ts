// AUTHORED-BY Claude Opus 5.6
import type { ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { act, h, mount } from "./drive-ui-dom";

const state = vi.hoisted(() => ({ session: undefined as unknown, search: "", render: () => {} }));
const replace = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", async () => {
  const { useReducer } = await import("react");
  return {
    useRouter: () => ({ push: vi.fn(), replace }),
    usePathname: () => "/money/transactions",
    useSearchParams: () => {
      const [, render] = useReducer((count: number) => count + 1, 0);
      state.render = render;
      return new URLSearchParams(state.search);
    },
  };
});
vi.mock("@/shell/app-frame", () => ({
  AppFrame: ({ children }: { children: ReactNode }) => children,
  AppSessionGuard: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/lib/session/pod-session", () => ({
  PodSessionProvider: ({ children }: { children: ReactNode }) => children,
  usePodSessionState: () => ({ status: "ready", session: state.session }),
}));

import { TransactionsScreen } from "../src/apps/money/components/ledger";
import { MoneyApp } from "../src/apps/money/components/money-app";
import { createAccount } from "../src/apps/money/lib/data/accounts";
import { provision } from "../src/apps/money/lib/data/container";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import type { PodSession } from "../src/lib/session/pod-session";
import { ShortcutsProvider } from "../src/shell/shortcuts/provider";

beforeEach(() => {
  for (const key of [
    "HTMLFormElement",
    "HTMLSelectElement",
    "DocumentFragment",
    "ShadowRoot",
    "SVGElement",
    "Document",
    "HTMLButtonElement",
  ] as const)
    vi.stubGlobal(key, window[key]);
  vi.stubGlobal("matchMedia", window.matchMedia.bind(window));
});

it("opens the add sheet from New transaction, and keeps it open once the address is clean", async () => {
  const pod = createDemoPod({ root: "https://money-create.example/", latency: 0 });
  const session: PodSession = {
    mode: "solid",
    fetch: pod.fetch,
    publicFetch: pod.fetch,
    storageUrl: pod.root,
    webId: `${pod.root}me`,
    displayName: "Example",
    subscribe: () => () => {},
  };
  state.session = session;
  state.search = "create=transaction";
  await provision(session);
  await createAccount(session, "daily", {
    name: "Daily",
    type: "current",
    currency: "GBP",
    openingBalance: "0",
    date: "2026-01-01",
  });
  await mount(h(ShortcutsProvider, { children: h(MoneyApp, { children: h(TransactionsScreen) }) }));
  const sheets = () => document.querySelectorAll('[role="dialog"]');
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(sheets()).toHaveLength(1);
  });
  expect(sheets()[0]?.textContent).toContain("Add transaction");
  expect(replace.mock.calls).toEqual([["/money/transactions"]]);
  state.search = "";
  await act(async () => state.render());
  expect(sheets()).toHaveLength(1);
  expect(replace).toHaveBeenCalledTimes(1);
});
