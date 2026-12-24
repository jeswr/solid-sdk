// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  APP_ICONS,
  AppIcon,
  type AppId,
  Avatar,
  AvatarFallback,
  AvatarImage,
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DurationChips,
  FileTypeIcon,
  Input,
  Label,
  LoadingSkeleton,
  RoleSelect,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  type SharingDuration,
  type SharingPerson,
  type SharingProfile,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
  sharingGrantPolicy,
  Toaster,
  TooltipProvider,
  toast,
} from "@jeswr/suite-ui";
import { type ReactNode, useContext, useEffect, useId, useMemo, useRef, useState } from "react";
import { shortWebId } from "@/lib/profile/display-name";
import { useDisplayNames } from "@/lib/profile/use-display-names";
import { SessionContext } from "@/lib/session/shell-pod-session";
import type { GroupsSession } from "../groups/client";
import { GroupSharing } from "../groups/group-sharing";
import {
  generalAccessOptions,
  grantExpires,
  shareRoleOptions,
  shareRoleRank,
  shareSubtitle,
} from "../lib/share-options";
import { useDisplayPreferences } from "../settings/display";
import { RequiresOnline, useNeedsConnection } from "../sync/requires-online";
import { bounded, SAVE_WRITE_TIMEOUT_MS, ShareTimeoutError } from "./bounded";
import { ContactPicker } from "./contact-picker";
import { clearInside, type InsideOptions } from "./inside-access";
import { RequestAccess } from "./request-access";
import styles from "./share.module.css";
import {
  type ShareCapabilities,
  ShareError,
  type ShareKind,
  type SharePerson,
  type ShareRole,
  type SharingAdapter,
  type SharingState,
} from "./types";
import { useAccountCheck } from "./use-account-check";
import { InsideNotices, useInsideAccess } from "./use-inside-access";

export interface ShareDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  url: string;
  name: string;
  kind: ShareKind;
  adapter: SharingAdapter;
  caps: ShareCapabilities;
  suiteHref: string;
  /** Offer these people instead of the signed-in person's own contacts. */
  contacts?: SharingPerson[];
  groupSession?: GroupsSession | undefined;
  groupTargets?: string[] | undefined;
  /** AUTHORED-BY Claude Opus 5.6: list groups with access for removal, without adding any. */
  groupsRemoveOnly?: boolean;
  notice?: ReactNode;
  /** `run` gets a signal the dialog aborts when it stops waiting (timeout or close). */
  additionalAction?: { label: string; run: (signal?: AbortSignal) => Promise<void> };
  onPeopleAdded?: (count: number) => void;
  useProfile?: (webId: string) => SharingProfile;
  /**
   * Called after a write that changed who has access (people, general access, groups or the
   * additional action), even when the reload that follows fails, so callers can refresh
   * listings. Not called for writes that were rejected before changing anything.
   */
  onSaved?: (change: ShareSaveEvent) => void;
  /** The signed-in account's WebID: its row reads "(you)". */
  selfWebId?: string;
  /** AUTHORED-BY Claude Opus 5.5: narrow the roles offered, e.g. view-only for an auditor. */
  roles?: readonly ShareRole[];
}
/** The app the shared item opens in. Drive's own files and folders show their type instead. */
function openingApp(href: string): AppId | undefined {
  const app = new URL(href).pathname.split("/")[1];
  return app && app !== "drive" && Object.hasOwn(APP_ICONS, app) ? (app as AppId) : undefined;
}
/** AUTHORED-BY Claude Opus 5.5: what an `onSaved` notification changed. */
export interface ShareSaveEvent {
  url: string;
  change: "people" | "general" | "group" | "additional";
}
/** AUTHORED-BY Claude Opus 5.6: a change that takes access away, and what it leaves. */
interface Narrowing {
  agent: { type: "webid"; id: string } | { type: "public" };
  name: string;
  /** The access left once it is saved; undefined for none. */
  role?: ShareRole;
}
const LINK_NAME = "anyone with the link";
/** Whether `state` gives the agent no more than the change leaves them. */
function isNarrowed(state: SharingState, { agent, role }: Narrowing): boolean {
  const held =
    agent.type === "webid"
      ? state.people.find((person) => person.webId === agent.id)?.role
      : state.general.mode === "restricted"
        ? undefined
        : (state.general.role ?? "viewer");
  if (!held) return true;
  return held !== "owner" && !!role && shareRoleRank[held] <= shareRoleRank[role];
}
/** The dialog's toasts render in its own region, inside the modal's focus trap. */
const SHARE_TOASTER = "share-dialog";
/** AUTHORED-BY Claude Opus 5.5: how long the reload that confirms a write may take. */
export const SAVE_RELOAD_TIMEOUT_MS = 15_000;
/**
 * The confirming reload after a write, bounded: a hung reload would otherwise hold the dialog
 * open (the save guard blocks closing) and lock every control. Rejects on timeout even when the
 * adapter ignores the abort signal.
 */
