// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
} from "@jeswr/suite-ui";
import { useEffect, useRef, useState } from "react";
import { useConnectionState } from "@/shell/sync/connection-state";
import { probeReachable, probeTarget } from "../lib/connectivity";
import { useAccounts } from "./accounts-provider";
import { SignInError } from "./types";

const RETRY_MS = 15_000;

/**
 * A network is not enough to check a session: its storage may not answer (a captive portal, a
 * server that is down). Undefined until known; asks again while there is no answer.
 */
function useStorageAnswers(account: { kind: string; storageUrl: string } | null) {
  const target = account ? probeTarget(account, location.origin) : undefined;
  const [answers, setAnswers] = useState<{ target: string; value: boolean }>();
  useEffect(() => {
    if (!target) return;
    let timer: number | undefined;
    let live = true;
    const ask = async () => {
      const value = await probeReachable(fetch.bind(window), target, {
        setTimeout: (callback, ms) => window.setTimeout(callback, ms),
        clearTimeout: (handle) => window.clearTimeout(handle as number),
      });
      if (!live) return;
      setAnswers({ target, value });
      if (!value) timer = window.setTimeout(ask, RETRY_MS);
    };
    void ask();
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [target]);
  return answers?.target === target ? answers?.value : undefined;
}

/**
 * Scoped to the active account whose session ended; other signed-in accounts stay usable.
 * Opened without a network, the suite could not check the session, which has not ended: say that,
 * and try again once connected. In the phone app the account may only be waiting for Face ID, a
 * fingerprint or the passcode: ask for that, not for a new sign-in. `opened` is whether the account was usable on this page; if not,
 * nothing on it can be lost by loading it afresh.
 */
export function ReauthDialog({ opened = true }: { opened?: boolean }) {
  const { active, accounts, reauth, signOut, switchTo, isSignedInAccount, isLockedAccount } =
    useAccounts();
  // "reconnecting" has a network but no answer from the storage yet.
  const network = useConnectionState() === "online";
  const storage = useStorageAnswers(network && !opened ? active : null);
  const offline = !network || storage === false;
  const locked = !!active && !!isLockedAccount?.(active.id);
  const waited = useRef(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    // Whoever presses a button has taken over from the page trying again by itself: loading it
    // afresh now would end the sign-in that the button started.
    if (busy) return;
    if (offline) waited.current = true;
    // Opening a locked account asks for a fingerprint, so that waits for the person.
    else if (waited.current && !opened && !locked) location.reload();
  }, [busy, offline, opened, locked]);
  const others = accounts.filter(
    (account) => account.id !== active?.id && isSignedInAccount?.(account.id),
  );
  const [error, setError] = useState("");
  const act = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setError("");
    waited.current = false;
    try {
      await action();
    } catch (cause) {
      setError(
        active &&
          isLockedAccount?.(active.id) &&
          cause instanceof SignInError &&
          cause.code === "cancelled"
          ? "It wasn't unlocked. Try again when you're ready."
          : cause instanceof Error
            ? cause.message
            : "Please try again.",
      );
    } finally {
      setBusy(false);
    }
  };
  return (
    <AlertDialog open>
      <AlertDialogContent onEscapeKeyDown={(event) => event.preventDefault()}>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {locked
              ? "Your account is locked"
              : !network
                ? "You're offline"
                : offline
                  ? "Can't reach your storage"
                  : "Your session ended — sign in again to continue"}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {active ? `${active.name}: ` : ""}
            {locked
              ? "Unlock it the way you unlock this phone. You are still signed in."
              : offline
                ? "Your account opens again when it can be reached."
                : "Your work will stay here while you sign in."}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {error && <p role="alert">{error}</p>}
        <AlertDialogFooter>
          {others.map((account) => (
            <Button
              key={account.id}
              variant="outline"
              disabled={busy}
              onClick={() => switchTo(account.id)}
            >
              Use {account.name}
            </Button>
          ))}
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => void act(() => signOut(active?.id))}
          >
            Sign out
          </Button>
          {offline && !opened ? (
            <Button onClick={() => location.reload()}>{locked ? "Unlock" : "Try again"}</Button>
          ) : (
            <Button disabled={busy} onClick={() => void act(reauth)}>
              {locked ? "Unlock" : offline ? "Try again" : "Sign in again"}
            </Button>
          )}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
