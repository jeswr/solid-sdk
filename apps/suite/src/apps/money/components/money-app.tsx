// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
"use client";
import { Button, ErrorState, Toaster } from "@jeswr/suite-ui";
import {
  ArrowDownToLine,
  BarChart3,
  LayoutDashboard,
  ListChecks,
  ListTree,
  PiggyBank,
  Plus,
  ReceiptText,
  Repeat,
  Wallet,
} from "lucide-react";
import type { ReactNode } from "react";
import { encodeRef } from "@/lib/refs";
import { useRoutePathname } from "@/lib/route-params";
import { PodSessionProvider, usePodSessionState } from "@/lib/session/pod-session";
import { AppFrame, AppSessionGuard } from "@/shell/app-frame";
import { isShortcutLayerTarget } from "@/shell/lib/shortcuts";
import { ShellLink as Link } from "@/shell/shell-link";
import { useShortcut } from "@/shell/shortcuts/provider";
import { isOpen } from "../lib/data/accounts";
import { MoneyProvider, useIncompleteFigures, useMoney } from "../state/money-context";
import { AddTransactionProvider, useAddTransaction } from "./add-transaction";
import { Amount } from "./money-forms";
import { MoneyContent, MoneyLoading } from "./money-states";
import { AskedTransaction, useMoneySuggestions } from "./search-suggestions";

const LINKS = [
  { href: "/money", label: "Overview", Icon: LayoutDashboard },
  { href: "/money/transactions", label: "Transactions", Icon: ReceiptText },
  { href: "/money/budget", label: "Budget", Icon: PiggyBank },
  { href: "/money/reports", label: "Reports", Icon: BarChart3 },
  { href: "/money/recurring", label: "Recurring", Icon: Repeat },
  { href: "/money/accounts", label: "Accounts", Icon: Wallet },
];
const SETUP = [
  { href: "/money/categories", label: "Categories", Icon: ListTree },
  { href: "/money/rules", label: "Rules", Icon: ListChecks },
  { href: "/money/import", label: "Import", Icon: ArrowDownToLine },
];

function Links({ links, path }: { links: typeof LINKS; path: string }) {
  return (
    <ul>
      {links.map(({ href, label, Icon }) => (
        <li key={href}>
          <Link href={href} aria-current={path === href ? "page" : undefined}>
            <Icon size={18} aria-hidden="true" />
            {label}
          </Link>
        </li>
      ))}
    </ul>
  );
}

function Sidebar({ path }: { path: string }) {
  const money = useMoney();
  const withheld = useIncompleteFigures().balances;
  const add = useAddTransaction();
  const accounts = money.accounts.filter(isOpen);
  return (
    <nav className="mon-sidebar" aria-label="Money">
      <Button onClick={() => add()}>
        <Plus size={16} aria-hidden="true" />
        Add transaction
      </Button>
      <Links links={LINKS} path={path} />
      {accounts.length > 0 && (
        <div>
          <h2>Your accounts</h2>
          <ul>
            {accounts.map((account) => {
              const href = `/money/a/${encodeRef(account.id)}`;
              return (
                <li key={account.id}>
                  <Link href={href} aria-current={path === href ? "page" : undefined}>
                    <span>{account.label}</span>
                    {!withheld && (
                      <Amount amount={account.currentBalance} currency={account.currency} />
                    )}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      )}
      <Links links={SETUP} path={path} />
    </nav>
  );
}

/** Inside the frame, where the suite's keyboard shortcuts are. */
function AddAnywhere() {
  const add = useAddTransaction();
  const { status } = useMoney();
  useShortcut({
    id: "money.add",
    keys: "n",
    label: "Add transaction",
    group: "Money",
    run: () => add(),
    // Over an open sheet it would start that sheet again, or open a second one.
    when: () => status === "ready" && !isShortcutLayerTarget(document.activeElement),
  });
  if (status !== "ready") return null;
  return (
    <button type="button" className="mon-fab" aria-label="Add transaction" onClick={() => add()}>
      <Plus size={24} aria-hidden="true" />
    </button>
  );
}

function Chrome({ children }: { children: ReactNode }) {
  const money = useMoney();
  const path = useRoutePathname();
  const suggest = useMoneySuggestions();
  return (
    <AddTransactionProvider>
      <AppFrame
        app="money"
        flush
        search={{
          placeholder: "Search in Money",
          action: "/money/transactions",
          scopeLabel: "in Money",
          suggest,
        }}
        actions={
          <span className="mon-save" role="status">
            {money.saving ? "Saving…" : ""}
          </span>
        }
        sidebar={<Sidebar path={path} />}
      >
        <div className="mon-page">
          <MoneyContent>{children}</MoneyContent>
        </div>
        <AddAnywhere />
        <AskedTransaction />
      </AppFrame>
    </AddTransactionProvider>
  );
}
function Gate({ children }: { children: ReactNode }) {
  const state = usePodSessionState();
  if (state.status !== "ready")
    return (
      <div className="mon-page">
        <h1>
          {state.status === "error"
            ? "Couldn't open Money"
            : state.status === "loading"
              ? "Opening Money"
              : "Money"}
        </h1>
        {state.status === "loading" ? (
          <MoneyLoading />
        ) : state.status === "signed-out" ? (
          <p role="status">Sign in to open your Money</p>
        ) : (
          <ErrorState error="unreachable" actions={{ retry: () => location.reload() }}>
            <p>We couldn't open your pod session. Retry to reconnect.</p>
          </ErrorState>
        )}
      </div>
    );
  return (
    <MoneyProvider
      key={`${state.session.webId}|${state.session.storageUrl}`}
      session={state.session}
    >
      <Chrome>{children}</Chrome>
    </MoneyProvider>
  );
}
export function MoneyApp({ children }: { children: ReactNode }) {
  return (
    <AppSessionGuard>
      <PodSessionProvider>
        <Gate>{children}</Gate>
        <Toaster />
      </PodSessionProvider>
    </AppSessionGuard>
  );
}