function reloadWithin(adapter: SharingAdapter, url: string): Promise<SharingState> {
  return bounded((signal) => adapter.load(url, signal), SAVE_RELOAD_TIMEOUT_MS, "Sharing reload");
}
/**
 * Writes in flight, owned by the dialog (not by the content, whose load effect re-runs on Retry
 * or after a group save): each write, person or group, releases only its own hold, once it
 * settles or times out (sst-5a2f, sst-5446).
 */
interface SaveGuard {
  busy(): boolean;
  acquire(): () => void;
}
const focusable =
  'button:not(:disabled), input:not(:disabled), select:not(:disabled), a[href], [tabindex]:not([tabindex="-1"])';

export function ShareDialog(props: ShareDialogProps) {
  // Reset account-scoped rows before committing a render with a replacement adapter.
  const [session, setSession] = useState({ adapter: props.adapter, serial: 0 });
  if (session.adapter !== props.adapter)
    setSession({ adapter: props.adapter, serial: session.serial + 1 });
  const [mobile, setMobile] = useState(false);
  const restoreFocus = useRef<HTMLElement | null>(null);
  // A save in flight holds the dialog open: closing would abandon it before it is confirmed.
  const writes = useRef(0);
  const [blocked, setBlocked] = useState(false);
  const guard = useMemo<SaveGuard>(() => {
    const sync = () => setBlocked(writes.current > 0);
    return {
      busy: () => writes.current > 0,
      acquire() {
        writes.current += 1;
        sync();
        let held = true;
        return () => {
          if (!held) return;
          held = false;
          writes.current -= 1;
          sync();
        };
      },
    };
  }, []);
  const onOpenChange = (next: boolean) => {
    if (!next && guard.busy()) return;
    props.onOpenChange(next);
  };
  useEffect(() => {
    const query = matchMedia("(max-width: 767px)");
    const update = () => setMobile(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  useEffect(() => {
    if (props.open)
      restoreFocus.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
  }, [props.open]);
  const Root = mobile ? Sheet : Dialog;
  const Content = mobile ? SheetContent : DialogContent;
  return (
    <TooltipProvider>
      <Root open={props.open} onOpenChange={onOpenChange}>
        <Content
          {...(mobile ? { side: "bottom" as const } : {})}
          className={styles.dialog}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            restoreFocus.current?.focus();
          }}
        >
          {props.open && (
            <SharingContent
              key={`${session.serial}:${props.url}`}
              {...props}
              onOpenChange={onOpenChange}
              mobile={mobile}
              guard={guard}
              blocked={blocked}
            />
          )}
        </Content>
      </Root>
    </TooltipProvider>
  );
}
function SharingContent({
  url,
  name,
  kind,
  adapter,
  caps,
  suiteHref,
  onOpenChange,
  onPeopleAdded,
  contacts,
  groupSession,
  groupTargets,
  groupsRemoveOnly = false,
  useProfile,
  mobile,
  notice,
  additionalAction,
  onSaved,
  selfWebId,
  roles: allowedRoles,
  guard,
  blocked,
}: ShareDialogProps & { mobile: boolean; guard: SaveGuard; blocked: boolean }) {
  const id = useId();
  const { accountIds } = useDisplayPreferences();
  const header = useRef<HTMLDivElement>(null);
  const saved = useRef(onSaved);
  saved.current = onSaved;
  const [announcement, setAnnouncement] = useState("");
  const online = !useNeedsConnection().disabled;
  const [state, setState] = useState<SharingState>();
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<SharingPerson[]>([]);
  const [role, setRole] = useState<ShareRole>("viewer");
  const [notify, setNotify] = useState(caps.notifyAgents);
  const [message, setMessage] = useState("");
  const [purpose, setPurpose] = useState("");
  const [duration, setDuration] = useState<SharingDuration>("until-revoked");
  const [custom, setCustom] = useState("");
  const [saving, setSaving] = useState("");
  const [expiryRevision, setExpiryRevision] = useState(0);
  const [copied, setCopied] = useState(false);
  const inside = useInsideAccess();
  const alive = useRef(true);
  const generation = useRef(0);
  // Aborted when this content unmounts (the dialog closed or switched account): widening writes in
  // flight are told to stop, and each keeps its hold until it settles or times out. Narrowing
  // writes (a removal, a lower role, general access made restricted) run on under the timeout
  // alone, so closing never leaves access in place that the person asked to remove.
  const closing = useRef(new AbortController());
  useEffect(() => {
    const controller = new AbortController();
    closing.current = controller;
    return () => controller.abort();
  }, []);
  const toasts = useRef<(string | number)[]>([]);
  const current = useRef(state);
  current.current = state;
  // Focus an element once the save that removed the focused control has rendered (and its
  // controls are enabled again). An effect runs after the commit, so it never races it.
  const [focusAfterSave, setFocusAfterSave] = useState("");
  useEffect(() => {
    if (!focusAfterSave || saving) return;
    document.getElementById(focusAfterSave)?.focus();
    setFocusAfterSave("");
  }, [focusAfterSave, saving]);
  // AUTHORED-BY Claude Opus 5.5: a save disables (or removes) the control that started it, so
  // the browser drops focus. Once the save settles, return focus to that control (when it sits in
  // the changed row), else to the row's first control, else to the "People with access" heading.
  const refocus = useRef<{ origin: Element | null; row: string } | undefined>(undefined);
  const [settled, setSettled] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs once per settled save.
  useEffect(() => {
    const target = refocus.current;
    if (!target || saving) return;
    refocus.current = undefined;
    const dialog = header.current?.closest<HTMLElement>('[role="dialog"]');
    if (!dialog) return;
    const active = document.activeElement;
    const row = [...dialog.querySelectorAll<HTMLElement>("[data-share-row]")].find(
      (element) => element.dataset.shareRow === target.row,
    );
    // Leave focus that is still on the control, still in its row, or that moved out of the
    // dialog (a toast's Undo). Focus on the body, or parked elsewhere in the dialog by its focus
    // trap while the control was disabled, comes back.
    const kept =
      active instanceof HTMLElement &&
      active !== document.body &&
      active.isConnected &&
      !(active as HTMLButtonElement).disabled &&
      (!dialog.contains(active) || active === target.origin || !!row?.contains(active)) &&
      active !== dialog;
    if (kept) return;
    const usable = (element: Element | null | undefined): element is HTMLElement =>
      element instanceof HTMLElement &&
      element.isConnected &&
      dialog.contains(element) &&
      !(element as HTMLButtonElement).disabled;
    const candidate = [
      row?.contains(target.origin) ? target.origin : null,
      row?.matches(focusable) ? row : row?.querySelector(focusable),
      dialog.querySelector<HTMLElement>("[data-share-people-heading]"),
    ].find(usable);
    candidate?.focus();
  }, [settled, saving]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: A retry explicitly reloads the same resource.
  useEffect(() => {
    alive.current = true;
    generation.current += 1;
    setAnnouncement("");
    setSaving("");
    setSelected([]);
    const controller = new AbortController();
    setState(undefined);
    setError("");
    void adapter.load(url, controller.signal).then(
      (loaded) => {
        if (!controller.signal.aborted) setState(loaded);
      },
      (cause) => {
        if (controller.signal.aborted) return;
        setError(
          cause instanceof ShareError &&
            (cause.code === "forbidden" || cause.code === "unsupported")
            ? cause.message
            : "Can't load sharing. Try again.",
        );
      },
    );
    return () => {
      alive.current = false;
      controller.abort();
      for (const toastId of toasts.current) toast.dismiss(toastId);
    };
  }, [adapter, url, attempt]);
  // Access rules hold only Account IDs, so names come from each person's public profile.
  const session = useContext(SessionContext);
  const accounts = useAccountCheck(
    selected.map((person) => person.webId),
    // The picker gives someone from the address book by name, and a pasted address without one.
    new Set(selected.flatMap((person) => (person.displayName ? [person.webId] : []))),
  );
  const unnamed = (state?.people ?? []).filter((person) => !person.name);
  const profileName = useDisplayNames(unnamed.map((person) => person.webId));
  const named = (person: SharePerson): SharePerson => {
    if (person.name) return person;
    const own = session.status === "ready" && session.session.webId === person.webId;
    const name = own ? session.session.displayName : profileName(person.webId);
    return name && name !== shortWebId(person.webId) ? { ...person, name } : person;
  };
  const behind = (state?.people ?? [])
    .filter((person) => state?.behind?.people.includes(person.webId))
    .map(named);
  const readOnly = !online || state?.readOnly || !state?.canManage;
  const disabled = !!readOnly || !!saving || blocked;
  const grants = sharingGrantPolicy(state);
  const grantsDisabled = disabled || grants.disabled;
  const warning =
    state?.updateWarning || (state?.warning ? new ShareError(state.warning).message : "");
  const roles = shareRoleOptions(kind, caps, !!state?.canManage, adapter.supportsCommenter).filter(
    (entry) => !allowedRoles || allowedRoles.includes(entry),
  );
  const generalAllowed = generalAccessOptions(caps).some(
    (option) => option.value === state?.general.mode && !option.disabled,
  );
  const app = openingApp(suiteHref);
  const Title = mobile ? SheetTitle : DialogTitle;
  const Description = mobile ? SheetDescription : DialogDescription;

  async function act(
    row: string,
    write: (signal: AbortSignal) => Promise<void>,
    success?: (loaded: SharingState) => void,
    /** For writes that change several grants: whether any of them landed before a failure. */
    partial?: () => boolean,
    /** A write that only takes access away: closing the dialog does not cancel it. */
    narrowing?: Narrowing,
    /** Runs once the write is saved, whether or not the reload that follows works. */
    landed?: () => void,
  ) {
    if (
      guard.busy() ||
      !alive.current ||
      !navigator.onLine ||
      !online ||
      !current.current?.canManage ||
      current.current.readOnly
    )
      return;
    const epoch = generation.current;
    const active = () => alive.current && generation.current === epoch;
    const release = guard.acquire();
    refocus.current = { origin: document.activeElement, row };
    setSaving(row);
    setError("");
    setAnnouncement("");
    let wrote = false;
    let unknown = false;
    let refused = false;
    // The write's own outcome wasn't confirmed: the access that is there now decides whether the
    // items inside follow. Without it, say that they may not have.
    const settleInside = (loaded?: SharingState) => {
      if (!narrowing || wrote) return;
      if (loaded && isNarrowed(loaded, narrowing)) narrowInside(narrowing);
      else if (unknown || (!loaded && !refused)) narrowInside(narrowing, true);
    };
    try {
      await bounded(
        write,
        SAVE_WRITE_TIMEOUT_MS,
        "Sharing write",
        narrowing ? undefined : closing.current.signal,
      );
      wrote = true;
      if (narrowing) narrowInside(narrowing);
      landed?.();
      const loaded = await reloadWithin(adapter, url);
      if (!active()) return;
      setState(loaded);
      if (loaded.readOnly)
        throw new ShareError(loaded.readOnly === "forbidden" ? "forbidden" : "network");
      success?.(loaded);
      setAnnouncement("Saved");
    } catch (cause) {
      // A write the dialog stopped waiting for may still land: callers refresh as for a save.
      unknown = !wrote && cause instanceof ShareTimeoutError;
      refused =
        cause instanceof ShareError && cause.code !== "network" && cause.code !== "members-sync";
      if (!active()) {
        // The dialog moved on, but access it was asked to take away is still followed up.
        if (narrowing && !wrote && !refused)
          void reloadWithin(adapter, url).then(settleInside, () => settleInside());
        return;
      }
      setError(
        cause instanceof ShareError
          ? cause.message
          : unknown
            ? "Saving is taking too long. Check who has access before trying again."
            : wrote
              ? "Access was saved, but the latest sharing couldn't be loaded. Try again."
              : "Couldn't change sharing. Try again.",
      );
      if (cause instanceof ShareError && cause.code === "forbidden")
        setState((before) => before && { ...before, readOnly: "forbidden" });
      else {
        try {
          const loaded = await reloadWithin(adapter, url);
          if (active()) setState(loaded);
          settleInside(loaded);
        } catch {
          /* Keep last confirmed access visible. */
          settleInside();
        }
      }
    } finally {
      if (wrote || unknown || partial?.())
        saved.current?.({
          url,
          change: row === "general" || row === "additional" ? row : "people",
        });
      // Only this write's own hold is released, whether or not the content reloaded meanwhile.
      release();
      if (active()) {
        setSaving("");
        setSettled((value) => value + 1);
      }
    }
  }
  /**
   * The folder's access for a person or the public went down: the copies inside follow.
   * `unclear`: it may have, so say that instead and let the person start the check.
   */
  function narrowInside({ agent, name, role }: Narrowing, unclear = false) {
    const folder = adapter.contents ?? url;
    if (!folder.endsWith("/") || !adapter.clearInside) return;
    const walk = {
      key: agent.type === "public" ? "public" : agent.id,
      name,
      reduced: !!role,
      run: (options: InsideOptions) =>
        (adapter.clearInside as NonNullable<typeof adapter.clearInside>)(folder, agent, options),
    };
    if (unclear) inside.unclear(walk);
    else void inside.start(walk);
  }
  function remove(person: SharePerson) {
    if (person.role === "owner" || person.inherited) return;
    const previousRole = person.role;
    void act(
      person.webId,
      (signal) => adapter.setPerson(url, person.webId, null, { signal }),
      (loaded) => {
        toasts.current.push(
          toast(`Removed access for ${person.name ?? person.webId}`, {
            duration: 8000,
            toasterId: SHARE_TOASTER,
            ...(!sharingGrantPolicy(loaded).disabled && {
              action: {
                label: "Undo",
                onClick: () => {
                  // Undo must not overwrite a newer role, owner grant or inherited permission.
                  if (current.current?.people.some((entry) => entry.webId === person.webId)) return;
                  if (!sharingGrantPolicy(current.current).allowsPerson(undefined, previousRole))
                    return;
                  void act(
                    person.webId,
                    (signal) =>
                      adapter.setPerson(url, person.webId, previousRole, {
                        ...(person.expires ? { expires: person.expires } : {}),
                        signal,
                      }),
                    undefined,
                    undefined,
                    undefined,
                    () => inside.regained(person.webId, person.name ?? person.webId),
                  );
                },
              },
            }),
          }),
        );
      },
      undefined,
      {
        agent: { type: "webid", id: person.webId },
        name: person.name ?? person.webId,
      },
    );
  }
  // "Add" pressed while an account is still being looked up: it goes ahead once every account is
  // found, and otherwise stops at the warning, so the person decides with it in view.
  const [adding, setAdding] = useState(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the look-ups settle.
  useEffect(() => {
    if (!adding || accounts.checking) return;
    setAdding(false);
    if (selected.length && !accounts.missing.length) void add();
  }, [adding, accounts.checking]);
  async function add() {
    if (sharingGrantPolicy(current.current).disabled) return;
    const newRole = roles.includes(role) ? role : "viewer";
    let expires: Date | undefined;
    try {
      expires = caps.grantExpiry ? grantExpires(duration, custom, new Date()) : undefined;
    } catch {
      setError("Choose a future end date");
      return;
    }
    const epoch = generation.current;
    const active = () => alive.current && generation.current === epoch;
    const added: string[] = [];
    await act(
      "add",
      async (signal) => {
        for (const person of selected) {
          // A timed-out or closed add stops before the next person.
          signal.throwIfAborted();
          // Adding a contact never changes an existing person's role implicitly.
          if (current.current?.people.some((entry) => entry.webId === person.webId))
            throw new Error("Already shared");
          await adapter.setPerson(url, person.webId, newRole, {
            ...(expires ? { expires } : {}),
            ...(caps.grantPurpose && purpose.trim() ? { purpose: purpose.trim() } : {}),
            signal,
          });
          added.push(person.webId);
          inside.regained(person.webId, person.displayName ?? person.webId);
          if (active())
            setSelected((before) => before.filter((entry) => entry.webId !== person.webId));
        }
      },
      () => {
        if (added.length) onPeopleAdded?.(added.length);
        if (notify && caps.notifyAgents && adapter.notify)
          void adapter.notify(url, added, message || undefined).catch(() => {
            if (active())
              setError(
                "Access was saved, but people couldn't be notified. Try notifying them separately.",
              );
          });
      },
      () => added.length > 0,
    );
  }
  return (
    <>
      {/* Plain containers: a <header>/<footer> here is a second banner/contentinfo landmark,
          and the page's own stays exposed while the modal is open (aria-hidden keeps any
          ancestor of an aria-live region, such as the topbar's save status). */}
      <div className={styles.header} ref={header}>
        {app ? (
          <AppIcon app={app} size={32} decorative />
        ) : (
          <FileTypeIcon
            name={name}
            contentType={kind === "folder" ? "folder" : kind === "document" ? "pd:document" : ""}
          />
        )}
        <div>
          <Title>Share {name}</Title>
          <Description>
            {state ? shareSubtitle(state) : error ? "Sharing unavailable" : "Loading sharing…"}
          </Description>
        </div>
      </div>
      {(error || warning) && <p role="alert">{error || warning}</p>}
      <InsideNotices
        entries={inside.entries}
        onContinue={(walk, before) => void inside.start(walk, before)}
      />
      {state?.behind && adapter.matchAccess && (
        <div className={styles.section} data-share-row="behind">
          <p role="status">
            {behind.map((person) => person.name ?? shortWebId(person.webId)).join(", ")}{" "}
            {behind.length === 1 ? "has" : "have"} less access to {state.behind.resource} than shown
            here. It may have been changed in another app.
          </p>
          <Button
            variant="outline"
            disabled={grantsDisabled}
            onClick={() => {
              const people = behind.map((person) => person.webId);
              void act("behind", async () => adapter.matchAccess?.(url, people));
            }}
          >
            Give the access shown
          </Button>
        </div>
      )}
      {state?.pendingAccess && (
        <p className="text-sm text-muted-foreground" role="status">
          Updating access…
        </p>
      )}
      {!state ? (
        error ? (
          <Button variant="outline" onClick={() => setAttempt((value) => value + 1)}>
            Retry
          </Button>
        ) : (
          <LoadingSkeleton preset="list" />
        )
      ) : (
        <>
          {!online || state.readOnly === "offline" ? (
            <p role="status">Reconnect to change sharing</p>
          ) : (
            (state.readOnly === "forbidden" || !state.canManage) && (
              <p role="status">You can't change who has access to this</p>
            )
          )}
          {online &&
            state.readOnly === "forbidden" &&
            caps.accessRequests &&
            adapter.requestAccess && (
              // §6: someone who can't change sharing can ask the owner for (more) access.
              <RequestAccess url={url} adapter={adapter} caps={caps} />
            )}
          {state.grantDisabledReason && <p role="status">{state.grantDisabledReason}</p>}
          <section aria-label="Add people" className={styles.section} data-share-row="add">
            <fieldset disabled={grantsDisabled} className={styles.section}>
              <legend className="sr-only">Add people</legend>
              <ContactPicker
                contacts={contacts}
                except={state.people.map((person) => person.webId)}
                value={selected}
                onChange={(people) => {
                  setAdding(false);
                  setSelected(people);
                }}
                query={query}
                onQueryChange={setQuery}
                useProfile={useProfile ?? accounts.profile}
              />
              {accounts.missing.length > 0 && (
                <div role="alert" className={styles.unknown}>
                  <p>Couldn't find an account at:</p>
                  <ul>
                    {accounts.missing.map((webId) => (
                      <li key={webId}>{webId}</li>
                    ))}
                  </ul>
                  <p>
                    Check the address with the person before you add it. If it's wrong, they won't
                    get access, and someone else might.
                  </p>
                </div>
              )}
              <RoleSelect
                label="New person's role"
                value={roles.includes(role) ? role : "viewer"}
                roles={roles}
                onChange={setRole}
                disabled={grantsDisabled}
              />
              {caps.notifyAgents && (
                <>
                  <label className={styles.check}>
                    <input
                      type="checkbox"
                      checked={notify}
                      onChange={(event) => setNotify(event.target.checked)}
                    />
                    Notify people
                  </label>
                  {notify && (
                    <>
                      <Label htmlFor={`${id}-message`}>Message</Label>
                      <Input
                        id={`${id}-message`}
                        value={message}
                        onChange={(event) => setMessage(event.target.value)}
                      />
                    </>
                  )}
                </>
              )}
              <RequiresOnline>
                <Button
                  disabled={grantsDisabled || !selected.length}
                  onClick={() => (accounts.checking ? setAdding(true) : void add())}
                >
                  {accounts.missing.length ? "Add anyway" : "Add"}
                </Button>
              </RequiresOnline>
              {adding && <span role="status">Checking the account…</span>}
              {saving === "add" && <span role="status">Saving access…</span>}
            </fieldset>
          </section>
          <section className={styles.section} aria-label="People with access">
            <h2 tabIndex={-1} data-share-people-heading="">
              People with access
            </h2>
            <ul className={styles.people}>
              {state.people
                .map(named)
                .sort((a, b) => Number(b.role === "owner") - Number(a.role === "owner"))
                .map((person) => (
                  <li
                    key={person.webId}
                    className={styles.person}
                    data-share-row={person.webId}
                    aria-label={
                      person.webId === selfWebId
                        ? `${person.name ?? person.webId} (you)`
                        : (person.name ?? person.webId)
                    }
                  >
                    <Avatar>
                      <AvatarImage src={person.photoUrl} alt="" />
                      <AvatarFallback>
                        {(person.name ?? person.webId).slice(0, 1).toUpperCase()}
                      </AvatarFallback>
                    </Avatar>
                    <div className={styles.identity}>
                      <strong title={person.webId}>
                        {person.name ?? person.webId}
                        {person.webId === selfWebId && " (you)"}
                      </strong>
                      {/* 02 §6: every named row has a secondary line so two people with the
                          same name stay distinguishable (also for keyboard users): the full
                          Account ID when "Show Account IDs in lists" (02 §9) is on, else its
                          short address. A row without a name already shows its Account ID as the name. */}
                      {person.name && (
                        <span className={styles.account}>
                          {accountIds
                            ? `Account ID: ${person.webId}`
                            : accountAddress(person.webId)}
                        </span>
                      )}
                      {person.inherited && (
                        <a href={person.inherited.from} rel="noopener noreferrer">
                          Inherited from {person.inherited.fromName}
                        </a>
                      )}
                      {person.expires && (
                        <Badge variant="secondary">
                          Expires{" "}
                          {new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(
                            person.expires,
                          )}
                        </Badge>
                      )}
                      {person.role !== "owner" && !person.inherited && caps.grantExpiry && (
                        <label htmlFor={`${id}-expiry-${person.webId}`}>
                          Access ends on
                          <Input
                            type="date"
                            id={`${id}-expiry-${person.webId}`}
                            aria-label={`Access ends for ${person.name ?? person.webId}`}
                            // Uncontrolled and committed on blur: typing a date must not
                            // save each keystroke (a second save while busy is dropped), and
                            // clearing the field never silently makes the grant permanent.
                            // Remount after every attempt so a failed save shows the stored date.
                            key={`${person.expires?.getTime() ?? "none"}:${expiryRevision}`}
                            defaultValue={
                              person.expires
                                ? `${person.expires.getFullYear()}-${String(person.expires.getMonth() + 1).padStart(2, "0")}-${String(person.expires.getDate()).padStart(2, "0")}`
                                : ""
                            }
                            disabled={grantsDisabled}
                            onBlur={(event) => {
                              if (sharingGrantPolicy(current.current).disabled) return;
                              const value = event.target.value;
                              const remount = () => setExpiryRevision((value) => value + 1);
                              if (value === event.target.defaultValue) return;
                              // A cleared field shows the stored date again; removing the end
                              // date is the explicit "Remove end date" action.
                              if (!value) return remount();
                              try {
                                const expires = grantExpires("custom", value, new Date());
                                if (!expires) return remount();
                                void act(person.webId, (signal) =>
                                  adapter.setPerson(url, person.webId, person.role as ShareRole, {
                                    expires,
                                    signal,
                                  }),
                                ).finally(remount);
                              } catch {
                                setError("Choose a future end date");
                                remount();
                              }
                            }}
                          />
                        </label>
                      )}
                      {person.role !== "owner" &&
                        !person.inherited &&
                        caps.grantExpiry &&
                        person.expires && (
                          <Button
                            variant="link"
                            disabled={grantsDisabled}
                            onClick={() =>
                              void act(
                                person.webId,
                                async (signal) => {
                                  if (sharingGrantPolicy(current.current).disabled) return;
                                  await adapter.setPerson(
                                    url,
                                    person.webId,
                                    person.role as ShareRole,
                                    { signal },
                                  );
                                },
                                // On success this button unmounts and the dialog's focus trap
                                // would park focus on the dialog: keep focus in the row.
                                () => setFocusAfterSave(`${id}-expiry-${person.webId}`),
                              )
                            }
                          >
                            Remove end date
                            <span className="suite-sr-only">
                              {" "}
                              for {person.name ?? person.webId}
                            </span>
                          </Button>
                        )}
                    </div>
                    {person.role === "owner" ? (
                      <span>Owner</span>
                    ) : (
                      <RoleSelect
                        label={`Role for ${person.name ?? person.webId}`}
                        value={person.role}
                        roles={roles}
                        options={grants.roleOptions(person.role)}
                        disabled={disabled || !!person.inherited}
                        onChange={(next) => {
                          const latest = current.current?.people.find(
                            (entry) => entry.webId === person.webId,
                          );
                          if (
                            roles.includes(next) &&
                            sharingGrantPolicy(current.current).allowsPerson(latest?.role, next)
                          ) {
                            const name = person.name ?? person.webId;
                            const lower =
                              person.role !== "owner" &&
                              shareRoleRank[next] < shareRoleRank[person.role];
                            void act(
                              person.webId,
                              (signal) =>
                                adapter.setPerson(url, person.webId, next, {
                                  ...(person.expires ? { expires: person.expires } : {}),
                                  signal,
                                }),
                              undefined,
                              undefined,
                              lower
                                ? { agent: { type: "webid", id: person.webId }, name, role: next }
                                : undefined,
                              lower ? undefined : () => inside.regained(person.webId, name),
                            );
                          }
                        }}
                        {...(person.inherited ? {} : { onRemove: () => remove(person) })}
                      />
                    )}
                    {saving === person.webId && <span role="status">Saving access…</span>}
                  </li>
                ))}
            </ul>
          </section>
          {groupSession && (!groupsRemoveOnly || !!state.groups?.length) && (
            <GroupSharing
              session={groupSession}
              url={url}
              targets={groupTargets}
              removeOnly={groupsRemoveOnly}
              disabled={disabled}
              hold={guard.acquire}
              onShared={(group) => inside.regained(group.id, group.name)}
              onRemoved={(group, unclear) => {
                const folders = groupTargets ?? [url];
                if (!folders.some((target) => target.endsWith("/"))) return;
                const walk = {
                  key: group.id,
                  name: group.name,
                  run: (options: InsideOptions) =>
                    clearInside(folders, { type: "group", id: group.id }, groupSession, options),
                };
                if (unclear) inside.unclear(walk);
                else void inside.start(walk);
              }}
              onSaved={() => {
                saved.current?.({ url, change: "group" });
                setAnnouncement("Saved");
                setAttempt((value) => value + 1);
              }}
            />
          )}
          <section className={styles.section} aria-label="General access" data-share-row="general">
            <Label htmlFor={`${id}-general`}>General access</Label>
            <Select
              value={state.general.mode}
              disabled={disabled}
              onValueChange={(mode) => {
                const option = generalAccessOptions(caps).find((entry) => entry.value === mode);
                if (
                  option &&
                  !option.disabled &&
                  current.current &&
                  sharingGrantPolicy(current.current).allowsGeneral(current.current.general, {
                    mode: option.value,
                  })
                ) {
                  const restrict = option.value === "restricted";
                  void act(
                    "general",
                    (signal) =>
                      adapter.setGeneral(
                        url,
                        {
                          mode: option.value,
                          ...(option.value === "restricted" ? {} : { role: "viewer" as const }),
                        },
                        { signal },
                      ),
                    undefined,
                    undefined,
                    restrict ? { agent: { type: "public" }, name: LINK_NAME } : undefined,
                    restrict ? undefined : () => inside.regained("public", LINK_NAME),
                  );
                }
              }}
            >
              <SelectTrigger id={`${id}-general`}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {/* A disabled option says why in the note under the field: a tooltip
                    wrapper inside the listbox breaks its required-children structure. */}
                {generalAccessOptions(caps).map((option) => (
                  <SelectItem
                    key={option.value}
                    value={option.value}
                    disabled={
                      option.disabled ||
                      !grants.allowsGeneral(state.general, { mode: option.value })
                    }
                  >
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {generalAccessOptions(caps).some((option) => option.disabled) && (
              <p className="text-sm text-muted-foreground" id={`${id}-general-note`}>
                Link sharing isn't available on this storage.
              </p>
            )}
            {state.general.mode !== "restricted" && (
              <RoleSelect
                label="General access role"
                roles={roles.filter(
                  (entry) =>
                    entry !== "manager" &&
                    (entry !== "commenter" || adapter.supportsGeneralCommenter !== false),
                )}
                value={state.general.role ?? "viewer"}
                options={grants.roleOptions(state.general.role ?? "viewer")}
                disabled={disabled || !generalAllowed}
                onChange={(next) => {
                  if (
                    next !== "manager" &&
                    generalAllowed &&
                    roles.includes(next) &&
                    current.current &&
                    sharingGrantPolicy(current.current).allowsGeneral(current.current.general, {
                      ...state.general,
                      role: next,
                    })
                  ) {
                    // No role reads as Viewer, the lowest: nothing is below it (rank undefined).
                    const lower =
                      shareRoleRank[next] < shareRoleRank[state.general.role as ShareRole];
                    void act(
                      "general",
                      (signal) =>
                        adapter.setGeneral(url, { ...state.general, role: next }, { signal }),
                      undefined,
                      undefined,
                      lower
                        ? { agent: { type: "public" }, name: LINK_NAME, role: next }
                        : undefined,
                      lower ? undefined : () => inside.regained("public", LINK_NAME),
                    );
                  }
                }}
              />
            )}
            {saving === "general" && <span role="status">Saving general access…</span>}
          </section>
          <DurationChips
            value={duration}
            onChange={setDuration}
            customDate={custom}
            onCustomDateChange={setCustom}
            {...(!caps.grantExpiry
              ? { disabled: true, reason: "Not available on this storage" }
              : grantsDisabled
                ? { disabled: true, reason: "Reconnect or ask the owner to change sharing" }
                : {})}
          />
          {!caps.grantExpiry && <a href="/settings/storage">Learn what your storage supports</a>}
          {caps.grantPurpose && (
            <div className={styles.section}>
              <Label htmlFor={`${id}-purpose`}>What is this for?</Label>
              <Input
                id={`${id}-purpose`}
                value={purpose}
                onChange={(event) => setPurpose(event.target.value)}
                disabled={grantsDisabled}
              />
            </div>
          )}
        </>
      )}
      {notice && <div className="text-sm text-muted-foreground">{notice}</div>}
      {additionalAction && (
        <Button
          disabled={grantsDisabled}
          data-share-row="additional"
          onClick={() => {
            if (!sharingGrantPolicy(current.current).disabled)
              void act("additional", additionalAction.run);
          }}
        >
          {additionalAction.label}
        </Button>
      )}
      <div className={styles.footer}>
        <Button
          variant="outline"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(suiteHref);
              if (alive.current) setCopied(true);
            } catch {
              if (alive.current) setError("Couldn't copy the link. Try again.");
            }
          }}
        >
          Copy link
        </Button>
        <span role="status">{copied ? "Link copied" : ""}</span>
        <span role="status" className="suite-sr-only">
          {announcement}
        </span>
        {/* A save in flight must finish (or fail) before the dialog can close. */}
        <Button disabled={!!saving || blocked} onClick={() => onOpenChange(false)}>
          Done
        </Button>
      </div>
      {/* The dialog's own region, inside the modal: the page's region is inert while it is
          open, so an Undo there could not be reached. Its own label keeps the two
          regions distinguishable. */}
      <Toaster id={SHARE_TOASTER} containerAriaLabel="Sharing notifications" />
    </>
  );
}

/**
 * The Account ID without its scheme or usual profile path. Anyone can choose any name, and many
 * people can share a host, so the host alone would not say whose account this is.
 */
function accountAddress(webId: string): string {
  try {
    const { host, pathname } = new URL(webId);
    return host + pathname.replace(/(\/profile\/card|\/profile)?\/?$/, "");
  } catch {
    return webId;
  }
}
