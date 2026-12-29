// AUTHORED-BY Claude Opus 5.5
"use client";
import { Button, TooltipProvider } from "@jeswr/suite-ui";
import { useMemo, useState } from "react";
import { AccountMenu } from "@/shell/account/account-menu";
import { AccountsContext } from "@/shell/session/accounts-context";
import type { AccountsContextValue } from "@/shell/session/accounts-provider";
import type { SuiteAccount } from "@/shell/session/types";

/** Two signed-in accounts on different storages; the first is active. */
export const fixtureAccounts: readonly SuiteAccount[] = [
  {
    id: "fixture-avery",
    kind: "solid",
    name: "Avery Reed",
    webId: "https://avery.example/profile/card#me",
    storageUrl: "https://avery.example/",
    issuer: "https://login.example/",
  },
  {
    id: "fixture-robin",
    kind: "solid",
    name: "Robin Fern",
    webId: "https://robin.example/profile/card#me",
    storageUrl: "https://storage.example/robin/",
    issuer: "https://login.example/",
  },
];

export interface FixtureAccountsState {
  activeId: string | null;
  accounts: readonly SuiteAccount[];
}

const refuse = () => Promise.reject(new Error("Signing in is not available in this fixture"));

/**
 * An in-memory accounts context: switching and signing out change only this page's state, so
 * the menu's real controls can be exercised without a pod or an identity provider.
 */
export function fixtureAccountsValue(
  state: FixtureAccountsState,
  update: (next: (current: FixtureAccountsState) => FixtureAccountsState) => void,
): AccountsContextValue {
  const active = state.accounts.find((account) => account.id === state.activeId) ?? null;
  const remove = (id: string) =>
    update((current) => {
      const accounts = current.accounts.filter((account) => account.id !== id);
      const activeId = current.activeId === id ? (accounts[0]?.id ?? null) : current.activeId;
      return { activeId, accounts };
    });
  return {
    status: active ? "ready" : "signed-out",
    active,
    accounts: [...state.accounts],
    getActiveAccount: () => active ?? undefined,
    isActiveAccount: (account) =>
      typeof account === "string"
        ? account === active?.id
        : account.webId === active?.webId && account.storageUrl === active?.storageUrl,
    isSignedInAccount: (id) => state.accounts.some((account) => account.id === id),
    signIn: refuse,
    signInDemo: refuse,
    signInWith: refuse,
    add: refuse,
    reauth: refuse,
    backendKinds: ["solid"],
    switchTo: (id) =>
      update((current) =>
        current.accounts.some((account) => account.id === id)
          ? { ...current, activeId: id }
          : current,
      ),
    signOut: async (id = state.activeId ?? "") => remove(id),
    signOutAll: async () => update(() => ({ activeId: null, accounts: [] })),
    fetch: () => Promise.reject(new Error("The fixture has no pod")),
  };
}

export function AccountMenuFixture() {
  const initial = (): FixtureAccountsState => ({
    activeId: fixtureAccounts[0]?.id ?? null,
    accounts: fixtureAccounts,
  });
  const [state, setState] = useState(initial);
  const value = useMemo(() => fixtureAccountsValue(state, setState), [state]);
  return (
    <main id="main-content" tabIndex={-1} className="fixture-page">
      <div className="fixture-heading">
        <p className="eyebrow">Solid Suite · Design system</p>
        <h1>account-menu</h1>
        <a href="/dev/components">All component fixtures</a>
      </div>
      <p>
        Two accounts are signed in; {value.active?.name ?? "no account"} is active. Open the menu to
        switch accounts or sign out. Switching and signing out change only this fixture's state,
        never stored accounts, but the menu then navigates as it does in the app (to Home, or to
        Welcome when no account is left).
      </p>
      <TooltipProvider>
        <div className="fixture-row">
          <AccountsContext.Provider value={value}>
            <AccountMenu />
          </AccountsContext.Provider>
          <Button variant="outline" onClick={() => setState(initial())}>
            Reset fixture
          </Button>
        </div>
      </TooltipProvider>
    </main>
  );
}
