// AUTHORED-BY Claude Opus 5.6
import type { ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { act, click, h, mount } from "./drive-ui-dom";
import { must } from "./money/helpers";

const state = vi.hoisted(() => ({ session: undefined as unknown }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/money/accounts",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/shell/app-frame", () => ({
  AppFrame: ({ children }: { children: ReactNode }) => children,
  AppSessionGuard: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/lib/session/pod-session", () => ({
  PodSessionProvider: ({ children }: { children: ReactNode }) => children,
  usePodSessionState: () => ({ status: "ready", session: state.session }),
}));

import { useAddTransaction } from "../src/apps/money/components/add-transaction";
import { MoneyApp } from "../src/apps/money/components/money-app";
import { createAccount } from "../src/apps/money/lib/data/accounts";
import { provision } from "../src/apps/money/lib/data/container";
import { useMoney } from "../src/apps/money/state/money-context";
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

/** Opens the sheet for the second account, as that account's own page does. */
function OpenForCard() {
  const add = useAddTransaction();
  const card = useMoney().accounts.find((account) => account.label === "Card");
  return h("button", { type: "button", onClick: () => add({ account: card }) }, "Open for card");
}
const press = (target: Element) =>
  act(async () => {
    target.dispatchEvent(new KeyboardEvent("keydown", { key: "n", bubbles: true }));
  });

it("opens the add sheet with n, and leaves an open sheet as it is", async () => {
  const pod = createDemoPod({ root: "https://money-shortcut.example/", latency: 0 });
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
  await provision(session);
  for (const [name, type] of [
    ["Daily", "current"],
    ["Card", "credit card"],
  ] as const)
    await createAccount(session, name.toLowerCase(), {
      name,
      type,
      currency: "GBP",
      openingBalance: "0",
      date: "2026-01-01",
    });
  const app = await mount(
    h(ShortcutsProvider, { children: h(MoneyApp, { children: h(OpenForCard) }) }),
  );
  const open = () =>
    must(
      Array.from(app.host.querySelectorAll("button")).find(
        (node) => node.textContent === "Open for card",
      ),
    );
  const sheets = () => document.querySelectorAll('[role="dialog"]');
  const account = () =>
    document.querySelector('[role="combobox"][aria-label="Account"]')?.textContent;
  await vi.waitFor(async () => {
    await act(async () => {});
    open();
  });
  await click(open());
  expect(account()).toBe("Card");
  const amount = must(document.querySelector<HTMLInputElement>('input[inputmode="decimal"]'));
  await act(async () => {
    const set = must(Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")).set;
    set?.call(amount, "12.34");
    amount.dispatchEvent(new Event("input", { bubbles: true }));
  });
  // Focus on a button, where typing n enters no text.
  const save = must(sheets()[0]?.querySelector<HTMLElement>('button[type="submit"]'));
  await act(async () => save.focus());
  await press(save);
  expect(sheets()).toHaveLength(1);
  expect([account(), amount.value]).toEqual(["Card", "12.34"]);
  await act(async () => {
    save.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  });
  // An amount has been typed, so Escape asks before it is lost.
  expect(sheets()).toHaveLength(1);
  const question = must(document.querySelector('[role="alertdialog"]'));
  expect(question.textContent).toContain("Discard this transaction?");
  await click(
    must([...question.querySelectorAll("button")].find((node) => node.textContent === "Discard")),
  );
  expect(sheets()).toHaveLength(0);
  await act(async () => open().blur());
  await press(document.body);
  expect(sheets()).toHaveLength(1);
});
