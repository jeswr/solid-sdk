// AUTHORED-BY Codex GPT-6
"use client";
import { usePathname } from "next/navigation";
import { type ComponentType, Suspense, useEffect, useState } from "react";
import {
  CAPTURE_QUEUE_PREFIX,
  CHANGE_QUEUE_PREFIX,
  countQueuedNotesFor,
} from "@/apps/notes/lib/offline/keys";
import { useAccounts } from "../session/accounts-provider";

function notesWaiting(webId: string) {
  const { notes, changes } = countQueuedNotesFor(webId);
  if (notes || changes) return true;
  try {
    const prefix = `suite.notes.pending-drafts.${webId}`;
    return Object.keys(localStorage).some((key) => key === prefix || key.startsWith(`${prefix}:`));
  } catch {
    return false;
  }
}

/** After leaving Notes, run its existing writers only while this account has work. */
export function NotesChanges() {
  const { active, status } = useAccounts();
  const path = usePathname();
  const visiting = path === "/notes" || path.startsWith("/notes/");
  const account = status === "ready" && !visiting ? active : undefined;
  const [work, setWork] = useState<{
    account: typeof account;
    Queue: ComponentType<{ done(): void }>;
  }>();
  useEffect(() => {
    if (!account) {
      setWork(undefined);
      return;
    }
    let live = true;
    const check = () => {
      if (!notesWaiting(account.webId)) {
        setWork(undefined);
        return;
      }
      // This chunk might not yet be available on a web page opened without a connection.
      void import("@/apps/notes/state/background")
        .then(({ BackgroundNotes }) => {
          if (live) setWork({ account, Queue: BackgroundNotes });
        })
        .catch(() => {});
    };
    const storage = ({ key, newValue }: StorageEvent) => {
      if (
        !key ||
        key.startsWith(CAPTURE_QUEUE_PREFIX) ||
        key.startsWith(CHANGE_QUEUE_PREFIX) ||
        (newValue === null && key.startsWith("suite.notes.heartbeat:"))
      )
        check();
    };
    check();
    window.addEventListener("storage", storage);
    window.addEventListener("online", check);
    return () => {
      live = false;
      window.removeEventListener("storage", storage);
      window.removeEventListener("online", check);
    };
  }, [account]);
  if (!account || work?.account !== account) return null;
  return (
    <Suspense fallback={null}>
      <work.Queue done={() => setWork(undefined)} />
    </Suspense>
  );
}
