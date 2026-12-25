// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
  AlertDialogTrigger,
  Button,
  formatBytes,
} from "@jeswr/suite-ui";
import { useCallback, useEffect, useState } from "react";
import { OfflineItems } from "@/apps/drive/components/offline-items";
import { settleCopies } from "@/lib/session/device-databases";
import {
  clearSavedCopies,
  countKeptChanges,
  keptChangesMessage,
  keptCopies,
} from "../lib/settings-offline";
import { useOptionalAccounts } from "../session/accounts-context";
import { usePreferences } from "./preferences";

export function OfflineSettings() {
  // The phone app has no tabs to close; elsewhere another one may still be writing copies.
  const native = process.env.NEXT_PUBLIC_SUITE_TARGET === "native";
  const offline = usePreferences("offline");
  const [size, setSize] = useState("Calculating…");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [clearing, setClearing] = useState(false);
  const [open, setOpen] = useState(false);
  const [kept, setKept] = useState("");
  const shell = useOptionalAccounts();
  const accounts = shell?.accounts;
  const active = shell?.active;
  const webIds = accounts?.map((account) => account.webId) ?? [];
  const estimate = useCallback(async () => {
    try {
      if (!navigator.storage?.estimate) {
        setSize("The size of saved copies isn't available on this device.");
        return;
      }
      const result = await navigator.storage.estimate();
      setSize(
        result.usage === undefined
          ? "The size of saved copies isn't available on this device."
          : `${formatBytes(result.usage)} saved on this device`,
      );
    } catch {
      setSize("Couldn't work out the size of saved copies.");
    }
  }, []);
  useEffect(() => {
    void estimate();
  }, [estimate]);
  return (
    <>
      <label className="settings-toggle">
        <input
          type="checkbox"
          checked={offline.value}
          onChange={(event) => offline.update(event.target.checked)}
        />
        Keep my recent items available offline
      </label>
      {active && shell?.status === "ready" && (
        <OfflineItems
          key={active.id}
          scope={{
            webId: active.webId,
            storageUrl: active.storageUrl,
            active: () => shell.isActiveAccount(active.id, shell.sessionVersion),
          }}
        />
      )}
      <section aria-labelledby="saved-copies">
        <h2 id="saved-copies">Saved copies</h2>
        <p role="status">{size}</p>
        <p>This includes saved copies and the apps' other data on this device.</p>
        <AlertDialog
          open={open}
          onOpenChange={(next) => {
            if (next) {
              const waiting = countKeptChanges(webIds, localStorage);
              setKept(keptChangesMessage(waiting));
              // Every account's documents are cleared, so every account's unsaved ones count.
              void settleCopies(undefined, { remove: false }).then((copies) => {
                const { queued: _, ...documents } = keptCopies(copies);
                setKept(keptChangesMessage({ ...waiting, ...documents }));
              });
            }
            setOpen(next);
          }}
        >
          <AlertDialogTrigger asChild>
            <Button variant="outline" className="justify-self-start">
              Clear saved copies
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogTitle>Clear saved copies?</AlertDialogTitle>
            <AlertDialogDescription>
              Other saved copies on this device will be removed. Your original files stay in your
              storage. Pinned Drive copies also stay on this device.
              {!native && " Close other Solid Suite tabs before continuing."}
              {kept && ` ${kept}`}
            </AlertDialogDescription>
            <AlertDialogFooter>
              <AlertDialogCancel disabled={clearing}>Cancel</AlertDialogCancel>
              <AlertDialogAction
                disabled={clearing}
                onClick={async (event) => {
                  event.preventDefault();
                  setClearing(true);
                  setError("");
                  setMessage("");
                  try {
                    await clearSavedCopies({
                      storage: localStorage,
                      webIds,
                      ...("caches" in window ? { cacheStorage: caches } : {}),
                      ...("indexedDB" in window ? { databaseFactory: indexedDB } : {}),
                    });
                    setMessage("Saved copies cleared");
                    setOpen(false);
                    await estimate();
                  } catch {
                    setError(
                      native
                        ? "Couldn't clear all saved copies. Close the app and try again."
                        : "Couldn't clear all saved copies. Close other Solid Suite tabs and try again.",
                    );
                  } finally {
                    setClearing(false);
                  }
                }}
              >
                {clearing ? "Clearing…" : "Clear saved copies"}
              </AlertDialogAction>
            </AlertDialogFooter>
            {error && <p role="alert">{error}</p>}
          </AlertDialogContent>
        </AlertDialog>
        <p role="status">{message}</p>
      </section>
    </>
  );
}
