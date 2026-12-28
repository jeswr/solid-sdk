// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6.2-Astra
// AUTHORED-BY Claude Fable 5.2
"use client";
import { toast } from "@jeswr/suite-ui";
import { useEffect, useRef } from "react";
import { encodeRef } from "@/lib/refs";
import { addLocalNotification } from "../../../shell/notifications/local-store";
import { useOptionalAccounts } from "../../../shell/session/accounts-context";
import {
  accountFiredPrefix,
  browserFiredLocks,
  createAccountFiredStore,
  createIndexedDbFiredStore,
  createLocalStorageFiredStore,
  createMemoryFiredStore,
  type FiredReminderStore,
  LEGACY_LOCAL_KEY,
  purgeUnscopedFiredReminders,
  SCOPED_LOCAL_KEY,
} from "../lib/reminders/fired-store";
import {
  fallbackFiredStore,
  type ReminderEvent,
  type ReminderSource,
  startReminderScheduler,
} from "../lib/reminders/runner";
import {
  type CloseNotification,
  currentReminderAudience,
  dismissReminders,
  REMINDER_TAG_PREFIX,
  type ReminderAudience,
  setCurrentReminderAudience,
} from "./reminder-surfaces";

function report(...errors: unknown[]) {
  console.warn("Tasks reminders:", ...errors);
}

let sharedStore: FiredReminderStore | undefined;
/** One durable store per tab, so a strict-mode remount claims against the same keys. */
function durableStore(): FiredReminderStore {
  if (sharedStore) return sharedStore;
  let fallback = createMemoryFiredStore();
  try {
    if (typeof localStorage !== "undefined") {
      // The old unscoped record held task URLs and titles for every account: drop it.
      localStorage.removeItem(LEGACY_LOCAL_KEY);
      fallback = fallbackFiredStore(
        createLocalStorageFiredStore(localStorage, SCOPED_LOCAL_KEY, browserFiredLocks()),
        report,
        fallback,
      );
    }
  } catch (error) {
    report(error);
  }
  try {
    if (typeof indexedDB !== "undefined")
      void purgeUnscopedFiredReminders(indexedDB).catch(() => undefined);
  } catch {
    /* Best effort: the records are unreachable to the scoped store either way. */
  }
  sharedStore ??=
    typeof indexedDB === "undefined"
      ? fallback
      : fallbackFiredStore(createIndexedDbFiredStore(indexedDB), report, fallback);
  return sharedStore;
}
/** Claims are scoped to `webId` (digested with the key), so accounts never share fired state. */
export function firedReminderStore(webId = ""): FiredReminderStore {
  const existing = accountStores.get(webId);
  if (existing) return existing;
  const store = createAccountFiredStore(durableStore(), () => webId, browserFiredLocks());
  accountStores.set(webId, store);
  return store;
}
const accountStores = new Map<string, FiredReminderStore>();
/** The signed-in WebID of a Tasks cache, which is the reminder source in the app. */
function sourceAccount(source: ReminderSource): string {
  const webId: unknown = Reflect.get(source, "webId");
  return typeof webId === "string" ? webId : "";
}

const granted = () => typeof Notification !== "undefined" && Notification.permission === "granted";

/** A delivery may go on while its account is current and Tasks still runs its scheduler. */
const deliverable = (audience?: ReminderAudience) =>
  !audience || (!audience.detached && audience.isCurrent());
const taskHref = (url: string) => `/tasks/inbox?task=${encodeRef(url)}`;

async function showSystemNotification(
  event: ReminderEvent,
  open: (taskUrl: string) => void,
  tag: string,
  audience?: ReminderAudience,
): Promise<CloseNotification | undefined> {
  try {
    const registration = navigator.serviceWorker?.controller
      ? await navigator.serviceWorker.getRegistration()
      : undefined;
    if (!deliverable(audience)) return;
    if (registration) {
      const href = taskHref(event.taskUrl);
      const options = {
        body: event.body,
        tag,
        navigate: href,
        data: { taskUrl: event.taskUrl, href },
      };
      await registration.showNotification(event.title, options);
      return () => {
        void registration
          .getNotifications({ tag })
          .then((items) => {
            for (const item of items) item.close();
          })
          .catch(report);
      };
    }
    const notification = new Notification(event.title, { body: event.body, tag });
    notification.onclick = () => {
      if (audience && !audience.isCurrent()) return;
      window.focus();
      open(event.taskUrl);
      notification.close();
    };
    return () => notification.close();
  } catch (error) {
    report(error);
  }
}

