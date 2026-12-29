// AUTHORED-BY Claude Opus 5.6
"use client";
import type { WalletRecord } from "@jeswr/solid-wallet";
import { Button, Input, Label, toast } from "@jeswr/suite-ui";
import { BellPlus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { TaskStore } from "@/apps/tasks/lib/model/store";
import { ensurePrivateIndexAccess, ensurePrivateTasksAccess } from "@/apps/tasks/state/access";
import type { PodSession } from "@/lib/session/pod-session";
import { cardType } from "../lib/card-types";
import { localDay, longDate, renewalDay } from "../lib/dates";
import { addReminder, reminderTitle } from "../lib/reminder";
import { useWallet } from "../state/wallet-context";

const tasksStore = (session: PodSession) =>
  new TaskStore({
    storage: session.storageUrl,
    webId: session.webId,
    fetch: session.fetch,
    ensurePrivateTasksAccess: (url, owner) => ensurePrivateTasksAccess(session, url, owner),
    ensurePrivateIndexAccess: (url, owner) => ensurePrivateIndexAccess(session, url, owner),
  });

/** One task in the Tasks Inbox, due when it is time to renew. */
export function RenewalReminder({ item }: { item: WalletRecord & { expires: Date } }) {
  const { session, snapshot } = useWallet();
  const plainName = (card: WalletRecord) => card.name.trim().toLowerCase();
  const nameShared = snapshot.items.some(
    (other) => other.url !== item.url && plainName(other) === plainName(item),
  );
  const router = useRouter();
  const field = useId();
  const [open, setOpen] = useState(false);
  const [day, setDay] = useState(() => renewalDay(cardType(item), item.expires, new Date()));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const root = useRef<HTMLFormElement & HTMLButtonElement>(null);
  const was = useRef(open);
  // What was pressed makes way for the form, and the form for it: the keyboard goes along.
  useEffect(() => {
    if (was.current === open) return;
    was.current = open;
    (open ? root.current?.querySelector("input") : root.current)?.focus();
  }, [open]);
  if (!open)
    return (
      <Button ref={root} variant="outline" onClick={() => setOpen(true)}>
        <BellPlus aria-hidden="true" /> Remind me to renew
      </Button>
    );
  return (
    <form
      ref={root}
      className="wallet-reminder"
      onSubmit={(event) => {
        event.preventDefault();
        if (!day) return setError("Choose a day for the reminder.");
        setBusy(true);
        setError("");
        addReminder(tasksStore(session), reminderTitle(item), day, session.webId, nameShared).then(
          (outcome) => {
            setBusy(false);
            setOpen(false);
            toast.success(
              outcome === "added"
                ? `“${reminderTitle(item)}” is in your Tasks`
                : outcome === "moved"
                  ? `“${reminderTitle(item)}” was already in your Tasks. It is now for ${longDate(new Date(day))}`
                  : `“${reminderTitle(item)}” is already in your Tasks for that day`,
              { action: { label: "Open Tasks", onClick: () => router.push("/tasks/inbox") } },
            );
          },
          () => {
            setBusy(false);
            setError("Tasks couldn't take the reminder, so nothing was added.");
          },
        );
      }}
    >
      <Label htmlFor={field}>Add “{reminderTitle(item)}” to Tasks for</Label>
      <div className="wallet-row">
        <Input
          id={field}
          type="date"
          value={day}
          min={localDay(new Date())}
          onChange={(event) => setDay(event.target.value)}
        />
        <Button type="submit" disabled={busy}>
          {busy ? "Adding…" : "Add"}
        </Button>
        <Button variant="ghost" onClick={() => setOpen(false)} disabled={busy}>
          Cancel
        </Button>
      </div>
      {error && <p role="alert">{error}</p>}
    </form>
  );
}
