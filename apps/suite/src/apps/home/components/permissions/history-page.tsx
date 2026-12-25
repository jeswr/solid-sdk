// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Fable 5.2
"use client";

/**
 * `/permissions/history`: requests you answered, from your private access records, with the
 * approvals still in place first so their access can be removed in one step.
 */

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
  Avatar,
  AvatarFallback,
  Button,
  ErrorState,
  LoadingSkeleton,
  toast,
} from "@jeswr/suite-ui";
import Link from "next/link";
import { type RefObject, useEffect, useRef, useState } from "react";
import { AppHeading } from "@/shell/app-frame";
import {
  type ActiveHistoryEntry,
  canCheckFolders,
  type FolderCheck,
  HistoryChangedError,
  type HistoryEntry,
  HistoryRevokeError,
  HistoryUnfinishedError,
  HistoryUntrustedError,
  IncompleteFolderCheckError,
  isActiveGrant,
  placesText,
  type RevokeOutcome,
  recipientHref,
  recipientLabel,
  statusText,
} from "../../lib/permissions/history";
import { permissionDate, relativePath } from "../../lib/permissions/view";
import { UnsupportedAccessError } from "../../lib/permissions/vocab";
import { initials, targetRoleText } from "../../lib/requests/model";
import { type HistoryBinding, useAccessHistory } from "../../state/history";
import { useOwnItem } from "../../state/requests";
import { useHomeSession } from "../home-app";

export const EMPTY_ACTIVE = "No active approvals in your records.";
export const EMPTY_HISTORY = "No answered requests yet. Requests you approve or deny appear here.";
export const PARTIAL_REVOKE =
  "Some of this access couldn't be removed, so it's still listed. Try again, or remove it from Permissions.";
export const REVOKE_FAILED = "The access couldn't be removed. Try again.";
/** Refusals no retry can change: the copy points somewhere that works instead. */
export const REVOKE_UNSUPPORTED =
  "This approval can't be removed from History. Change this access in Permissions instead.";
export const RECORD_CHANGED =
  "This record changed after the list was loaded, so nothing was removed. The list has been read again; check the entry before removing access.";
export const RECORDS_UNTRUSTED =
  "Your access records folder (settings/access-records/) couldn't be confirmed as private, so its entries aren't shown or changed here. Check who can use that folder in Permissions, then try again.";
export const HISTORY_STALE = "This list couldn't be refreshed, so it may be out of date.";
/** History is the owner's records, not a live reading of who can reach what. */
export const ACTIVE_NOTE =
  "Approvals you haven't removed here. This comes from your records: access you changed in Permissions since isn't reflected.";
const DEFAULT_CHANGED = new HistoryChangedError().message;

/** An expiry is the requested end only: nothing takes the access away on that date. */
export function expiryText(expiresAt: string, now = Date.now()): string {
  const passed = Date.parse(expiresAt) <= now;
  return `Asked to end ${permissionDate(expiresAt)}${
    passed ? " (date passed)" : ""
  }; access stays until you remove it`;
}

function revokeErrorText(caught: unknown, storage: string): string {
  if (caught instanceof HistoryUntrustedError) return RECORDS_UNTRUSTED;
  if (caught instanceof UnsupportedAccessError) return REVOKE_UNSUPPORTED;
  if (caught instanceof HistoryChangedError)
    return caught.message === DEFAULT_CHANGED ? RECORD_CHANGED : caught.message;
  if (caught instanceof HistoryUnfinishedError) return caught.message;
  if (caught instanceof HistoryRevokeError) return partialRevokeText(caught, storage);
  console.error("Revoking access failed", caught);
  return REVOKE_FAILED;
}
/** What a removal does and does not do, shown wherever removing is offered. */
export const REVOKE_SCOPE =
  "This removes only the access this approval gave, including copies of it kept on items inside a shared folder. They may still have access to these places another way: through a parent folder, a group, public sharing, or something shared with them directly.";

/** Name up to ten places, then say how many more. */
function placeList(urls: readonly string[], storage: string): string {
  const names = urls.slice(0, 10).map((url) => relativePath(url, storage));
  return urls.length > 10 ? `${names.join(", ")} and ${urls.length - 10} more` : names.join(", ");
}

