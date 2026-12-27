// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
"use client";
import { WalletUnsupportedError } from "@jeswr/solid-wallet";
import { ErrorState, LoadingSkeleton, toast } from "@jeswr/suite-ui";
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { changeTouches, groupReloads } from "@/lib/pod-reloads";
import { warnRegistrationFailed } from "@/lib/registration-notice";
import { ExtensionSessionError } from "@/lib/session/extension-pod-session";
import { registerOpenCopy } from "@/lib/session/open-copies";
import type { PodSession } from "@/lib/session/pod-session";
import { useOptionalAccounts } from "@/shell/session/accounts-context";
import { useOptionalPreferences } from "@/shell/settings/preferences";
import { useConnectionState } from "@/shell/sync/connection-state";
import { reopenDelay } from "@/shell/sync/opening";
import { AccessDenied, writeAccessProblem } from "../components/access-denied";
import { WalletUnsupported } from "../components/wallet-unsupported";
import { ensureWalletSample } from "../demo/sample";
import { openWallet } from "../lib/data/client";
import { walletFile } from "../lib/files";
import { type LoadFailure, WalletCopy, walletCopyStorage } from "./offline-cache";
import { createWalletState, loadBegins, savedWalletState, type WalletState } from "./wallet-state";

/** On a weak signal requests hang. With no answer by now, what is saved here is shown meanwhile. */
export const SILENCE_MS = 6_000;

/**
 * Whether the pod is known to be out of reach: the device is offline, or the shell could not
 * check this sign-in and so sends nothing for it (`unverified`), as behind a sign-in page for
 * the building's Wi-Fi.
 */
function useOutOfReach() {
  const connection = useConnectionState();
  const unverified = useOptionalAccounts()?.unverified;
  const outOfReach = connection !== "online" || !!unverified;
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
      new WalletCopy(session, walletCopyStorage(), {
        enabled: null,
        offline: () => outOfReach.current || navigator.onLine === false,
      }),
    [session, outOfReach],
  );
  useLayoutEffect(() => {
    if (keep !== null) copy.setEnabled(keep);
  }, [copy, keep]);
  useLayoutEffect(
    () => registerOpenCopy(session.webId, async () => copy.close()),
    [copy, session.webId],
  );
  return { copy, files: keep ? copy.files : undefined };
}

