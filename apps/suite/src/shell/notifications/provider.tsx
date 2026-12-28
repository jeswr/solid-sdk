// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY GPT-6.3 Astra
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
import { revalidated } from "@/lib/session/revalidate";
import { onBlockedListChange } from "../../lib/chat-blocked";
import { liveUpdatesAllowed } from "../../lib/live-watch";
import { shellPodFetch } from "../../lib/session/use-shell-pod-cache";
import type { AccessDecider, NotificationSource } from "../lib/notifications-model";
import { startNotificationUpdates } from "../lib/notifications-scheduler";
import type { Preferences } from "../lib/settings-preferences";
import { type AccountsContextValue, useAccounts } from "../session/accounts-provider";
import type { SuiteAccount } from "../session/types";
import { useOptionalPreferences } from "../settings/preferences";
import { accessRequestsOn, REQUEST_NOTIFICATIONS } from "../share/requests-on";
import { useOptionalUndo } from "../undo/provider";
import { createBlockedSenders } from "./blocked-senders";
import { createNotificationsController, type NotificationsController } from "./controller";
import { demoNotificationDate } from "./demo-digest";
import { createDemoNotificationSource } from "./demo-source";
import { storyNotifications } from "./demo-story";
import { accountPreferences, showDesktopNotification } from "./desktop";
import { immediateDesktopNotification, notifyImmediately } from "./digest";
import type { StoredDigest } from "./digest-store";
import { createFormNotificationSource } from "./form-source";
import { localNotificationSource } from "./local-store";
import { createPodNotificationSource } from "./pod-source";
import {
  changesNotificationState,
  createNotificationDismissals,
  createNotificationReadState,
} from "./read-state";
import { useDigest } from "./use-digest";

const NotificationsContext = createContext<NotificationsController | null>(null);
const DigestContext = createContext<StoredDigest | null>(null);
const emptySources: readonly NotificationSource[] = [];

type AccountPodSource = {
  key: string;
  source: NotificationSource | null;
  agent?: NotificationSource | undefined;
  requests?: NotificationSource | undefined;
  forms?: NotificationSource | undefined;
};

/** Reading requests takes much of what answering them does, so it loads with the first listing. */
function accessRequestSource(
  options: Parameters<typeof import("./request-source").createAccessRequestSource>[0],
): NotificationSource {
  let source: NotificationSource | undefined;
  return {
    ...REQUEST_NOTIFICATIONS,
    older: () => source?.older?.(),
    showOlder: () => source?.showOlder?.(),
    async list(signal) {
      const { createAccessRequestSource } = await import("./request-source");
      signal.throwIfAborted();
      source ??= createAccessRequestSource(options);
      return source.list(signal);
    },
  };
}

/** AUTHORED-BY Claude Opus 5.5: never sends the session's cookies or credentials. */
const credentialFreeFetch: typeof globalThis.fetch = (input, init) =>
  globalThis.fetch(input, { ...revalidated(input, init), credentials: "omit" });

/** Only this producer remounts on session changes; editors below the provider keep their state. */
function PodNotificationSource({
  account,
  ready,
  accessRequests,
  live,
  sessionKey,
  latest,
  onSource,
}: {
  account: SuiteAccount | null;
  ready: boolean;
  /** Read real pending access requests for the owner (capability `accessRequests`). */
  accessRequests: boolean;
  /** Use the storage's live updates, if it offers them. */
  live: boolean;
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
      const send = (account && shellPodFetch(account)) || latest.current.fetch;
      const response = await send(input, init);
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
            requestsElsewhere: accessRequests,
            ...(live ? {} : { live }),
          })
        : undefined;
    onSource({
      key: sessionKey,
      source: pod ?? null,
      forms:
        ready && account?.webId && account.storageUrl
          ? createFormNotificationSource({
              fetch,
              webId: account.webId,
              storageUrl: account.storageUrl,
              mode: account.kind,
            })
          : undefined,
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
          ? accessRequestSource({
              webId: account.webId,
              storageUrl: account.storageUrl,
              fetch,
              // Requesters' and owners' profiles hosted outside the storage (sst-cfb6).
              publicFetch: credentialFreeFetch,
              blocked,
            })
          : undefined,
    });
    return () => {
      disposed = true;
      pod?.dispose();
    };
  }, [account, ready, accessRequests, live, sessionKey, latest, onSource]);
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
  const formsSource = pod?.key === sessionKey ? pod.forms : undefined;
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
        ...(formsSource ? [formsSource] : []),
        ...(requestSource ? [requestSource] : []),
      ],
      decider: decider ?? synthetic,
    };
  }, [sources, decider, synthetic, accountId, podSource, agentSource, formsSource, requestSource]);
  return (
    <>
      <PodNotificationSource
        key={sessionKey}
        account={accounts.active}
        ready={accounts.status === "ready"}
        accessRequests={accessRequestsOn(capabilities)}
        live={liveUpdatesAllowed(capabilities)}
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
    showOlder: controller.showOlder,
    findOld: controller.findOld,
    clearOld: controller.clearOld,
  };
}

export function useNotificationDigest() {
  return useContext(DigestContext);
}