/** What a partial revoke changed and what it left, without listing a place as both. */
export function partialRevokeText(error: HistoryRevokeError, storage: string): string {
  const unchecked = [
    ...new Set(
      error.failed
        .filter(({ error: cause }) => cause instanceof IncompleteFolderCheckError)
        .map(({ url }) => url),
    ),
  ];
  const notRemoved = [
    ...new Set(
      error.failed
        .filter(({ error: cause }) => !(cause instanceof IncompleteFolderCheckError))
        .map(({ url }) => url),
    ),
  ];
  return `${PARTIAL_REVOKE}${notRemoved.length ? ` Not removed: ${placeList(notRemoved, storage)}.` : ""}${
    unchecked.length
      ? ` Not everything inside ${placeList(unchecked, storage)} could be checked; if trying again doesn't help, remove what's left in Permissions.`
      : ""
  }${error.removed.length ? ` Removed: ${placeList(error.removed, storage)}.` : ""}`;
}

/** A WebID is the identity: shown whole, selectable, and wrapped rather than cut off. */
function WebId({ id }: { id: string }) {
  return (
    <code className="hm-request-muted" style={{ overflowWrap: "anywhere", userSelect: "all" }}>
      {id}
    </code>
  );
}

function Recipient({ entry, name }: { entry: HistoryEntry; name: string }) {
  return (
    <div className="hm-request-who">
      <Avatar aria-hidden="true">
        <AvatarFallback>{initials(name)}</AvatarFallback>
      </Avatar>
      <div>
        <h3 className="hm-request-name">{name}</h3>
        {entry.recipient && <WebId id={entry.recipient} />}
      </div>
    </div>
  );
}

