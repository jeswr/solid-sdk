// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6
"use client";

/** `/permissions/requests` (03-home-permissions §2.5): pending requests and 30 days of decisions. */

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Avatar,
  AvatarFallback,
  Button,
  EmptyState,
  ErrorState,
  LoadingSkeleton,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  TooltipProvider,
  toast,
} from "@jeswr/suite-ui";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { canHaveInbox, onInboxChange } from "@/lib/shared/inbox-change";
import { type InboxSetupError, inboxState, setUpInbox } from "@/lib/shared/inbox-setup";
import { AppHeading } from "@/shell/app-frame";
import { permissionDate } from "../../lib/permissions/view";
import { requestedDurationText } from "../../lib/requests/duration";
import {
  askedHeadline,
  askedRole,
  cardLabels,
  decidedText,
  initials,
  messageText,
  purposeLine,
  type ReadableRequest,
  requestCards,
  requesterId,
  requesterName,
  type UnreadableRequest,
} from "../../lib/requests/model";
import { useAsked, useRequests } from "../../state/requests";
import { useHomeSession } from "../home-app";
import { DisabledHint } from "../permissions/permission-access";
import { RequestReview } from "./request-review";

export const EMPTY_PENDING =
  "No requests waiting — when an app or person asks for access, it appears here.";
export const EMPTY_DECIDED = "No requests decided in the last 30 days.";

function Requester({ entry }: { entry: ReadableRequest }) {
  const name = requesterName(entry);
  return (
    <div className="hm-request-who">
      <Avatar aria-hidden="true">
        <AvatarFallback>{initials(name)}</AvatarFallback>
      </Avatar>
      <div>
        <h3 className="hm-request-name">{name}</h3>
        <p className="hm-request-id">{requesterId(entry)}</p>
      </div>
    </div>
  );
}

export function RequestRow({
  entry,
  onReview,
}: {
  entry: ReadableRequest;
  onReview?: ((entry: ReadableRequest, trigger: HTMLElement) => void) | undefined;
}) {
  const purpose = purposeLine(entry.purpose);
  const message = messageText(entry.message);
  const asked = useAsked(entry);
  const labels = cardLabels(requestCards(entry)).join(", ");
  return (
    <li className="hm-request-row" aria-label={`Request from ${requesterName(entry)}`}>
      <Requester entry={entry} />
      <div className="hm-request-details">
        <p className="hm-request-types">
          {asked
            ? askedHeadline(
                requesterName(entry),
                askedRole(entry),
                asked.status === "ready" ? asked.item.name : labels,
              )
            : labels}
        </p>
        {purpose && <p>{purpose}</p>}
        {message && <p className="hm-request-message">“{message}”</p>}
        <p className="hm-request-muted">
          {!onReview
            ? decidedText(entry, permissionDate)
            : entry.status === "approving"
              ? "Approving didn't finish"
              : requestedDurationText(entry, permissionDate)}
        </p>
      </div>
      {onReview && (
        <Button variant="outline" onClick={(event) => onReview(entry, event.currentTarget)}>
          {entry.status === "approving" ? "Finish approving" : "Review"}
        </Button>
      )}
    </li>
  );
}

/** Inbox items nothing here can answer, as one quiet line; dismissable for the session. */
export function unreadableText(count: number): string {
  return count === 1
    ? "1 item in your inbox isn't an access request or couldn't be read."
    : `${count} items in your inbox aren't access requests or couldn't be read.`;
}

export function UnreadableNote({ count, onDismiss }: { count: number; onDismiss: () => void }) {
  return (
    <div className="hm-request-note">
      <p className="hm-request-muted">{unreadableText(count)}</p>
      <Button variant="ghost" size="sm" onClick={onDismiss}>
        Dismiss
      </Button>
    </div>
  );
}

/** Said whenever items are left out, so a waiting request is never silently missing. */
export function truncatedText({ listed, read }: { listed: number; read: number }): string {
  return `Your inbox holds ${listed.toLocaleString("en-GB")} items. Only the newest ${read} are shown here, so an older request can be missing.`;
}