/** The wallet on the screen. `saved` when it is only the copy kept on this device. */
interface Opened {
  state?: WalletState;
  saved?: boolean;
  error?: unknown;
  failure?: LoadFailure;
  denied?: boolean;
}
const WalletContext = createContext<{
  session: PodSession;
  state: WalletState;
  files: WalletCopy["files"] | undefined;
  /** A list can stay on screen after Settings clears the device copy. */
  savedListAt: () => Date | undefined;
} | null>(null);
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
  const { outOfReach, latest, recheck } = useOutOfReach();
  const { copy, files } = useWalletCopy(session, latest);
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
    if (!state || saved || state.getSnapshot().phase === "error") setAttempt((value) => value + 1);
    else if (!outOfReach) void state.refresh();
  }, [outOfReach]);
  /** Attempts in a row that found the pod out of reach, for the pause before the next. */
  const failures = useRef(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt restarts private storage initialisation
  useEffect(() => {
    let live = true;
    let controller: WalletState | undefined;
    let unsubscribe: (() => void) | undefined;
    let next: ReturnType<typeof setTimeout> | undefined;
    // A known loss of connection ends with an event; anything else has to be asked about again.
    const tryLater = (again: () => void) => {
      if (next !== undefined || latest.current) return;
      next = setTimeout(
        () => {
          next = undefined;
          again();
        },
        reopenDelay(++failures.current),
      );
    };
    // The saved copy stays on the screen while the wallet itself opens behind it.
    let shown = opened.current.saved ? opened.current.state?.getSnapshot() : undefined;
    if (!shown) setResult({});
    const began = loadBegins();
    const watch = copy.watch();
    const openSaved = (unreached = false) => {
      const cards = copy.standIn(unreached);
      if (!cards) return false;
      const state = savedWalletState(cards, () => reopen.current());
      shown = state.getSnapshot();
      setResult({ saved: true, state });
      return true;
    };
    const silence = setTimeout(() => {
      if (!shown && watch.silent()) openSaved(true);
    }, SILENCE_MS);
    void (async () => {
      if (openSaved()) return;
      await ensureWalletSample(session);
      if (!live) return;
      const { repository, removeFile } = await openWallet({
        ...session,
        fetch: copy.wrap(session.fetch),
      });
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
            failure?.action === "delete" && (failure.sessionEnded || staleSession(error))
              ? `Delete not completed. Open Wallet with the account where you started the delete to check whether you need to try again.${failure.item.file ? " If the card has gone, its photo or PDF may still be in your pod: open Drive and look in wallet, files." : ""}`
              : (writeAccessProblem(error) ??
                  (failure?.action === "arrange"
                    ? "Some cards couldn't be moved. Check your connection, then arrange them again."
                    : "Couldn't save to your pod. Your change was rolled back. Check your connection and permissions, then try again.")),
          ),
        {
          copy,
          began,
          ...(shown && { shown }),
          removeFile,
          onFileKept: (url, sessionEnded) =>
            toast.error(
              !walletFile(new URL("wallet/files/", session.storageUrl).href, url)
                ? "The photo or PDF you removed is kept outside Wallet's folder, so Wallet didn't delete it."
                : sessionEnded
                  ? "A photo or PDF you removed from Wallet couldn't be deleted. Open Drive with the account you removed it from, and look in wallet, files."
                  : "The photo or PDF you removed couldn't be deleted. It is still in your pod: open Drive and look in wallet, files.",
            ),
        },
      );
      clearTimeout(silence);
      const state = controller;
      state.subscribe(() => {
        const { phase, stale } = state.getSnapshot();
        if (stale) tryLater(() => void state.refresh());
        else if (phase === "ready") failures.current = 0;
      });
      setResult({ state });
      await controller.refresh();
      if (!live) return;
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
      clearTimeout(silence);
      const failure = watch.failure(error);
      if (!live) return;
      // Cards already on the screen stay there. The copy is opened only where nothing answered.
      const kept = failure !== "answered" && shown;
      if (!kept && !(failure === "unreached" && openSaved(true)))
        return setResult({ error, failure, denied: watch.denied() });
      tryLater(() => setAttempt((value) => value + 1));
    });
    return () => {
      live = false;
      clearTimeout(silence);
      clearTimeout(next);
      unsubscribe?.();
      controller?.dispose();
    };
  }, [session, copy, attempt]);
  if (!result.state)
    return result.denied ? (
      <AccessDenied retry={restart} />
    ) : (
      <WalletBoot
        error={result.error}
        failure={result.failure}
        offline={outOfReach}
        retry={restart}
      />
    );
  return (
    <WalletContext
      value={{
        session,
        state: result.state,
        files,
        savedListAt: () => copy.standIn(true)?.savedAt,
      }}
    >
      {children}
    </WalletContext>
  );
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
  failure,
  offline,
  retry,
}: {
  error?: unknown;
  failure?: LoadFailure | undefined;
  offline: boolean;
  retry: () => void;
}) {
  if (error instanceof WalletUnsupportedError) return <WalletUnsupported />;
  if (error && offline)
    return (
      <ErrorState error="offline" actions={{ retry }}>
        <p>
          Your cards aren't saved on this device yet. Open Wallet once with a connection and they
          will open without one after that, as long as Settings, Offline is on and this device has
          room for them.
        </p>
      </ErrorState>
    );
  if (error && failure !== "answered")
    return (
      <ErrorState error="unreachable" actions={{ retry }}>
        <p>Couldn't reach your pod. Check your connection, then try again.</p>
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