export function ActiveGrantRow({
  entry,
  storage,
  name: resolved,
  onRevoke,
  focusAfter,
}: {
  entry: ActiveHistoryEntry;
  storage: string;
  name?: string | undefined;
  onRevoke: (entry: ActiveHistoryEntry) => Promise<RevokeOutcome>;
  /** Where focus goes once the row is removed, so it isn't dropped on the page body. */
  focusAfter?: RefObject<HTMLElement | null> | undefined;
}) {
  const name = recipientLabel(entry, resolved);
  const href = recipientHref(entry);
  const mixed = new Set(Object.values(entry.grant.targetRoles)).size > 1;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const running = useRef(false);
  const revoke = async () => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError(undefined);
    try {
      const outcome = await onRevoke(entry);
      // Leftovers stay on screen until dismissed: they need the owner to finish them.
      const notify =
        outcome.unfinished.length || outcome.insideOther.length
          ? (text: string) => toast.warning(text, { duration: Infinity })
          : (text: string) => toast.success(text);
      notify(
        `Removed the access this approval gave ${name}. ${name} may still have access another way; check Permissions.${
          outcome.alreadyGone.length
            ? ` ${placesText(outcome.alreadyGone.length)} no longer exist, so there was nothing to remove there.`
            : ""
        }${
          outcome.stillHeld.length
            ? ` ${name} still has their own access to ${placesText(outcome.stillHeld.length)} inside: ${placeList(outcome.stillHeld, storage)}. Change it in Permissions.`
            : ""
        }${
          outcome.keptForOther.length
            ? ` Another approval still gives ${name} ${placesText(outcome.keptForOther.length)}: ${placeList(outcome.keptForOther, storage)}. That access stays until it is revoked too.`
            : ""
        }${
          outcome.endedForOther.length
            ? ` Another approval gave ${name} less access to ${placesText(outcome.endedForOther.length)}: ${placeList(outcome.endedForOther, storage)}. That access was removed too; share it again in Permissions if ${name} should keep it.`
            : ""
        }${
          outcome.insideOther.length
            ? ` Another approval still gives ${name} places inside ${placeList(outcome.insideOther, storage)}, so copies of this access in there were left. Check for leftover access once that approval is removed.`
            : ""
        }${
          outcome.unfinished.length
            ? ` Copies of this access may be left at ${placesText(outcome.unfinished.length)} inside: ${placeList(outcome.unfinished, storage)}. Check for leftover access in History, or remove what's left in Permissions.`
            : ""
        }`,
      );
      focusAfter?.current?.focus();
    } catch (caught) {
      setError(revokeErrorText(caught, storage));
    } finally {
      // A refresh that failed after a successful revoke must not leave the button stuck.
      running.current = false;
      setBusy(false);
    }
  };
  // An app's document is known by its title: its address is often only numbers and letters.
  const item = useOwnItem(entry.grant.targets.find((url) => url.endsWith(".ttl")));
  const named =
    item?.status === "ready" && !["file", "folder"].includes(item.item.thing) && !item.item.missing
      ? item.item.name
      : undefined;
  return (
    <li className="hm-request-row" aria-label={`Access shared with ${name}`}>
      <Recipient entry={entry} name={name} />
      <div className="hm-request-details">
        <p className="hm-request-types">
          {named && `${named} · `}
          {targetRoleText(entry.grant.role)} · {placesText(entry.grant.targets.length)}
        </p>
        <ul className="hm-request-targets" aria-label="Places shared">
          {entry.grant.targets.map((url) => (
            <li key={url}>
              {relativePath(url, storage)}
              {/* One role for every place is stated once above; differing roles per place. */}
              {mixed && ` · ${targetRoleText(entry.grant.targetRoles[url] ?? entry.grant.role)}`}
            </li>
          ))}
        </ul>
        {entry.purpose && <p>{entry.purpose.label}</p>}
        <p className="hm-request-muted">
          Approved {permissionDate(entry.decidedAt)}
          {entry.expiresAt && ` · ${expiryText(entry.expiresAt)}`}
        </p>
        <p className="hm-request-muted">
          Removing this takes away only what this approval gave.{" "}
          {href && <Link href={href}>See everything {name} can access</Link>}
        </p>
        {error && (
          <p role="alert" className="hm-request-error">
            {error}
          </p>
        )}
      </div>
      <AlertDialog>
        <AlertDialogTrigger asChild>
          <Button variant="outline" disabled={busy} aria-busy={busy || undefined}>
            Remove access
          </Button>
        </AlertDialogTrigger>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove {name}'s access?</AlertDialogTitle>
            <AlertDialogDescription>
              This removes the {targetRoleText(entry.grant.role).toLowerCase()} access this approval
              gave {name} on the {placesText(entry.grant.targets.length)} listed. If {name} already
              had the same access to one of those places before you approved, that ends too.{" "}
              {REVOKE_SCOPE}
            </AlertDialogDescription>
            {entry.recipient && (
              <p>
                Account: <WebId id={entry.recipient} />
              </p>
            )}
            {href && <Link href={href}>See everything {name} can access in Permissions</Link>}
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep access</AlertDialogCancel>
            <AlertDialogAction onClick={() => void revoke()}>Remove access</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </li>
  );
}

function CheckFolders({ entry, check }: { entry: HistoryEntry; check: HistoryBinding["check"] }) {
  const running = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<FolderCheck>();
  useEffect(() => () => running.current?.abort(), []);
  const start = async () => {
    if (running.current) return;
    const controller = new AbortController();
    running.current = controller;
    setBusy(true);
    setResult(undefined);
    try {
      setResult(await check(entry, controller.signal));
    } catch {
      setResult({ partial: true, removed: [], remaining: [], skipped: [] });
    } finally {
      running.current = null;
      setBusy(false);
    }
  };
  return (
    <div className="hm-request-details">
      <p>
        Earlier removals may have left copies of folder permissions. Checking removes obsolete
        copies and keeps direct grants.
      </p>
      <Button variant="outline" disabled={busy} onClick={() => void start()}>
        Check for leftover access
      </Button>
      <p role="status">
        {busy && "Checking folders…"}
        {result && (
          <>
            {result.partial
              ? "Check incomplete. Access may remain. Try again or review Permissions."
              : "Folder check finished."}
            {result.removed.length > 0 &&
              ` Removed copied grants at ${placesText(result.removed.length)}.`}
            {result.skipped.length > 0 && " Folders covered by another approval were skipped."}
            {result.remaining.length > 0 &&
              ` Other access remains at ${placesText(result.remaining.length)}.`}
          </>
        )}
      </p>
      <Link href={recipientHref(entry) ?? "/permissions"}>Review permissions</Link>
    </div>
  );
}

export function HistoryRow({
  check,
  entry,
  name: resolved,
}: {
  check: HistoryBinding["check"];
  entry: HistoryEntry;
  name?: string | undefined;
}) {
  const name = recipientLabel(entry, resolved);
  return (
    <li className="hm-request-row" aria-label={`${statusText(entry.status)}: ${name}`}>
      <Recipient entry={entry} name={name} />
      <div className="hm-request-details">
        <p className="hm-request-types">{statusText(entry.status)}</p>
        {entry.purpose && <p>{entry.purpose.label}</p>}
        <p className="hm-request-muted">
          {permissionDate(entry.decidedAt)}
          {entry.grant && ` · ${placesText(entry.grant.targets.length)}`}
          {entry.revokedAt && ` · Removed ${permissionDate(entry.revokedAt)}`}
        </p>
        {canCheckFolders(entry) && <CheckFolders entry={entry} check={check} />}
        {entry.status === "approving" && (
          <p className="hm-request-muted">
            Only some of this access may be in place. Finish approving the request from{" "}
            <Link href="/permissions/requests">Requests</Link>, or change access in{" "}
            <Link href="/permissions">Permissions</Link>; you can't remove it from here until then.
          </p>
        )}
      </div>
    </li>
  );
}

export function HistoryLists({ history, storage }: { history: HistoryBinding; storage: string }) {
  const heading = useRef<HTMLHeadingElement>(null);
  if (history.status === "loading")
    return <LoadingSkeleton preset="list" count={3} label="Loading history" />;
  if (history.status === "error")
    return <ErrorState error="unreachable" actions={{ retry: () => void history.refresh() }} />;
  if (history.status === "untrusted")
    return (
      <div role="alert">
        <p>{RECORDS_UNTRUSTED}</p>
        <Button variant="outline" onClick={() => void history.refresh()}>
          Try again
        </Button>
      </div>
    );
  const active = history.entries.filter(isActiveGrant);
  return (
    <>
      {/* Mounted before it is filled, so the note is announced when a refresh fails. */}
      <div role="status">
        {history.stale && (
          <p className="hm-request-muted">
            {HISTORY_STALE}{" "}
            <Button variant="outline" onClick={() => void history.refresh()}>
              Refresh
            </Button>
          </p>
        )}
      </div>
      <section aria-labelledby="hm-history-active">
        <h2 id="hm-history-active" ref={heading} tabIndex={-1}>
          Still shared
        </h2>
        <p className="hm-request-muted">{ACTIVE_NOTE}</p>
        {active.length ? (
          <ul className="hm-request-list">
            {active.map((entry) => (
              <ActiveGrantRow
                key={entry.receipt}
                entry={entry}
                storage={storage}
                name={history.names[entry.recipient]}
                onRevoke={history.revoke}
                focusAfter={heading}
              />
            ))}
          </ul>
        ) : (
          <p className="hm-request-muted">{EMPTY_ACTIVE}</p>
        )}
      </section>
      <section aria-labelledby="hm-history-all">
        <h2 id="hm-history-all">All answers</h2>
        {history.entries.length ? (
          <ul className="hm-request-list">
            {history.entries.map((entry) => (
              <HistoryRow
                check={history.check}
                key={entry.receipt}
                entry={entry}
                name={entry.recipient ? history.names[entry.recipient] : undefined}
              />
            ))}
          </ul>
        ) : (
          <p className="hm-request-muted">{EMPTY_HISTORY}</p>
        )}
      </section>
    </>
  );
}

export function HistoryPage() {
  const history = useAccessHistory();
  const session = useHomeSession();
  return (
    <div className="hm-page hm-requests-page hm-history-page">
      <header>
        <Link className="hm-request-back" href="/permissions">
          Permissions
        </Link>
        <AppHeading>History</AppHeading>
        <p className="hm-request-muted">Requests you answered, from your private access records.</p>
      </header>
      <HistoryLists history={history} storage={session.storageUrl} />
    </div>
  );
}