export const UNREADABLE_TITLE = "Couldn't read this request";
/**
 * `/permissions/requests?request=<id>` (the notifications tray's "Review request"): open that
 * pending request's ConsentSheet once it is in the list, once per id. Only an id in the owner's
 * own pending listing opens anything; a missing or decided id leaves the page as it is.
 */
function RequestDeepLink({
  pending,
  ready,
  onOpen,
}: {
  pending: readonly ReadableRequest[];
  ready: boolean;
  onOpen: (entry: ReadableRequest) => void;
}) {
  const id = useSearchParams().get("request");
  const opened = useRef<string | null>(null);
  useEffect(() => {
    if (!ready || !id || opened.current === id) return;
    // Only an id found in the list counts as handled, so a later listing can still open it.
    const entry = pending.find((candidate) => candidate.id === id);
    if (!entry) return;
    opened.current = id;
    onOpen(entry);
  }, [id, pending, ready, onOpen]);
  return null;
}

export const REQUESTS_OFF =
  "People can't ask you for access yet. Turn on requests to let anyone who knows your address send you one. Only you can read them.";
/** A new account has nowhere for a request to arrive until its owner wants one. */
export function RequestsOff() {
  const session = useHomeSession();
  const [off, setOff] = useState(false);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState("");
  useEffect(() => {
    if (!canHaveInbox(session)) return;
    let live = true;
    const check = () =>
      void inboxState(session, "requests").then(
        (state) => live && setOff(state === "off"),
        () => undefined,
      );
    check();
    const stop = onInboxChange(check);
    return () => {
      live = false;
      stop();
    };
  }, [session]);
  if (!off) return null;
  return (
    <div className="hm-request-note">
      <p>{REQUESTS_OFF}</p>
      <p>Your profile will show your storage and inbox addresses.</p>
      {problem && <p role="alert">{problem}</p>}
      <Button
        variant="outline"
        disabled={saving}
        aria-busy={saving || undefined}
        onClick={async () => {
          setSaving(true);
          setProblem("");
          try {
            await setUpInbox(session, "requests");
            toast.success("People can now ask you for access");
            setOff(false);
          } catch (error) {
            setProblem((error as InboxSetupError).message);
          } finally {
            setSaving(false);
          }
        }}
      >
        Turn on requests
      </Button>
    </div>
  );
}

export const DENY_UNREADABLE_UNAVAILABLE =
  "Denying a request that couldn't be read isn't available yet";

/**
 * One inbox item nothing here could read (§5.4): it can only be denied. Its sender wrote it, so
 * nothing from it is shown. Without an SDK call that can deny such an item, Deny says why not.
 */
