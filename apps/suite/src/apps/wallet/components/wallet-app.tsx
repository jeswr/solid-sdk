// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
"use client";
import { ErrorState, LoadingSkeleton, Toaster } from "@jeswr/suite-ui";
import { Suspense, useState } from "react";
import { PodSessionProvider, usePodSessionState } from "@/lib/session/pod-session";
import { AppFrame, AppSessionGuard } from "@/shell/app-frame";
import { WalletProvider } from "../state/wallet-context";
import { WalletHome } from "./wallet-home";
import { type SidebarCards, WalletSidebar } from "./wallet-sidebar";

function SessionWallet() {
  const account = usePodSessionState();
  const [cards, setCards] = useState<SidebarCards>();
  return (
    <AppFrame
      app="wallet"
      sidebar={
        <Suspense>
          <WalletSidebar cards={cards} />
        </Suspense>
      }
      search={{
        placeholder: "Search your cards",
        action: "/wallet",
        scopeLabel: "in Wallet",
        suggest: true,
      }}
    >
      <div className="wallet-page">
        {account.status === "loading" ? (
          <LoadingSkeleton preset="grid" label="Opening Wallet" />
        ) : account.status === "signed-out" ? (
          <p role="status">Sign in to open your wallet.</p>
        ) : account.status === "error" ? (
          <ErrorState error="unreachable" actions={{ retry: () => location.reload() }} />
        ) : (
          <WalletProvider
            key={`${account.session.mode}:${account.session.webId}:${account.session.storageUrl}`}
            session={account.session}
          >
            {/* The open card is read from the address. */}
            <Suspense fallback={<LoadingSkeleton preset="grid" label="Opening Wallet" />}>
              <WalletHome tellSidebar={setCards} />
            </Suspense>
          </WalletProvider>
        )}
      </div>
    </AppFrame>
  );
}
export function WalletApp() {
  return (
    <AppSessionGuard>
      <PodSessionProvider>
        <SessionWallet />
        <Toaster position="bottom-center" />
      </PodSessionProvider>
    </AppSessionGuard>
  );
}
