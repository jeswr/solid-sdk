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
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { changeTouches, groupReloads } from "@/lib/pod-reloads";
import { warnRegistrationFailed } from "@/lib/registration-notice";
import { ExtensionSessionError } from "@/lib/session/extension-pod-session";
import type { PodSession } from "@/lib/session/pod-session";
import { useOptionalAccounts } from "@/shell/session/accounts-context";
import { useOptionalPreferences } from "@/shell/settings/preferences";
import { useConnectionState } from "@/shell/sync/connection-state";
import { WalletUnsupported } from "../components/wallet-unsupported";
import { ensureWalletSample } from "../demo/sample";
import { openWallet } from "../lib/data/client";
import { WalletCopy, walletCopyStorage } from "./offline-cache";
import { createWalletState, savedWalletState, type WalletState } from "./wallet-state";

/**
 * Whether the pod is known to be out of reach: the device is offline, or the shell could not
 * check this sign-in and so sends nothing for it (`unverified`), as behind a sign-in page for
 * the building's Wi-Fi. The demo pod is on this device.
 */
function useOutOfReach(session: PodSession) {
  const connection = useConnectionState();
  const unverified = useOptionalAccounts()?.unverified;
  const outOfReach = session.mode !== "demo" && (connection !== "online" || !!unverified);
  // Read when a request fails, which can be before React draws the change.
  const latest = useRef(outOfReach);
  latest.current = outOfReach;
  return { outOfReach, latest, recheck: unverified?.retry };
}

/** This account's saved copy, following Settings > Offline. */
function useWalletCopy(session: PodSession, outOfReach: { current: boolean }) {
  const preferences = useOptionalPreferences();
  const keep = !preferences ? true : preferences.ready ? preferences.preferences.offline : null;
  const copy = useMemo(
    () =>
      new WalletCopy(session, walletCopyStorage(session.mode), {
        enabled: null,
        offline: () =>
          session.mode !== "demo" && (outOfReach.current || navigator.onLine === false),
      }),
    [session, outOfReach],
  );
  useEffect(() => {
    if (keep !== null) copy.setEnabled(keep);
  }, [copy, keep]);
  return copy;
}

/** The wallet on the screen. `saved` when it is only the copy kept on this device. */
interface Opened {
  state?: WalletState;
  saved?: boolean;
  error?: unknown;
}
const WalletContext = createContext<{ session: PodSession; state: WalletState } | null>(null);
export function WalletProvider({
  session,
  children,
}: {
  session: PodSession;
  children: ReactNode;
}) {
  const [result, setResult] = useState<Opened>({});
  const opened = useRef(result);
  opened.current = result;
  const [attempt, setAttempt] = useState(0);
  const { outOfReach, latest, recheck } = useOutOfReach(session);
  const copy = useWalletCopy(session, latest);
  const restart = () => {
    setAttempt((value) => value + 1);
    void recheck?.();
  };
  const reopen = useRef(restart);
  reopen.current = restart;
  const was = useRef(outOfReach);
  // The connection came back, or went: check the cards again, or open what is saved here.
  useEffect(() => {
    if (was.current === outOfReach) return;
    was.current = outOfReach;
    const { state, saved } = opened.current;
    if (!state || saved) setAttempt((value) => value + 1);
    else if (!outOfReach) void state.refresh();
  }, [outOfReach]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt restarts private storage initialisation
  useEffect(() => {
    let live = true;
    let controller: WalletState | undefined;
    let unsubscribe: (() => void) | undefined;
    // The saved copy stays on the screen while the wallet itself opens behind it.
    const shown = opened.current.saved ? opened.current.state?.getSnapshot() : undefined;
    if (!shown) setResult({});
    const watch = copy.watch();
    const openSaved = () => {
      const cards = copy.standIn();
      if (cards) setResult({ saved: true, state: savedWalletState(cards, () => reopen.current()) });
      return !!cards;
    };
    void (async () => {
      if (openSaved()) return;
      await ensureWalletSample(session);
      if (!live) return;
      const { repository } = await openWallet({ ...session, fetch: copy.wrap(session.fetch) });
      if (!live) return;
      await repository.initialise({ opening: true });
      if (!live) return;
      // Registering only helps other apps find the wallet, so it never holds up the documents.
      void repository.retryRegistration().then(({ state }) => {
        if (live && state === "failed") warnRegistrationFailed("Wallet documents");
      });
      controller = createWalletState(
        repository,
        (error, failure) =>
          toast.error(
            failure && (failure.sessionEnded || staleSession(error))
              ? "Delete not completed. Open Wallet with the account where you started the delete to check whether you need to try again."
              : "Couldn't save to your pod. Your change was rolled back. Check your connection and permissions, then try again.",
          ),
        { copy, ...(shown && { shown }) },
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
      const lost = watch(error);
      if (!live || (lost && (shown || openSaved()))) return;
      setResult({ error });
    });
    return () => {
      live = false;
      unsubscribe?.();
      controller?.dispose();
    };
  }, [session, copy, attempt]);
  if (!result.state)
    return <WalletBoot error={result.error} offline={outOfReach} retry={restart} />;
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

function WalletBoot({
  error,
  offline,
  retry,
}: {
  error?: unknown;
  offline: boolean;
  retry: () => void;
}) {
  if (error instanceof WalletUnsupportedError) return <WalletUnsupported />;
  if (error && offline)
    return (
      <ErrorState error="offline" actions={{ retry }}>
        <p>
          Your cards aren't saved on this device yet. Open Wallet once with a connection and they
          will open without one after that, as long as Settings, Offline is on.
        </p>
      </ErrorState>
    );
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
