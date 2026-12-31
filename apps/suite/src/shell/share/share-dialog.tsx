// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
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
  AlertDialogHeader,
  AlertDialogTitle,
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
  PeoplePicker,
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
import {
  lazy,
  type ReactNode,
  Suspense,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { emailAppLink } from "@/apps/mail/lib/client/handoff";
import { useDiscardQuestion } from "@/components/discard-question";
import { shortWebId } from "@/lib/profile/display-name";
import { canTell, MESSAGE_LIMIT, tellShared } from "@/lib/shared/tell";
import { useDateFormat } from "@/lib/use-date-format";
import { refusalMessage } from "@/lib/wac-view";
import type { GroupsSession } from "../groups/client";
import {
  type GroupChangeHandler,
  type GroupPart,
  GroupSharing,
  type GroupSharingHandle,
} from "../groups/group-sharing";
import {
  generalAccessNote,
  generalAccessOptions,
  grantExpires,
  shareRoleOptions,
  shareRoleRank,
  shareSubtitle,
  unavailableSharing,
} from "../lib/share-options";
import { useDisplayPreferences } from "../settings/display";
import { RequiresOnline, useNeedsConnection } from "../sync/requires-online";
import {
  bounded,
  SAVE_RELOAD_TIMEOUT_MS,
  SAVE_WRITE_TIMEOUT_MS,
  ShareTimeoutError,
} from "./bounded";
import { inheritedFrom } from "./inherited";
import { clearInside, type InsideOptions } from "./inside-access";
import { MissingAccounts } from "./missing-accounts";
import { RequestAccess } from "./request-access";
import { RoleChoice } from "./role-choice";
import styles from "./share.module.css";
import { useShareContacts, useShareNames, useShareSession } from "./share-people";
import { addressOf, typedRecipient } from "./typed-recipient";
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

const NoticesOffer = lazy(() =>
  import("./notices-offer").then(({ NoticesOffer }) => ({ default: NoticesOffer })),
);

export interface ShareDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  url: string;
  name: string;
  kind: ShareKind;
  adapter: SharingAdapter;
  /** A stable account session for an app that replaces its adapter to reload an uncertain write. */
  invitationSession?: object;
  caps: ShareCapabilities;
  suiteHref: string;
  /** Offered instead of the account's own contacts, which the dialog loads when it opens. */
  contacts?: SharingPerson[];
  groupSession?: GroupsSession | undefined;
  groupTargets?: string[] | undefined;
  groupPart?: GroupPart | undefined;
  changeGroup?: GroupChangeHandler | undefined;
  /** AUTHORED-BY Claude Opus 5.6: list groups with access for removal, without adding any. */
  groupsRemoveOnly?: boolean;
  notice?: ReactNode;
  /** An app can also change who can open related items. Keep the choice next to the
   * people controls, and use the same save guard and read-back for a partial retry. */
  peopleScope?:
    | {
        disabled: boolean;
        /** Confirm before making these documents publicly readable or editable. */
        publicDocuments?: number;
        render: (
          busy: boolean,
          retry: (work: (signal: AbortSignal) => Promise<void>) => void,
        ) => ReactNode;
      }
    | undefined;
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
  /** The WebID whose row reads "(you)"; the signed-in account when left out. */
  selfWebId?: string;
  /** AUTHORED-BY Claude Opus 5.5: narrow the roles offered, e.g. view-only for an auditor. */
  roles?: readonly ShareRole[];
  /** AUTHORED-BY Claude Opus 5.6: asked before general access is restricted, `keep` first. */
  restrictWarning?: { title: string; description: string; keep: string; close: string };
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
/** How long an address stays on screen before Share takes a press as "yes, that person". */
export const READ_ADDRESS_MS = 1000;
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

/** Leave the recipients to the person sharing. Never offer an email missing its link. */
function emailLink(name: string, text: string) {
  const subject = [...name.trim()].slice(0, 80).join("");
  const draft = (subject: string) => emailAppLink({ to: [], cc: [], subject, text });
  const message = draft(subject);
  if (!message.paste.length) return message.href;
  const short = draft("");
  return short.paste.length ? undefined : short.href;
}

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
const phoneScreen = () => globalThis.matchMedia?.("(max-width: 767px)").matches === true;

export function ShareDialog(props: ShareDialogProps) {
  // Preserve an unsent invitation through a recovery read, never between
  // accounts. Apps without a session identity reset when the adapter changes.
  const owner = props.invitationSession ?? props.adapter;
  const [session, setSession] = useState({ owner, serial: 0 });
  if (session.owner !== owner) setSession({ owner, serial: session.serial + 1 });
  // Pick the root before it can mount or register with Back. Keep it throughout
  // this opening, including rotation and closing, so the form and focus survive.
  const [layout, setLayout] = useState(() => ({
    open: props.open,
    mobile: props.open && phoneScreen(),
  }));
  const mobile = props.open && !layout.open ? phoneScreen() : layout.mobile;
  if (layout.open !== props.open) setLayout({ open: props.open, mobile });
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
  /** Whoever is chosen and has no access yet: closing now would leave them without it. */
  const [unshared, setUnshared] = useState("");
  const discard = useDiscardQuestion(!!unshared, unshared, () => props.onOpenChange(false));
  const onOpenChange = (next: boolean) => {
    if (next) return props.onOpenChange(next);
    if (!guard.busy()) discard.close();
  };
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
          onOpenAutoFocus={(event) => {
            // Its first control would be "Copy link" at the bottom, while access is loading.
            event.preventDefault();
            (event.currentTarget as HTMLElement)
              .querySelector<HTMLElement>("[data-share-title]")
              ?.focus();
          }}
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
              onUnshared={setUnshared}
            />
          )}
          {props.open && discard.question}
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
  contacts: suppliedContacts,
  groupSession,
  groupTargets,
  groupPart,
  changeGroup,
  groupsRemoveOnly = false,
  useProfile,
  mobile,
  notice,
  peopleScope,
  additionalAction,
  onSaved,
  selfWebId: suppliedSelf,
  roles: allowedRoles,
  restrictWarning,
  guard,
  blocked,
  onUnshared,
}: ShareDialogProps & {
  mobile: boolean;
  guard: SaveGuard;
  blocked: boolean;
  onUnshared: (names: string) => void;
}) {
  const id = useId();
  const { formatDay } = useDateFormat();
  const session = useShareSession();
  const selfWebId = suppliedSelf ?? session?.webId;
  const contacts = useShareContacts(session, suppliedContacts);
  const [groups, setGroups] = useState<SharingPerson[]>([]);
  // Every group seen while the dialog is open. A picked group leaves `groups` while the list
  // reloads or once it has access, and must still never be shared with as a person.
  const [groupIds, setGroupIds] = useState<ReadonlySet<string>>(new Set());
  const [sharedGroups, setSharedGroups] = useState<readonly SharingPerson[]>([]);
  const groupSharing = useRef<GroupSharingHandle>(null);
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
  const [queryError, setQueryError] = useState("");
  const [selected, setSelected] = useState<SharingPerson[]>([]);
  const [role, setRole] = useState<ShareRole>("viewer");
  const [notify, setNotify] = useState(true);
  /** An app with its own notices sends them; for the others, the dialog does. */
  const tells = caps.notifyAgents && (!!adapter.notify || canTell(session));
  /** People who were given access but could not be told about it. */
  const [untold, setUntold] = useState<readonly string[]>([]);
  /** People who were given access without a notice about it, as nobody was asked to send one. */
  const [quiet, setQuiet] = useState<readonly string[]>([]);
  /** An app's own notices failed. Apart from `error`, which goes when the list loads again. */
  const [noticesFailed, setNoticesFailed] = useState(false);
  /** Who a typed name turned out to be: shown for a check before anything is shared. */
  const [found, setFound] = useState("");
  const foundAt = useRef(Number.POSITIVE_INFINITY);
  const [message, setMessage] = useState("");
  const [purpose, setPurpose] = useState("");
  const [duration, setDuration] = useState<SharingDuration>("until-revoked");
  const [custom, setCustom] = useState("");
  const [saving, setSaving] = useState("");
  const [expiryRevision, setExpiryRevision] = useState(0);
  const [copied, setCopied] = useState(false);
  const [asking, setAsking] = useState(false);
  const [publishing, setPublishing] = useState<SharingState["general"]>();
  const inside = useInsideAccess(session?.active);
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
  // On to the box for people once it can be used, unless the person has moved. Not on a phone,
  // where it would bring up the keyboard.
  const loaded = !!state;
  const addInput = () =>
    header.current
      ?.closest('[role="dialog"]')
      ?.querySelector<HTMLElement>('[data-share-row="add"] input:not(:disabled)');
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs once the access has loaded.
  useEffect(() => {
    if (!loaded || mobile) return;
    if (!document.activeElement?.matches("[data-share-title]")) return;
    addInput()?.focus({ preventScroll: true });
  }, [loaded]);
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
    // Without scrolling: someone may be pressing another button, which must not move away.
    candidate?.focus({ preventScroll: true });
  }, [settled, saving]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: A retry explicitly reloads the same resource.
  useEffect(() => {
    alive.current = true;
    generation.current += 1;
    setAnnouncement("");
    setSaving("");
    const controller = new AbortController();
    setState(undefined);
    setError("");
    void adapter.load(url, controller.signal).then(
      (loaded) => {
        if (controller.signal.aborted) return;
        setState(loaded);
        // A lost response may have added some recipients. Keep the others
        // and the person's message for retrying the same invitation.
        const shared = new Set(loaded.people.map(({ webId }) => addressOf(webId)));
        setSelected((before) => before.filter(({ webId }) => !shared.has(addressOf(webId))));
      },
      (cause) => {
        if (controller.signal.aborted) return;
        setError(
          refusalMessage(cause) ??
            (cause instanceof ShareError &&
            (cause.code === "forbidden" || cause.code === "unsupported")
              ? cause.message
              : "Can't load sharing. Try again."),
        );
      },
    );
    return () => {
      alive.current = false;
      controller.abort();
      for (const toastId of toasts.current) toast.dismiss(toastId);
    };
  }, [adapter, url, attempt]);
  const nameOf = useShareNames(
    session,
    [
      ...(state?.people ?? []).filter((person) => !person.name).map((person) => person.webId),
      ...untold,
    ],
    contacts.people,
  );
  // Everyone by name; a row falls back to the address only when no name is known.
  const people = (state?.people ?? []).map((person): SharePerson => {
    const name = person.name ?? nameOf(person.webId);
    return name ? { ...person, name } : person;
  });
  const recipients = [
    ...contacts.people.filter(
      (person) => !people.some((existing) => addressOf(existing.webId) === addressOf(person.webId)),
    ),
    ...groups,
  ];
  const isGroup = (person: SharingPerson) => groupIds.has(addressOf(person.webId));
  const groupsRoot = groupSession?.storageUrl && new URL("groups/", groupSession.storageUrl).href;
  /** This pod can't share with groups: the dialog doesn't mention them. */
  const [groupsUnsupported, setGroupsUnsupported] = useState(false);
  const onGroups = useCallback((choices: SharingPerson[], shared: SharingPerson[]) => {
    setGroups(choices);
    setSharedGroups(shared);
    setGroupIds(
      (before) =>
        new Set([...before, ...[...choices, ...shared].map((group) => addressOf(group.webId))]),
    );
    // What a partly failed save did share is done; the rest stays picked for another try.
    setSelected((before) =>
      before.filter((person) => !shared.some((group) => group.webId === person.webId)),
    );
  }, []);
  const toCheck = query.trim() ? undefined : selected.find((person) => person.webId === found);
  useEffect(() => {
    // Count time from when the resolved address is on screen.
    foundAt.current = toCheck?.webId ? performance.now() : Number.POSITIVE_INFINITY;
  }, [toCheck?.webId]);
  const wanted = query.trim().toLowerCase();
  const unaddressed = wanted
    ? contacts.unaddressed.find((name) => name.toLowerCase().includes(wanted))
    : undefined;
  // Whoever the viewer already knows needs no warning, and a group has no profile.
  const accounts = useAccountCheck(
    selected.filter((person) => !isGroup(person)).map((person) => person.webId),
    new Set(contacts.people.map((person) => person.webId)),
  );
  const behind = people.filter((person) => state?.behind?.people.includes(person.webId));
  const readOnly = !online || state?.readOnly || !state?.canManage;
  const disabled = !!readOnly || !!saving || blocked || !!peopleScope?.disabled;
  const grants = sharingGrantPolicy(state);
  const grantsDisabled = disabled || grants.disabled;
  const warning =
    state?.updateWarning || (state?.warning ? new ShareError(state.warning).message : "");
  const roles = shareRoleOptions(kind, caps, !!state?.canManage, adapter.supportsCommenter).filter(
    (entry) => !allowedRoles || allowedRoles.includes(entry),
  );
  const canAddGroups = !!groupSession && !groupsRemoveOnly && !groupsUnsupported;
  // A group can hold only these two roles; the one role choice narrows while a group is picked.
  const groupRoles = roles.filter((entry) => entry === "viewer" || entry === "editor");
  const addRoles = selected.some(isGroup) ? groupRoles : roles;
  const generalAllowed = generalAccessOptions(caps).some(
    (option) => option.value === state?.general.mode && !option.disabled,
  );
  const unavailable = unavailableSharing(caps);
  const mayShare = !!state?.canManage && !state.readOnly;
  /** Someone is chosen, or typed, who has no access yet: the main button gives it. */
  const pending = mayShare && (selected.length > 0 || !!query.trim());
  const remind = noticesFailed || untold.length > 0 || quiet.length > 0;
  const email = remind && emailLink(name, suiteHref);
  const namesOf = (webIds: readonly string[], known: readonly SharingPerson[] = []) =>
    new Intl.ListFormat("en").format(
      webIds.map(
        (webId) =>
          people.find((person) => person.webId === webId)?.name ??
          known.find((person) => person.webId === webId)?.displayName ??
          nameOf(webId) ??
          shortWebId(webId),
      ),
    );
  const names = namesOf(
    selected.map((person) => person.webId),
    selected,
  );
  const unshared = names
    ? `Close without sharing with ${names}?`
    : query.trim() || message.trim() || purpose.trim()
      ? "Discard the text you entered?"
      : "";
  useEffect(() => {
    onUnshared(unshared);
    return () => onUnshared("");
  }, [onUnshared, unshared]);
  /** An Undo pressed while another change is being saved, or the list loads again, waits. */
  const waiting = useRef<(() => void)[]>([]);
  function undo(run: () => void) {
    if (guard.busy() || !current.current) waiting.current.push(run);
    else run();
  }
  useEffect(() => {
    if (saving || blocked || !loaded) return;
    while (!guard.busy() && waiting.current.length) waiting.current.shift()?.();
  }, [saving, blocked, loaded, guard]);
  const app = openingApp(suiteHref);
  const Title = mobile ? SheetTitle : DialogTitle;
  const Description = mobile ? SheetDescription : DialogDescription;

  async function act(
    row: string,
    write: (signal: AbortSignal) => Promise<void>,
    /** What to announce once it is saved, when "Saved" says too little. */
    success?: (loaded: SharingState) => string | undefined,
    /** For writes that change several grants: whether any of them landed before a failure. */
    partial?: () => boolean,
    /** A write that only takes access away: closing the dialog does not cancel it. */
    narrowing?: Narrowing,
    /** Runs once the write is saved, whether or not the reload that follows works. */
    landed?: () => void,
  ) {
    if (
      guard.busy() ||
      peopleScope?.disabled ||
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
    setNoticesFailed(false);
    setUntold([]);
    setQuiet([]);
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
      setAnnouncement(success?.(loaded) ?? "Saved");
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
        (!wrote && refusalMessage(cause)) ||
          (cause instanceof ShareError
            ? cause.message
            : unknown
              ? "Saving is taking too long. Check who has access before trying again."
              : wrote
                ? "Access was saved, but the latest sharing couldn't be loaded. Try again."
                : "Couldn't change sharing. Try again."),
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
        // Restoring the folder role on every related item could grant new access. Those
        // roles need an explicit choice, and a person may still have link or group access.
        if (loaded.people.some((entry) => entry.webId === person.webId))
          return "This person still has access. Check sharing again.";
        const name = person.name ?? person.webId;
        if (peopleScope) return `Removed ${name} from the folder’s people list.`;
        const message =
          loaded.general.mode !== "restricted" || loaded.groups?.length
            ? `Removed ${name} from the people list. Access through a link or group may still apply.`
            : `Removed access for ${name}`;
        toasts.current.push(
          toast(message, {
            duration: 8000,
            toasterId: SHARE_TOASTER,
            ...(!sharingGrantPolicy(loaded).disabled && {
              action: {
                label: "Undo",
                onClick: () =>
                  undo(() => {
                    // Undo must not overwrite a newer role, owner grant or inherited permission.
                    if (current.current?.people.some((entry) => entry.webId === person.webId))
                      return;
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
                  }),
              },
            }),
          }),
        );
        return undefined;
      },
      undefined,
      {
        agent: { type: "webid", id: person.webId },
        name: person.name ?? person.webId,
      },
    );
  }
  function changeGeneral(next: SharingState["general"], undone = false, agreed = false) {
    const before = current.current?.general;
    if (!before || !sharingGrantPolicy(current.current).allowsGeneral(before, next)) return;
    const restrict = next.mode === "restricted";
    if (restrict && restrictWarning && !agreed) {
      setAsking(true);
      return;
    }
    if (
      !agreed &&
      next.mode === "link" &&
      peopleScope?.publicDocuments &&
      (before.mode !== "link" || (next.role === "editor" && before.role !== "editor"))
    ) {
      setPublishing(next);
      return;
    }
    void act(
      "general",
      (signal) => adapter.setGeneral(url, next, { signal }),
      ({ general }) => {
        // It counts at once, as it does in the list of people: say so, with the way back.
        if (peopleScope || undone || general.mode === "restricted" || before.mode !== "restricted")
          return undefined;
        const who = general.mode === "link" ? "Anyone with the link" : "Anyone signed in";
        toasts.current.push(
          toast(`${who} now has access`, {
            duration: 8000,
            toasterId: SHARE_TOASTER,
            action: {
              label: "Undo",
              onClick: () =>
                undo(() => {
                  // Only the choice this message is about.
                  if (current.current?.general.mode === next.mode) changeGeneral(before, true);
                }),
            },
          }),
        );
        return undefined;
      },
      undefined,
      restrict ? { agent: { type: "public" }, name: LINK_NAME } : undefined,
      restrict ? undefined : () => inside.regained("public", LINK_NAME),
    );
  }
  // "Share" pressed while an account is still being looked up: it goes ahead once every account is
  // found, and otherwise stops at the warning, so the person decides with it in view.
  const [adding, setAdding] = useState<readonly SharingPerson[]>();
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the look-ups settle.
  useEffect(() => {
    if (!adding || accounts.checking) return;
    setAdding(undefined);
    // Only those chosen when Share was pressed: another may be half typed by now.
    if (!adding.some((person) => accounts.missing.includes(person.webId))) void share(adding);
  }, [adding, accounts.checking]);
  async function add(pressedAt: number, clicks = 1) {
    if (sharingGrantPolicy(current.current).disabled) return;
    // A busy page may deliver a second click or Enter much later than the press.
    // Neither that nor a native double-click confirms a newly shown address.
    if (toCheck) {
      const elapsed = Math.min(pressedAt, performance.now()) - foundAt.current;
      if (clicks > 1 || !(elapsed >= READ_ADDRESS_MS)) return;
    }
    // An address still in the box counts: people press Share straight after typing it. A name does
    // not: names repeat and can be imitated, so its address is shown for a second press.
    let picked = selected;
    setFound("");
    if (query.trim()) {
      const entry = typedRecipient(query, recipients, {
        shared: [
          ...people.map(({ webId, name }) => ({ webId, displayName: name })),
          ...contacts.people.filter((person) => !recipients.includes(person)),
          ...sharedGroups,
        ],
        unaddressed: contacts.unaddressed,
      });
      if ("error" in entry) {
        setQueryError(entry.error);
        return;
      }
      if (contacts.incomplete && !entry.typed) {
        setQueryError("Choose the person you mean from the list.");
        return;
      }
      if (!selected.some((person) => person.webId === entry.person.webId))
        picked = [...selected, entry.person];
      setSelected(picked);
      setQuery("");
      setQueryError("");
      if (!entry.typed) {
        setError("");
        setFound(entry.person.webId);
        return;
      }
    }
    // Groups are listed a moment after the dialog opens, or not at all when that fails.
    const unknownGroup = (person: SharingPerson) =>
      groupsRoot && addressOf(person.webId).startsWith(groupsRoot) && !isGroup(person);
    if (picked.some(unknownGroup)) {
      setError(
        canAddGroups
          ? "That is the address of one of your groups. Remove it, then pick the group from the list."
          : "That is the address of one of your groups, and this can't be shared with a group here.",
      );
      return;
    }
    // An address is looked up before it is given access: once found, the add goes ahead.
    if (picked !== selected || accounts.checking) {
      setAdding(picked);
      return;
    }
    // Typed again after it wasn't found: the warning still asks for "Share anyway".
    if (query.trim() && accounts.missing.length) return;
    await share(picked);
  }
  async function share(picked: readonly SharingPerson[]) {
    if (sharingGrantPolicy(current.current).disabled) return;
    const pickedGroups = picked.filter(isGroup);
    const pickedPeople = picked.filter((person) => !isGroup(person));
    if (pickedGroups.length && caps.grantExpiry && duration !== "until-revoked") {
      setError("Access for a group can't have an end date. Add the group separately.");
      return;
    }
    // The role shown, never a wider one chosen before a group was picked.
    const newRole = (pickedGroups.length ? groupRoles : roles).includes(role) ? role : "viewer";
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
    const told = tells && notify;
    /** Whose access was being saved when the add stopped. */
    const attempt = { webId: "" };
    if (pickedPeople.length) await addPeople();
    // Whoever was given access hears of it, also when the next one failed or the dialog closed.
    tell(added);
    let complete = added.length === pickedPeople.length;
    // Groups are written by their own library, after the people: one save at a time.
    if (pickedGroups.length && complete && active() && !guard.busy()) {
      const grouped = await groupSharing.current?.share(
        pickedGroups.map((group) => addressOf(group.webId)),
        newRole === "editor" ? "editor" : "viewer",
      );
      // Someone added by name and in a group too hears of it once. An app's own notices are for
      // people it lists by name, which a group's members are not.
      tellFromHere((grouped?.members ?? []).filter((member) => !added.includes(member)));
      complete = !!grouped?.complete;
    } else if (pickedGroups.length) complete = false;
    if (alive.current && !told)
      setQuiet([
        ...added,
        ...(complete ? pickedGroups.map((group) => addressOf(group.webId)) : []),
      ]);
    // Written for these people: nobody added later gets it. Those who failed still can.
    if (complete && notify) setMessage((now) => (now === message ? "" : now));
    if (complete && caps.grantPurpose) setPurpose((now) => (now === purpose ? "" : now));
    async function addPeople() {
      await act(
        "add",
        async (signal) => {
          for (const person of pickedPeople) {
            // A timed-out or closed add stops before the next person.
            signal.throwIfAborted();
            // Adding a contact never changes an existing person's role implicitly.
            const address = addressOf(person.webId);
            if (current.current?.people.some((entry) => addressOf(entry.webId) === address))
              throw new Error("Already shared");
            attempt.webId = person.webId;
            await adapter.setPerson(url, person.webId, newRole, {
              ...(expires ? { expires } : {}),
              ...(caps.grantPurpose && purpose.trim() ? { purpose: purpose.trim() } : {}),
              signal,
            });
            attempt.webId = "";
            added.push(person.webId);
            inside.regained(person.webId, person.displayName ?? person.webId);
            if (active())
              setSelected((before) => before.filter((entry) => entry.webId !== person.webId));
          }
        },
        () => {
          if (added.length) onPeopleAdded?.(added.length);
          return added.length ? `Shared with ${namesOf(added, picked)}` : undefined;
        },
        () => added.length > 0,
        undefined,
        () => {
          // On to the new person: back in the box, its list would open over the result.
          const last = added.at(-1);
          if (refocus.current && last) refocus.current.row = last;
        },
      );
      // Access can be saved although its answer was lost: they had none before, so look for it.
      if (attempt.webId) {
        const now = await reloadWithin(adapter, url).catch(() => undefined);
        const person = now?.people.find(
          (entry) => addressOf(entry.webId) === addressOf(attempt.webId),
        );
        if (
          now?.canManage &&
          !now.readOnly &&
          !now.pendingAccess &&
          person?.role === newRole &&
          !person.inherited &&
          person.expires?.getTime() === expires?.getTime()
        ) {
          added.push(attempt.webId);
          if (active())
            setSelected((before) => before.filter((entry) => entry.webId !== attempt.webId));
        }
      }
    }
    function tell(webIds: readonly string[]) {
      if (!adapter.notify) tellFromHere(webIds);
      else if (webIds.length && notify && tells)
        void adapter.notify(url, [...webIds], message || undefined).catch(() => {
          if (alive.current) setNoticesFailed(true);
        });
    }
    function tellFromHere(webIds: readonly string[]) {
      if (!webIds.length || !notify || !tells || !session || !canTell(session)) return;
      void tellShared(session, { url, name, role: newRole, people: webIds, message }).then(
        (missed) => {
          // Not `active()`: saving a group's access reloads the list, for this same item.
          if (alive.current) setUntold((before) => [...new Set([...before, ...missed])]);
        },
      );
    }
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
          <Title tabIndex={-1} data-share-title="" className="outline-none">
            Share {name}
          </Title>
          <Description>
            {/* Save is offered only to make an item's parts match what is shown. */}
            {state
              ? shareSubtitle(state, additionalAction?.label === "Save")
              : error
                ? "Sharing unavailable"
                : "Loading sharing…"}
          </Description>
        </div>
      </div>
      {/* The dialog's own region, inside the modal: the page's region is inert while it is
          open, so an Undo there could not be reached. Its own label keeps the two
          regions distinguishable. Keep it by the title on every screen, clear of the
          link role and the buttons at the bottom. */}
      {/* Leaving a toast gives focus back to where it was before (Sonner). Here that is Close, the
          last control before the toasts, so Tab went round the two and never reached the rest. */}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: Nothing to operate: it follows focus. */}
      <div
        className={styles.toasts}
        onBlur={({ currentTarget, relatedTarget }) => {
          if (relatedTarget instanceof HTMLElement && !currentTarget.contains(relatedTarget))
            relatedTarget.focus();
        }}
      >
        <Toaster
          id={SHARE_TOASTER}
          containerAriaLabel="Sharing notifications"
          position="top-center"
        />
      </div>
      {(error || warning) && <p role="alert">{error || warning}</p>}
      {peopleScope?.render(
        !!readOnly || !!saving || blocked,
        (work) => void act("additional", work),
      )}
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
              <PeoplePicker
                contacts={{
                  people: recipients,
                  state: { kind: "ready" },
                  // A namesake who already has access or has no account is
                  // absent from this list. Ask for an explicit choice then.
                  requireChoice:
                    !!contacts.incomplete ||
                    !!unaddressed ||
                    people.some(({ name }) => name?.toLowerCase().includes(wanted)) ||
                    sharedGroups.some(({ displayName }) =>
                      displayName?.toLowerCase().includes(wanted),
                    ),
                }}
                addButton={false}
                // Keep the initial list closed. When retrying a group search, show its matches.
                openOnFocus={!!changeGroup && !!query.trim()}
                placeholder={canAddGroups ? "Name, group or account ID" : "Name or account ID"}
                help={
                  canAddGroups
                    ? "Search your contacts and groups, or enter an account ID"
                    : "Search your contacts, or enter an account ID"
                }
                value={selected}
                onChange={(people) => {
                  setAdding(undefined);
                  setSelected(people);
                }}
                query={query}
                queryError={queryError}
                onQueryChange={(value) => {
                  setQueryError("");
                  setQuery(value);
                }}
                useProfile={useProfile ?? accounts.profile}
              />
              {toCheck && (
                <p role="status" className="text-sm">
                  Check that this is the right {toCheck.displayName ?? "person"}, then press Share
                  again.
                </p>
              )}
              {unaddressed && (
                <p role="status" className="text-sm text-muted-foreground">
                  {unaddressed} has no account ID in Contacts yet. Add one there to share by name.
                </p>
              )}
              <MissingAccounts webIds={accounts.missing} />
              <RoleChoice
                label="New person's role"
                value={addRoles.includes(role) ? role : "viewer"}
                roles={addRoles}
                onChange={setRole}
                {...(pending ? { onEnter: (pressedAt) => void add(pressedAt) } : {})}
              />
              {tells && (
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
                        maxLength={MESSAGE_LIMIT}
                        placeholder="Optional"
                        onChange={(event) => setMessage(event.target.value)}
                      />
                    </>
                  )}
                </>
              )}
              {caps.grantExpiry && (
                <DurationChips
                  value={duration}
                  onChange={setDuration}
                  customDate={custom}
                  onCustomDateChange={setCustom}
                  {...(grantsDisabled
                    ? { disabled: true, reason: "Reconnect or ask the owner to change sharing" }
                    : {})}
                />
              )}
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
              {pending && !(tells && notify) && (
                <p className="text-sm text-muted-foreground">
                  They aren't told. Send them the link.
                </p>
              )}
              {adding && <span role="status">Checking the account…</span>}
              {saving === "add" && <span role="status">Saving access…</span>}
            </fieldset>
          </section>
        </>
      )}
      {/* Before the list of people, so that Tab reaches Share without passing every one of them.
          The style sheet shows it last. */}
      <div className={styles.footer}>
        {remind && (
          <div className={styles.reminder}>
            {noticesFailed && (
              <p role="alert">
                Access was saved, but people couldn't be notified. Copy the link and send it to
                them.
              </p>
            )}
            {untold.length > 0 && (
              <p role="status">
                {`${namesOf(untold)} can open this, but couldn't be told. Copy the link and send it to them.`}
              </p>
            )}
            {quiet.length > 0 && (
              <p role="status">
                {`${namesOf(quiet, [...contacts.people, ...sharedGroups, ...groups])} can open this, but ${quiet.length === 1 ? "isn't" : "aren't"} told. Send them the link.`}
              </p>
            )}
          </div>
        )}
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
        {email && (
          <Button variant="outline" asChild>
            <a href={email}>Email</a>
          </Button>
        )}
        <span role="status" className={styles.copied}>
          {copied ? "Link copied" : ""}
        </span>
        <span role="status" className="suite-sr-only">
          {announcement}
        </span>
        {/* A save in flight must finish (or fail) before the dialog can close. */}
        {pending ? (
          <RequiresOnline>
            <Button
              key="share"
              disabled={grantsDisabled}
              onClick={(event) => {
                // Closes the box's list, or it would now cover the place that was pressed.
                event.currentTarget.focus();
                void add(event.timeStamp, event.detail);
              }}
              // Focus stays in the box until the click, or its list would close and move this
              // button away from the pointer first.
              onMouseDown={(event) => event.preventDefault()}
              // A held Enter is one press: the next one confirms an address just shown.
              onKeyDown={(event) => {
                if (event.repeat) event.preventDefault();
              }}
            >
              {accounts.missing.length && !query.trim() ? "Share anyway" : "Share"}
            </Button>
          </RequiresOnline>
        ) : (
          <Button
            key="done"
            disabled={!!saving || blocked}
            onClick={(event) => {
              // It takes the place of Share: the second half of a double-click isn't meant for it.
              if (event.detail < 2) onOpenChange(false);
            }}
          >
            Done
          </Button>
        )}
      </div>
      {state && (
        <>
          <section className={styles.section} aria-label="People with access">
            <h2 tabIndex={-1} data-share-people-heading="">
              People with access
            </h2>
            <ul className={styles.people}>
              {[...people]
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
                        <InheritedFrom
                          inherited={person.inherited}
                          storageUrl={session?.storageUrl ?? groupSession?.storageUrl}
                        />
                      )}
                      {person.expires && (
                        <Badge variant="secondary">Expires {formatDay(person.expires)}</Badge>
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
                                () => {
                                  setFocusAfterSave(`${id}-expiry-${person.webId}`);
                                  return undefined;
                                },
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
              part={groupPart}
              changeGroup={changeGroup}
              noGroupGrants={
                !!adapter.listsAllGroups &&
                !state.readOnly &&
                !state.groups?.length &&
                (!groupTargets ||
                  groupTargets.every((target) => target === url || target === adapter.contents))
              }
              removeOnly={groupsRemoveOnly}
              disabled={disabled}
              ref={groupSharing}
              onChoices={onGroups}
              onUnsupported={() => setGroupsUnsupported(true)}
              onRetryRead={() => addInput()?.focus()}
              hold={guard.acquire}
              onShared={(group) => inside.regained(group.id, group.name)}
              onRemoved={(group, unclear, reduced) => {
                // They may not be able to open it any more.
                setUntold([]);
                const folders = groupTargets ?? [url];
                if (!folders.some((target) => target.endsWith("/"))) return;
                const walk = {
                  key: group.id,
                  name: group.name,
                  reduced: !!reduced,
                  run: (options: InsideOptions) =>
                    clearInside(folders, { type: "group", id: group.id }, groupSession, options),
                };
                if (unclear) inside.unclear(walk);
                else void inside.start(walk);
              }}
              onSaved={(incomplete) => {
                saved.current?.({ url, change: "group" });
                setAnnouncement(incomplete ? "Check group and document access." : "Saved");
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
                if (option && !option.disabled)
                  changeGeneral({
                    mode: option.value,
                    ...(option.value === "restricted" ? {} : { role: "viewer" as const }),
                  });
              }}
            >
              <SelectTrigger id={`${id}-general`} aria-describedby={`${id}-general-note`}>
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
            {generalAccessNote(state.general) && (
              <p className="text-sm" id={`${id}-general-note`}>
                {generalAccessNote(state.general)}
              </p>
            )}
            {state.general.mode !== "restricted" && (
              <RoleSelect
                label="General access role"
                roles={roles.filter(
                  (entry) =>
                    entry !== "manager" &&
                    (entry !== "commenter" || adapter.supportsGeneralCommenter !== false) &&
                    (entry !== "editor" || adapter.supportsGeneralEditor !== false),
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
                    if (!lower && peopleScope?.publicDocuments) {
                      changeGeneral({ ...state.general, role: next });
                      return;
                    }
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
            {publishing && !!peopleScope?.publicDocuments && (
              <AlertDialog
                open
                onOpenChange={(open) => {
                  if (!open) setPublishing(undefined);
                }}
              >
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>
                      {publishing.role === "editor" ? "Let anyone edit" : "Make"}{" "}
                      {peopleScope.publicDocuments === 1
                        ? "the document"
                        : `${peopleScope.publicDocuments} documents`}{" "}
                      {publishing.role === "editor" ? "too?" : "public too?"}
                    </AlertDialogTitle>
                    <AlertDialogDescription>
                      Anyone with the link can {publishing.role === "editor" ? "edit" : "read"} the
                      folder and its documents without signing in. The documents become public
                      wherever they appear. Documents with different access keep it.
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>Cancel</AlertDialogCancel>
                    <AlertDialogAction onClick={() => changeGeneral(publishing, false, true)}>
                      {publishing.role === "editor" ? "Allow public editing" : "Make public"}
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            )}
            {restrictWarning && (
              <AlertDialog open={asking} onOpenChange={setAsking}>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>{restrictWarning.title}</AlertDialogTitle>
                    <AlertDialogDescription>{restrictWarning.description}</AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>{restrictWarning.keep}</AlertDialogCancel>
                    <AlertDialogAction
                      variant="destructive"
                      onClick={() => changeGeneral({ mode: "restricted" }, false, true)}
                    >
                      {restrictWarning.close}
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            )}
            {saving === "general" && <span role="status">Saving general access…</span>}
          </section>
          {unavailable && (
            <p className="text-sm text-muted-foreground">
              Not available on this storage: {unavailable}.{" "}
              <a href="/settings/storage">See what works here</a>
            </p>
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
      {/* Someone who can't open the link can ask for access, if a request can reach the owner. */}
      {copied && session && state?.canManage && (
        <Suspense fallback={null}>
          <NoticesOffer session={session} title="Hear when someone asks for access" />
        </Suspense>
      )}
    </>
  );
}

function InheritedFrom({
  inherited,
  storageUrl,
}: {
  inherited: NonNullable<SharePerson["inherited"]>;
  storageUrl: string | undefined;
}) {
  const { label, href } = inheritedFrom(inherited, storageUrl);
  return href ? (
    <a href={href} rel="noopener noreferrer">
      Inherited from {label}
    </a>
  ) : (
    <span className={styles.account}>Inherited from {label}</span>
  );
}

/**
 * The Account ID without its scheme or usual profile path. Anyone can choose any name, and many
 * people can share a host, so the host alone would not say whose account this is.
 */
function accountAddress(webId: string): string {
  try {
    const { host, pathname, search, hash } = new URL(webId);
    const path = pathname.replace(/(\/profile\/card|\/profile)?\/?$/, "");
    return host + path + search + (hash === "#me" ? "" : hash);
  } catch {
    return webId;
  }
}
