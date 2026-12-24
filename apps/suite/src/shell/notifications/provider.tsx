// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Fable 5.2
"use client";
import { type Capabilities, useCapabilities } from "@jeswr/suite-ui/sync";
import {
  createContext,
  type ReactNode,
  type RefObject,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { readNotes } from "@/apps/forms/lib/new-answers";
import { onBlockedListChange } from "../../lib/chat-blocked";
import type { AccessDecider, NotificationSource } from "../lib/notifications-model";
import { startNotificationUpdates } from "../lib/notifications-scheduler";
import type { Preferences } from "../lib/settings-preferences";
import { type AccountsContextValue, useAccounts } from "../session/accounts-provider";
import type { SuiteAccount } from "../session/types";
import { useOptionalPreferences } from "../settings/preferences";
import { useOptionalUndo } from "../undo/provider";
import { createBlockedSenders } from "./blocked-senders";
import { createNotificationsController, type NotificationsController } from "./controller";
import { demoNotificationDate } from "./demo-digest";
import { createDemoNotificationSource } from "./demo-source";
import { storyNotifications } from "./demo-story";
import { accountPreferences, showDesktopNotification } from "./desktop";
import { immediateDesktopNotification, notifyImmediately } from "./digest";
import type { StoredDigest } from "./digest-store";
import { localNotificationSource } from "./local-store";
import { createPodNotificationSource } from "./pod-source";
import {
  changesNotificationState,
  createNotificationDismissals,
  createNotificationReadState,
} from "./read-state";
import { createAccessRequestSource } from "./request-source";
import { useDigest } from "./use-digest";

const NotificationsContext = createContext<NotificationsController | null>(null);
const DigestContext = createContext<StoredDigest | null>(null);
const emptySources: readonly NotificationSource[] = [];

type AccountPodSource = {
  key: string;
  source: NotificationSource | null;
  agent?: NotificationSource | undefined;
  requests?: NotificationSource | undefined;
  answers?: NotificationSource | undefined;
};

/** AUTHORED-BY Claude Opus 5.5: never sends the session's cookies or credentials. */
const credentialFreeFetch: typeof globalThis.fetch = (input, init) =>
  globalThis.fetch(input, { ...init, credentials: "omit" });

/** Only this producer remounts on session changes; editors below the provider keep their state. */
function PodNotificationSource({
  account,
  ready,
  accessRequests,
  sessionKey,
  latest,
  onSource,
}: {
  account: SuiteAccount | null;
  ready: boolean;
  /** Read real pending access requests for the owner (capability `accessRequests`). */
  accessRequests: boolean;
  sessionKey: string;
  latest: RefObject<AccountsContextValue>;
  onSource: (source: AccountPodSource) => void;
}) {
  useEffect(() => {
    let disposed = false;
    const fetch: typeof globalThis.fetch = async (input, init) => {
      const usable = () =>
        !disposed &&
        account !== null &&
        latest.current.active === account &&
        latest.current.status === "ready" &&
        latest.current.isActiveAccount(account.id);
      if (!usable()) throw new Error("Sign in to read notifications");
      const response = await latest.current.fetch(input, init);
      if (!usable()) throw new Error("Sign in to read notifications");
      return response;
    };
    const blocked =
      ready && account?.webId && account.kind !== "demo"
        ? createBlockedSenders({ webId: account.webId, storageUrl: account.storageUrl, fetch })
        : undefined;
    const pod =
      account && blocked
        ? createPodNotificationSource({
            webId: account.webId,
            storageUrl: account.storageUrl,
            fetch,
            blocked,
          })
        : undefined;
    let notices: Promise<NotificationSource> | undefined;
    // Forms is loaded only for somebody who has a form open for answers.
    const hasOpenForm = (webId: string) => Object.values(readNotes(webId)).some(({ open }) => open);
    const answerNotices = (person: SuiteAccount & { webId: string }) =>
      import("@/apps/forms/lib/data/answer-notices").then(({ createAnswerNotices }) =>
        createAnswerNotices({
          mode: person.kind === "demo" ? "demo" : "solid",
          webId: person.webId,
          storageUrl: person.storageUrl,
          fetch,
        }),
      );
    onSource({
      key: sessionKey,
      source: pod ?? null,
      agent:
        pod && account
          ? {
              id: `agent:${account.id}`,
              optional: true,
              async list(signal) {
                const { createAgentNotificationSource } = await import("./agent-source");
                signal.throwIfAborted();
                return createAgentNotificationSource(account, fetch).list(signal);
              },
            }
          : undefined,
      requests:
        pod && account && accessRequests
          ? createAccessRequestSource({
              webId: account.webId,
              storageUrl: account.storageUrl,
              fetch,
              // Requesters' and owners' profiles hosted outside the storage (sst-cfb6).
              publicFetch: credentialFreeFetch,
              blocked,
            })
          : undefined,
      answers:
        ready && account?.webId
          ? {
              id: `form-answers:${account.id}`,
              optional: true,
              async list(signal) {
                if (!hasOpenForm(account.webId)) return [];
                notices ??= answerNotices(account);
                return (await notices).list(signal);
              },
            }
          : undefined,
    });
    return () => {
      disposed = true;
      pod?.dispose();
    };
  }, [account, ready, accessRequests, sessionKey, latest, onSource]);
  return null;
}

/** Standalone seam for fixtures and future SDK adapters; remount when the account changes. */
export function NotificationSessionProvider({
  accountId,
  sources,
  decider,
  liveUpdates = false,
  preferences,
  digestReady = true,
  children,
}: {
  accountId: string;
  sources: readonly NotificationSource[];
  decider?: AccessDecider | undefined;
  liveUpdates?: boolean;
  preferences?: Preferences | undefined;
  digestReady?: boolean;
  children: ReactNode;
}) {
  const saved = useMemo(
    () => preferences ?? accountPreferences(accountId),
    [preferences, accountId],
  );
  const latestPreferences = useRef(saved);
  latestPreferences.current = saved;
  const controller = useMemo(
    () =>
      createNotificationsController(
        sources,
        decider,
        (item) => {
          if (notifyImmediately(item, latestPreferences.current, new Date()))
            void showDesktopNotification(immediateDesktopNotification(item)).catch(() => {
              /* Delivery failure never interrupts the tray. */
            });
        },
        createNotificationReadState(accountId),
        createNotificationDismissals(accountId),
      ),
    [sources, decider, accountId],
  );
  useEffect(() => {
    const stop = startNotificationUpdates(sources, liveUpdates, document, () => {
      void controller.refresh();
    });
    return () => {
      stop();
      controller.stop();
    };
  }, [controller, liveUpdates, sources]);
  useEffect(() => {
    const changed = (event: StorageEvent) => {
      if (changesNotificationState(event, accountId)) controller.sync();
    };
    window.addEventListener("storage", changed);
    return () => window.removeEventListener("storage", changed);
  }, [controller, accountId]);
  // Blocking someone takes their notifications away at once; unblocking brings them back.
  useEffect(() => onBlockedListChange(() => void controller.refresh()), [controller]);
  // Register polling first so a visibility wake cannot supersede the digest's fresh listing.
  const digest = useDigest(accountId, controller, saved, digestReady);
  return (
    <NotificationsContext.Provider value={controller}>
      <DigestContext.Provider value={digest}>{children}</DigestContext.Provider>
    </NotificationsContext.Provider>
  );
}
function AccountNotifications({
  accountId,
  demo,
  sources,
  decider,
  capabilities,
  children,
}: {
  accountId: string;
  demo: boolean;
  sources: readonly NotificationSource[];
  decider?: AccessDecider | undefined;
  capabilities: Capabilities;
  children: ReactNode;
}) {
  const preferences = useOptionalPreferences();
  const accounts = useAccounts();
  const latest = useRef(accounts);
  latest.current = accounts;
  const sessionKey = JSON.stringify([
    accounts.active?.id,
    accounts.active?.webId,
    accounts.active?.kind,
    accounts.status,
  ]);
  const [pod, setPod] = useState<AccountPodSource>();
  // Hide the retired source synchronously, before the new producer's effect runs.
  const agentSource = pod?.key === sessionKey ? pod.agent : undefined;
  const podSource = pod?.key === sessionKey ? pod.source : null;
  const answerSource = pod?.key === sessionKey ? pod.answers : undefined;
  const requestSource = pod?.key === sessionKey ? pod.requests : undefined;
  const [synthetic] = useState(() =>
    demo
      ? createDemoNotificationSource(demoNotificationDate(accountId), true, storyNotifications)
      : undefined,
  );
  const configuration = useMemo(() => {
    return {
      sources: [
        ...sources,
        ...(accountId ? [localNotificationSource(accountId)] : []),
        ...(synthetic ? [synthetic] : []),
        ...(podSource ? [podSource] : []),
        ...(agentSource ? [agentSource] : []),
        ...(requestSource ? [requestSource] : []),
        ...(answerSource ? [answerSource] : []),
      ],
      decider: decider ?? synthetic,
    };
  }, [sources, decider, synthetic, accountId, podSource, agentSource, requestSource, answerSource]);
  return (
    <>
      <PodNotificationSource
        key={sessionKey}
        account={accounts.active}
        ready={accounts.status === "ready"}
        accessRequests={capabilities.accessRequests === true}
        sessionKey={sessionKey}
        latest={latest}
        onSource={setPod}
      />
      <NotificationSessionProvider
        accountId={accountId}
        sources={configuration.sources}
        decider={configuration.decider}
        liveUpdates={capabilities.liveUpdates === true}
        preferences={preferences?.preferences}
        digestReady={accounts.status === "ready" && (demo || podSource !== null)}
      >
        {children}
      </NotificationSessionProvider>
    </>
  );
}
export function NotificationsProvider({
  children,
  sources = emptySources,
  decider,
}: {
  children: ReactNode;
  sources?: readonly NotificationSource[];
  decider?: AccessDecider;
}) {
  const { active } = useAccounts();
  const caps = useCapabilities();
  return (
    <AccountNotifications
      key={active?.id ?? "signed-out"}
      accountId={active?.id ?? ""}
      demo={active?.kind === "demo"}
      sources={sources}
      decider={decider}
      capabilities={caps}
    >
      {children}
    </AccountNotifications>
  );
}
export function useNotifications() {
  const controller = useContext(NotificationsContext);
  const undo = useOptionalUndo();
  if (!controller) throw new Error("useNotifications requires NotificationsProvider");
  const snapshot = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot,
    controller.getSnapshot,
  );
  return {
    ...snapshot,
    refresh: controller.refresh,
    markAllRead: () => controller.markAllRead(undo?.pushShell),
    markRead: controller.markRead,
    /**
     * Marks the listed notifications read as one undoable action. Only ids that are in the
     * current snapshot and still unread take part; any other id is ignored without notice.
     * Use `markRead` for a single id that may not be listed yet.
     */
    markManyRead: (ids: readonly string[]) => controller.markAllRead(undo?.pushShell, ids),
    dismiss: (id: string) => {
      const entry = controller.dismiss(id);
      if (entry) undo?.pushShell(entry);
    },
    decide: controller.decide,
  };
}

export function useNotificationDigest() {
  return useContext(DigestContext);
}
