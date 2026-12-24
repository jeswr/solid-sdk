// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
"use client";
import { ErrorState, LoadingSkeleton, Toaster } from "@jeswr/suite-ui";
import { Suspense } from "react";
import { PodSessionProvider, usePodSessionState } from "@/lib/session/pod-session";
import { AppFrame, AppSessionGuard } from "@/shell/app-frame";
import { WalletProvider } from "../state/wallet-context";
import { WalletHome } from "./wallet-home";

function SessionWallet() {
  const account = usePodSessionState();
  return (
    <AppFrame
      app="wallet"
      sidebar={null}
      search={{ placeholder: "Search your cards", action: "/wallet", scopeLabel: "in Wallet" }}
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
              <WalletHome />
            </Suspense>
          </WalletProvider>
        )}
      </div>
    </AppFrame>
  );
}
export function WalletApp() {
  return (
    <AppSessionGuard sidebar={false}>
      <PodSessionProvider>
        <SessionWallet />
        <Toaster position="bottom-center" />
      </PodSessionProvider>
    </AppSessionGuard>
  );
}