const OS_PREFIX = REMINDER_TAG_PREFIX;

/**
 * A worker notification can outlive its page, including the in-memory dismissal handles. Another
 * account's reminders stay while that account is signed in (`signedIn`): a tab where it is active
 * shows them, and its own audience closes them on a switch or sign-out (review F8). A listed
 * account whose session expired is not signed in, so its reminders are retired too (review L9).
 * Without the shell's account list, every other account's reminder is retired.
 */
async function dismissRetiredWorkerNotifications(
  audience: ReminderAudience,
  signedIn: readonly string[] | undefined,
) {
  try {
    const registration = await navigator.serviceWorker?.getRegistration();
    const items = await registration?.getNotifications?.();
    if (!items || !audience.isCurrent()) return;
    const kept = (signedIn ?? []).map((webId) => OS_PREFIX + accountFiredPrefix(webId));
    for (const item of items) {
      if (item.tag.startsWith(audience.prefix)) {
        audience.shown.set(item.tag.slice(audience.prefix.length), () => item.close());
      } else if (item.tag.startsWith(OS_PREFIX)) {
        if (!kept.some((prefix) => item.tag.startsWith(prefix))) item.close();
      } else if (
        typeof item.data?.taskUrl === "string" &&
        item.tag.startsWith(`${item.data.taskUrl}@`)
      ) {
        // Older Tasks notifications named the task but did not identify its account.
        item.close();
      }
    }
  } catch (error) {
    report(error);
  }
}

/** Route every surface to the account that owned the reminder when this delivery started. */
export async function deliverReminder(
  event: ReminderEvent,
  open: (taskUrl: string) => void,
  audience?: ReminderAudience,
): Promise<void> {
  if (!deliverable(audience)) throw new Error("Reminder account changed before delivery.");
  const tag = (audience?.prefix ?? "") + event.tag;
  if (audience?.trayId) {
    await addLocalNotification(audience.trayId, {
      id: tag,
      kind: "task",
      app: "tasks",
      category: "due",
      title: event.title,
      body: event.body,
      href: taskHref(event.taskUrl),
      createdAt: event.fireTime,
      read: false,
    });
  }
  const close = granted() ? await showSystemNotification(event, open, tag, audience) : undefined;
  if (!deliverable(audience)) {
    close?.();
    throw new Error("Reminder account changed during delivery.");
  }
  toast(`Reminder: ${event.title}`, {
    id: event.tag,
    description: event.body,
    duration: Number.POSITIVE_INFINITY,
    closeButton: true,
    action: { label: "Open", onClick: () => open(event.taskUrl) },
  });
  audience?.shown.set(event.tag, close);
}

/** Chromium's feature check: Android Chrome's constructor throws a TypeError. */
function notificationsUsable(): boolean {
  if (navigator.serviceWorker?.controller) return true;
  try {
    new Notification("").close();
  } catch (error) {
    return !(error instanceof TypeError);
  }
  return true;
}

/** What a reminder can really do here: nothing runs, and nothing is sent, once Tasks is closed. */
export function reminderPromise(): string {
  const base =
    "Reminders appear while Tasks is open. If it's closed, you see them when you next open it, for up to a day.";
  return typeof Notification !== "undefined" && Notification.permission === "denied"
    ? `${base} Your browser is blocking notifications from this site, so keep Tasks in view to see them.`
    : base;
}

const PROMPTED = "tasks:notification-prompt";
let prompted = false;
/** After saving a reminder, offer notifications once per session when they can work. Never
 * prompts by itself. */
