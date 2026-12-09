// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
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
import { useState } from "react";
import { useAccounts } from "./accounts-provider";

/** Scoped to the active account whose session ended; other signed-in accounts stay usable. */
export function ReauthDialog() {
  const { active, accounts, reauth, signOut, switchTo, isSignedInAccount } = useAccounts();
  const others = accounts.filter(
    (account) => account.id !== active?.id && isSignedInAccount?.(account.id),
  );
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const act = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Please try again.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <AlertDialog open>
      <AlertDialogContent onEscapeKeyDown={(event) => event.preventDefault()}>
        <AlertDialogHeader>
          <AlertDialogTitle>Your session ended — sign in again to continue</AlertDialogTitle>
          <AlertDialogDescription>
            {active ? `${active.name}: ` : ""}Your work will stay here while you sign in.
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
          <Button disabled={busy} onClick={() => void act(reauth)}>
            Sign in again
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
