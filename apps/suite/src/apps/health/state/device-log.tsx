// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
"use client";

import { RdfFetchError } from "@jeswr/fetch-rdf";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
  Button,
} from "@jeswr/suite-ui";
import { useCallback, useEffect, useRef, useState } from "react";
import { onDiscardUnsaved } from "@/lib/session/device-storage";
import type { PodSession } from "@/lib/session/pod-session";
import { useConnectionState } from "@/shell/sync/connection-state";
import {
  forgetEntry,
  keepEntry,
  LogConflict,
  type PendingDose,
  type PendingEntry,
  pendingDose,
  sendEntry,
  stillWaiting,
  undoEntry,
  waiting,
} from "../lib/browser/pending";
import { HEALTH_PENDING_PREFIX } from "../lib/browser/pending-key";
import type { DoseRecord } from "../lib/data/doses";
import { CATALOGUE, type HealthStore } from "../lib/data/metrics";
import { momentLabel, readingText } from "../lib/format";
import { HealthPrivacyError } from "../lib/model/privacy";

export class DidNotKeep extends Error {}
export function unreachable(error: unknown) {
  // fetch-rdf wraps a rejected GET. An HTTP refusal, a redirect or a parse
  // failure needs attention and must never be treated as a lost connection.
  const cause =
    error instanceof RdfFetchError &&
    error.status === undefined &&
    error.code === undefined &&
    error.contentType === undefined
      ? error.cause
      : error;
  return cause instanceof TypeError && /fetch|network|load failed|offline/i.test(cause.message);
}
interface Request {
  entry: PendingEntry;
  resolve(): void;
  reject(error: DidNotKeep): void;
}
const none = { entries: [] as PendingEntry[], unreadable: false };
export function useDeviceLog(
  session: PodSession,
  store: HealthStore,
  ready: boolean,
  mutate: <T>(write: () => Promise<T>, message?: string, inline?: boolean) => Promise<T>,
) {
  const offline = useConnectionState() !== "online";
  const [request, setRequest] = useState<Request>();
  const asking = useRef<Request | undefined>(undefined);
  const [problem, setProblem] = useState("");
  const [list, setList] = useState(none);
  const [sending, setSending] = useState(false);
  const [sentDoses, setSentDoses] = useState<DoseRecord[]>([]);
  const [failures, setFailures] = useState(new Map<string, Error>());
  const busy = useRef(false);
  const transfer = useRef<{
    entry: PendingEntry;
    undo: boolean;
    done: Promise<boolean>;
  } | null>(null);
  const tried = useRef(new Set<string>());
  const live = useRef(false);
  const refresh = useCallback(() => {
    if (!live.current) return;
    if (session.active?.() === false) {
      setList(none);
      return;
    }
    try {
      setList(waiting(session));
    } catch {
      // Some browsers do not allow storage at all. Never replace work we could read earlier.
      setList((previous) => (previous.entries.length ? { ...previous, unreadable: true } : none));
    }
  }, [session]);
  useEffect(() => {
    if (!ready) return;
    live.current = true;
    refresh();
    const changed = (event: StorageEvent) => {
      if (!event.key || event.key.startsWith(HEALTH_PENDING_PREFIX)) refresh();
    };
    window.addEventListener("storage", changed);
    const unsubscribe = onDiscardUnsaved((webId) => {
      if (webId === session.webId) refresh();
    });
    return () => {
      live.current = false;
      window.removeEventListener("storage", changed);
      unsubscribe();
      asking.current?.reject(new DidNotKeep());
      asking.current = undefined;
    };
  }, [session, refresh, ready]);
  const keep = useCallback(
    (entry: PendingEntry) =>
      new Promise<void>((resolve, reject) => {
        if (!live.current || asking.current) return reject(new DidNotKeep());
        setProblem("");
        asking.current = { entry, resolve, reject };
        setRequest(asking.current);
      }),
    [],
  );
  const answer = (accepted: boolean) => {
    const current = asking.current;
    if (!current) return;
    if (accepted) {
      try {
        keepEntry(session, current.entry);
        refresh();
      } catch {
        setProblem(
          "Couldn't keep this entry here. Check your device storage or cancel and try again online.",
        );
        return;
      }
      current.resolve();
    } else current.reject(new DidNotKeep());
    asking.current = undefined;
    setRequest(undefined);
  };
  const discard = useCallback(
    async (entry: PendingEntry) => {
      try {
        await forgetEntry(session, entry);
      } catch {
        setFailures((previous) =>
          new Map(previous).set(entry.id, new Error("Couldn't remove the copy here.")),
        );
      }
      refresh();
    },
    [refresh, session],
  );
  // Register a tap immediately, before the ordinary mutation queue waits for
  // the send. Its owner can then undo under the same lock, before settlement.
  const prepareUndo = useCallback(
    (entry: PendingDose, local: boolean) => {
      const current = transfer.current;
      if (current && JSON.stringify(current.entry) === JSON.stringify(entry)) {
        current.undo = true;
        return () => current.done;
      }
      if (local) {
        void discard(entry);
        return;
      }
      return () => undoEntry(store, session, entry).finally(refresh);
    },
    [store, session, discard, refresh],
  );
  const send = useCallback(
    async (retry: boolean) => {
      if (!ready || !live.current || busy.current || offline || session.active?.() === false)
        return;
      const batch = list.entries.filter((entry) => retry || !tried.current.has(entry.id));
      if (!batch.length) return;
      busy.current = true;
      setSending(true);
      const errors = new Map<string, Error>();
      const sent: DoseRecord[] = [];
      try {
        await mutate(
          async () => {
            for (const entry of batch) {
              if (!live.current || session.active?.() === false) break;
              tried.current.add(entry.id);
              try {
                if (!stillWaiting(session, entry)) continue;
                const done = sendEntry(
                  store,
                  session,
                  entry,
                  () => transfer.current?.undo === true,
                );
                const current = { entry, done, undo: false };
                transfer.current = current;
                if ((await done) && !current.undo && entry.type === "dose")
                  sent.push(pendingDose(store, entry));
              } catch (error) {
                errors.set(
                  entry.id,
                  error instanceof LogConflict || error instanceof HealthPrivacyError
                    ? error
                    : new Error(
                        "Couldn't confirm this entry on your pod. Check your connection and try again.",
                      ),
                );
              } finally {
                transfer.current = null;
              }
            }
            if (sent.length && live.current) setSentDoses(sent);
          },
          undefined,
          true,
        );
      } finally {
        busy.current = false;
        if (live.current) {
          setSending(false);
          setFailures((previous) => new Map([...previous, ...errors]));
          refresh();
        }
      }
    },
    [list.entries, mutate, offline, ready, session, store, refresh],
  );
  useEffect(() => {
    if (offline) tried.current.clear();
    else if (!sending) void send(false);
  }, [offline, send, sending]);
  const dialog = request && (
    <AlertDialog
      open
      onOpenChange={(open) => {
        if (!open) answer(false);
      }}
    >
      <AlertDialogContent>
        <AlertDialogTitle>Keep this {request.entry.type} on this device?</AlertDialogTitle>
        <AlertDialogDescription>
          Health can't reach your pod. Anyone using this browser could see this entry, even after
          you sign out. Health will send it when you're online with Health open in this account.
        </AlertDialogDescription>
        {problem && <p role="alert">{problem}</p>}
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            onClick={(event) => {
              event.preventDefault();
              answer(true);
            }}
          >
            Keep on this device
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
  // Before the first successful check, a local copy might still be present.
  const checkedEmpty = list !== none && !list.unreadable && !list.entries.length;
  return {
    ...list,
    checkedEmpty,
    offline,
    sending,
    sentDoses,
    failures,
    keep,
    send,
    discard,
    prepareUndo,
    dialog,
  };
}
type DeviceLog = ReturnType<typeof useDeviceLog>;
function label(entry: PendingEntry, clock: Date) {
  const what =
    entry.type === "dose"
      ? `${entry.name} · ${entry.outcome}${entry.scheduledAt ? ` (due ${momentLabel(new Date(entry.scheduledAt), clock)})` : ""}`
      : entry.parts
          .map(({ kind, value }) => {
            const metric = CATALOGUE.find((item) => item.kinds.some((part) => part === kind));
            const name =
              kind === "systolic" ? "Systolic" : kind === "diastolic" ? "Diastolic" : metric?.label;
            return `${name} ${readingText(kind, value)}`;
          })
          .join(" · ");
  return `${what} · ${momentLabel(new Date(entry.at), clock)}`;
}

/** Kept separate from confirmed measurements. A person can still see their values and notes
 * if a month fills up or the pod can no longer accept the change. */
export function WaitingToSend({ device, clock }: { device: DeviceLog; clock: Date }) {
  const [discarding, setDiscarding] = useState<PendingEntry>();
  const { entries, unreadable, failures, offline, sending } = device;
  if (!entries.length && !unreadable) return null;
  const failed = entries.some((entry) => failures.has(entry.id));
  return (
    <section className="hlt-waiting" aria-label="Unsent Health entries">
      {unreadable && (
        <p role="alert">
          Health couldn't read an unsent entry on this device. The copy is still here.
        </p>
      )}
      {entries.length > 0 && (
        <>
          <p role="status">
            {entries.length} {entries.length === 1 ? "entry" : "entries"} on this device.{" "}
            {sending
              ? "Sending to your pod…"
              : failed
                ? "Some entries need attention."
                : "Waiting to send."}
          </p>
          <details>
            <summary>Review unsent entries</summary>
            <p>
              Keep Health open to send these when you're online. Unsent entries stay in this browser
              after sign-out.
            </p>
            <ul>
              {entries.map((entry) => (
                <li key={entry.id}>
                  <p>{label(entry, clock)}</p>
                  {entry.type === "reading" && entry.note && (
                    <p className="hlt-waiting-note">{entry.note}</p>
                  )}
                  {failures.has(entry.id) && <p role="alert">{failures.get(entry.id)?.message}</p>}
                  <button
                    className="hlt-text-button"
                    type="button"
                    disabled={sending}
                    aria-label={`Discard local copy of ${label(entry, clock)}`}
                    onClick={() => setDiscarding(entry)}
                  >
                    Discard local copy
                  </button>
                </li>
              ))}
            </ul>
            {!offline && (
              <Button disabled={sending} onClick={() => void device.send(true)}>
                Try again
              </Button>
            )}
          </details>
        </>
      )}
      <AlertDialog
        open={!!discarding}
        onOpenChange={(open) => {
          if (!open) setDiscarding(undefined);
        }}
      >
        <AlertDialogContent>
          <AlertDialogTitle>Discard the copy on this device?</AlertDialogTitle>
          <AlertDialogDescription>
            {discarding && label(discarding, clock)}. This may be the only copy. Anything already on
            your pod stays there.
          </AlertDialogDescription>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={sending}
              onClick={() => {
                if (discarding) void device.discard(discarding);
              }}
            >
              Discard local copy
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