export function offerNotificationPermission(): void {
  if (
    prompted ||
    typeof Notification === "undefined" ||
    Notification.permission !== "default" ||
    !notificationsUsable()
  )
    return;
  prompted = true;
  try {
    if (sessionStorage.getItem(PROMPTED)) return;
    sessionStorage.setItem(PROMPTED, "1");
  } catch {
    /* Storage can be blocked; the module flag still limits this to once per page. */
  }
  toast("Get a notification when reminders are due?", {
    description: "They arrive while Tasks is open, even if you're in another tab.",
    duration: 10_000,
    action: {
      label: "Allow notifications",
      onClick: () => {
        // Older Safari returns undefined and takes a callback instead of a promise.
        void Promise.resolve(Notification.requestPermission()).catch(report);
      },
    },
  });
}

interface TestHook {
  setNow(value: string | number | null): void;
  tick(): Promise<number>;
}
type TestWindow = Window & { tasksReminderTestHook?: TestHook };

/** §4.7 scheduler: on load, every 5 minutes and when visible. `open` may change per render. */
export function useReminderScheduler(
  source: ReminderSource,
  open: (taskUrl: string) => void,
  store?: FiredReminderStore,
  /** The signed-in account; fired reminders are recorded per account. */
  webId?: string,
): void {
  const accounts = useOptionalAccounts();
  const account = webId ?? sourceAccount(source);
  const shellId = accounts?.active?.webId === account ? accounts.active.id : undefined;
  const isActiveAccount = accounts?.isActiveAccount;
  const version = accounts?.sessionVersion;
  const latest = useRef(open);
  const signedIn = useRef<string[] | undefined>(undefined);
  useEffect(() => {
    latest.current = open;
    // A shell that cannot tell who is signed in (no isSignedInAccount) keeps every listed one.
    signedIn.current = accounts?.accounts
      .filter((entry) => accounts.isSignedInAccount?.(entry.id) ?? true)
      .map((entry) => entry.webId);
  });
  useEffect(() => {
    let testNow: Date | undefined;
    const prefix = OS_PREFIX + accountFiredPrefix(account);
    const previous = currentReminderAudience();
    const sameSession =
      previous?.prefix === prefix && previous.trayId === shellId && previous.isCurrent();
    if (previous && !sameSession) dismissReminders(previous);
    const audience: ReminderAudience = {
      prefix,
      trayId: shellId,
      shown: sameSession ? previous.shown : new Map(),
      isCurrent: () =>
        currentReminderAudience()?.shown === audience.shown &&
        (!isActiveAccount || (!!shellId && isActiveAccount(shellId, version))),
    };
    setCurrentReminderAudience(audience);
    void dismissRetiredWorkerNotifications(audience, signedIn.current);
    const scheduler = startReminderScheduler({
      source,
      store: store ?? firedReminderStore(account),
      notify: (event) =>
        deliverReminder(
          event,
          (url) => {
            if (audience.isCurrent()) latest.current(url);
          },
          audience,
        ),
      now: () => testNow ?? new Date(),
      onError: (errors) => report(...errors),
      // A hidden tab could only show a toast nobody sees; leave the claim to a visible tab.
      canDeliver: () =>
        audience.isCurrent() && (document.visibilityState !== "hidden" || granted()),
      document,
    });
    // Dev fixture builds only: Playwright sets the reminder clock and forces a tick.
    if (process.env.NEXT_PUBLIC_DEV_FIXTURES === "1") {
      (window as TestWindow).tasksReminderTestHook = {
        setNow: (value) => {
          testNow = value === null ? undefined : new Date(value);
        },
        tick: async () => (await scheduler.tick())?.delivered.length ?? -1,
      };
    }
    return () => {
      scheduler.stop();
      // Leaving Tasks keeps the reminders on screen: a replacement effect for the same account
      // inherits their handles, and the accounts provider retires them when the account
      // changes or signs out (retireReminderSurfaces, review F6). A delivery still in flight
      // stops: its reminder has no receipt yet and is delivered again when Tasks next runs.
      audience.detached = true;
      delete (window as TestWindow).tasksReminderTestHook;
    };
  }, [source, store, account, shellId, isActiveAccount, version]);
}