export function UnreadableRow({
  entry,
  onDeny,
}: {
  entry: UnreadableRequest;
  onDeny?: ((entry: UnreadableRequest) => Promise<void>) | undefined;
}) {
  const [confirming, setConfirming] = useState(false);
  const [saving, setSaving] = useState(false);
  const deny = async () => {
    if (!onDeny) return;
    setSaving(true);
    try {
      await onDeny(entry);
      toast.success("Request denied");
      setConfirming(false);
    } catch {
      toast.error("Couldn't deny this request", { duration: Infinity });
    } finally {
      setSaving(false);
    }
  };
  return (
    <li className="hm-request-unreadable" aria-label={UNREADABLE_TITLE}>
      <div className="hm-request-details">
        <h3 className="hm-request-name">{UNREADABLE_TITLE}</h3>
        <p className="hm-request-muted">
          It may not be an access request. Nothing in it can be shared.
        </p>
      </div>
      <TooltipProvider>
        <DisabledHint reason={onDeny ? "" : DENY_UNREADABLE_UNAVAILABLE}>
          <Button variant="outline" disabled={!onDeny} onClick={() => setConfirming(true)}>
            Deny
          </Button>
        </DisabledHint>
      </TooltipProvider>
      <AlertDialog open={confirming} onOpenChange={(open) => !saving && setConfirming(open)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Deny this request?</AlertDialogTitle>
            <AlertDialogDescription>
              Nothing will be shared, and it leaves this list. The item itself isn't deleted.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={saving}>Keep reviewing</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={saving}
              onClick={(event) => {
                event.preventDefault();
                void deny();
              }}
            >
              Deny
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </li>
  );
}

export function RequestsPage() {
  const requests = useRequests();
  const [tab, setTab] = useState("pending");
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [reviewing, setReviewing] = useState<ReadableRequest>();
  const trigger = useRef<HTMLElement | null>(null);
  // Unreadable inbox items can't be answered, so they never count as waiting.
  const waiting = requests.pending.length;
  const list = (entries: readonly ReadableRequest[], pending: boolean) =>
    requests.status === "loading" ? (
      <LoadingSkeleton preset="list" count={3} label="Loading requests" />
    ) : requests.status === "error" ? (
      <ErrorState error="unreachable" actions={{ retry: () => void requests.refresh() }} />
    ) : entries.length ? (
      <ul className="hm-request-list">
        {entries.map((entry) => (
          <RequestRow
            key={entry.id}
            entry={entry}
            onReview={
              pending
                ? (next, button) => {
                    trigger.current = button;
                    setReviewing(next);
                  }
                : undefined
            }
          />
        ))}
      </ul>
    ) : (
      <EmptyState title={pending ? EMPTY_PENDING : EMPTY_DECIDED} body="" />
    );
  const openLinked = useCallback((entry: ReadableRequest) => {
    trigger.current = null;
    setTab("pending");
    setReviewing(entry);
  }, []);
  return (
    <div className="hm-page hm-requests-page">
      <Suspense fallback={null}>
        <RequestDeepLink
          pending={requests.pending}
          ready={requests.status === "ready"}
          onOpen={openLinked}
        />
      </Suspense>
      <header>
        <Link className="hm-request-back" href="/permissions">
          Permissions
        </Link>
        <AppHeading>Requests</AppHeading>
        <p className="hm-request-muted">Apps and people asking to use data in your pod.</p>
      </header>
      <RequestsOff />
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList aria-label="Requests" variant="line">
          <TabsTrigger value="pending">
            Pending
            {waiting > 0 && (
              <span className="hm-permission-count">
                {waiting}
                <span className="sr-only"> waiting</span>
              </span>
            )}
          </TabsTrigger>
          <TabsTrigger value="decided">Decided</TabsTrigger>
        </TabsList>
        <TabsContent value="pending">
          {requests.status === "ready" && requests.truncated && (
            <div className="hm-request-note">
              <p>{truncatedText(requests.truncated)}</p>
              <Button
                variant="outline"
                size="sm"
                aria-disabled={loadingOlder}
                onClick={async () => {
                  if (loadingOlder) return;
                  setLoadingOlder(true);
                  await requests.showOlder();
                  setLoadingOlder(false);
                }}
              >
                {loadingOlder ? "Loading older…" : "Show older"}
              </Button>
            </div>
          )}
          {list(requests.pending, true)}
          {requests.status === "ready" && requests.unreadable.length > 0 && (
            <>
              {/* Dismissing hides the note only: each item keeps its Deny. */}
              {!requests.unreadableDismissed && (
                <UnreadableNote
                  count={requests.unreadable.length}
                  onDismiss={requests.dismissUnreadable}
                />
              )}
              <ul className="hm-request-list" aria-label="Items that couldn't be read">
                {requests.unreadable.map((entry) => (
                  <UnreadableRow key={entry.id} entry={entry} onDeny={requests.denyUnreadable} />
                ))}
              </ul>
            </>
          )}
        </TabsContent>
        <TabsContent value="decided">{list(requests.decided, false)}</TabsContent>
      </Tabs>
      {reviewing && (
        <RequestReview
          key={reviewing.id}
          entry={reviewing}
          onDone={() => {
            setReviewing(undefined);
            // The row may be gone once decided; fall back to the tab list.
            const target = trigger.current?.isConnected
              ? trigger.current
              : document.querySelector<HTMLElement>(
                  ".hm-requests-page [role=tab][data-state=active]",
                );
            requestAnimationFrame(() => target?.focus());
          }}
        />
      )}
    </div>
  );
}
