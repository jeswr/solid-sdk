// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
"use client";
import { WalletUnsupportedError } from "@jeswr/solid-wallet";
import { ErrorState, LoadingSkeleton, toast } from "@jeswr/suite-ui";
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
} from "react";
import { changeTouches, groupReloads } from "@/lib/pod-reloads";
import { warnRegistrationFailed } from "@/lib/registration-notice";
import { ExtensionSessionError } from "@/lib/session/extension-pod-session";
import type { PodSession } from "@/lib/session/pod-session";
import { WalletUnsupported } from "../components/wallet-unsupported";
import { ensureWalletSample } from "../demo/sample";
import { openWallet } from "../lib/data/client";
import { createWalletState, type WalletState } from "./wallet-state";

const WalletContext = createContext<{ session: PodSession; state: WalletState } | null>(null);
export function WalletProvider({
  session,
  children,
}: {
  session: PodSession;
  children: ReactNode;
}) {
  const [result, setResult] = useState<{ state?: WalletState; error?: unknown }>({});
  const [attempt, setAttempt] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt restarts private storage initialisation
  useEffect(() => {
    let live = true;
    let controller: WalletState | undefined;
    let unsubscribe: (() => void) | undefined;
    setResult({});
    void (async () => {
      await ensureWalletSample(session);
      if (!live) return;
      const { repository } = await openWallet(session);
      if (!live) return;
      await repository.initialise({ opening: true });
      if (!live) return;
      // Registering only helps other apps find the wallet, so it never holds up the documents.
      void repository.retryRegistration().then(({ state }) => {
        if (live && state === "failed") warnRegistrationFailed("Wallet documents");
      });
      controller = createWalletState(repository, (error, failure) =>
        toast.error(
          failure && (failure.sessionEnded || staleSession(error))
            ? "Delete not completed. Open Wallet with the account where you started the delete to check whether you need to try again."
            : "Couldn't save to your pod. Your change was rolled back. Check your connection and permissions, then try again.",
        ),
      );
      setResult({ state: controller });
      await controller.refresh();
      if (!live) return;
      const state = controller;
      const folder = new URL("wallet/", session.storageUrl).href;
      const reloads = groupReloads(() => state.refresh());
      const stop = session.subscribe((url) => {
        if (state.getSnapshot().busy.length === 0 && changeTouches(url, [folder]))
          reloads.request();
      });
      unsubscribe = () => {
        stop();
        reloads.stop();
      };
    })().catch((error) => {
      if (live) setResult({ error });
    });
    return () => {
      live = false;
      unsubscribe?.();
      controller?.dispose();
    };
  }, [session, attempt]);
  if (!result.state)
    return <WalletBoot error={result.error} retry={() => setAttempt((value) => value + 1)} />;
  return <WalletContext value={{ session, state: result.state }}>{children}</WalletContext>;
}

/** An extension account switch rejects with "stale", possibly wrapped by storage-client. */
function staleSession(error: unknown): boolean {
  let current = error;
  for (let depth = 0; depth < 8 && current instanceof Error; depth++) {
    if (current instanceof ExtensionSessionError && current.code === "stale") return true;
    current = current.cause;
  }
  return false;
}

function WalletBoot({ error, retry }: { error?: unknown; retry: () => void }) {
  if (error instanceof WalletUnsupportedError) return <WalletUnsupported />;
  return error ? (
    <ErrorState error="unreachable" actions={{ retry }}>
      <p>
        Wallet needs private storage. Its permissions may be shared or unavailable. Check Wallet and
        Settings in Permissions, then try again.
      </p>
    </ErrorState>
  ) : (
    <LoadingSkeleton preset="grid" label="Opening your private wallet" />
  );
}
export function useWallet() {
  const context = useContext(WalletContext);
  if (!context) throw new Error("Wallet provider is required");
  return {
    ...context,
    snapshot: useSyncExternalStore(
      context.state.subscribe,
      context.state.getSnapshot,
      context.state.getSnapshot,
    ),
  };
}
