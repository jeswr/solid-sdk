// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY GPT-6.3 Astra
"use client";
import { PublicationError, type PublishRepository } from "@jeswr/solid-publish";
import { toast } from "@jeswr/suite-ui";
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import type { PodSession } from "@/lib/session/pod-session";
import { useOptionalAccounts } from "@/shell/session/accounts-context";
import { connectPublish } from "../lib/data/connect";
import { createPublishWorkspace, type PublishWorkspace } from "./workspace";

interface PublishContextValue {
  session: PodSession;
  repository: PublishRepository;
  workspace: PublishWorkspace;
  warnings: readonly string[];
  dismissWarnings: () => void;
}
const Context = createContext<PublishContextValue | null>(null);
const accountKey = (session: PodSession) =>
  `${session.mode}\n${session.webId}\n${session.storageUrl}`;
// The account Publish last rendered, for standalone previews without the shell's accounts.
let renderedAccount: string | undefined;
export function PublishProvider({
  session,
  children,
  fallback,
}: {
  session: PodSession;
  children: ReactNode;
  fallback: (error: boolean, retry: () => void, message?: string) => ReactNode;
}) {
  const [attempt, setAttempt] = useState(0);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [connection, setConnection] = useState<{
    session: PodSession;
    repository?: PublishRepository;
    error?: string;
  }>();
  useLayoutEffect(() => {
    renderedAccount = accountKey(session);
  }, [session]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt explicitly retries a failed connection
  useEffect(() => {
    let alive = true;
    setConnection(undefined);
    setWarnings([]);
    // Success can cover a warning in the toast stack. Keep private recovery
    // details with the account that made the change until it dismisses them.
    void connectPublish(session, (message) => {
      if (alive) setWarnings((shown) => (shown.includes(message) ? shown : [...shown, message]));
    }).then(
      (repository) => {
        if (alive) setConnection({ session, repository });
      },
      (error: unknown) => {
        if (alive)
          setConnection({
            session,
            error:
              error instanceof PublicationError
                ? error.message
                : "Couldn't open Publish. Check your connection and try again.",
          });
      },
    );
    return () => {
      alive = false;
    };
  }, [session, attempt]);
  if (connection?.session !== session || !connection.repository)
    return fallback(Boolean(connection?.error), () => setAttempt((n) => n + 1), connection?.error);
  return (
    <Connected
      key={`${session.webId}:${attempt}`}
      session={session}
      repository={connection.repository}
      warnings={warnings}
      dismissWarnings={() => setWarnings([])}
    >
      {children}
    </Connected>
  );
}
function Connected({
  session,
  repository,
  warnings,
  dismissWarnings,
  children,
}: Omit<PublishContextValue, "workspace"> & { children: ReactNode }) {
  const accounts = useOptionalAccounts();
  // biome-ignore lint/correctness/useExhaustiveDependencies: the accounts value changes on every shell render; bind once per session, which changes with its account
  const workspace = useMemo(() => {
    const key = accountKey(session);
    // Captured with this session; the shell check reads live state and survives route unmount.
    const id = accounts?.active?.id;
    const version = accounts?.sessionVersion;
    const isCurrent = () =>
      renderedAccount === key &&
      (!accounts || (id !== undefined && accounts.isActiveAccount(id, version)));
    return createPublishWorkspace(
      repository,
      session.storageUrl,
      // One at a time: a save that keeps failing says so once.
      (message) => toast.error(message, { id: "publish-failure" }),
      isCurrent,
    );
  }, [repository, session]);
  useEffect(() => {
    void workspace.load();
    const check = () => void workspace.checkAccess();
    const visible = () => {
      if (document.visibilityState === "visible") check();
    };
    const sites = new URL("public/sites/", session.storageUrl).href;
    const stop = session.subscribe((url) => {
      if (url.startsWith(sites) && /^[a-z0-9-]+\/(?:\.acl|\.acr)?$/.test(url.slice(sites.length)))
        check();
    });
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", visible);
    return () => {
      stop();
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", visible);
      workspace.dispose();
    };
  }, [workspace, session]);
  return (
    <Context value={{ session, repository, workspace, warnings, dismissWarnings }}>
      {children}
    </Context>
  );
}
export function usePublish() {
  const value = useContext(Context);
  if (!value) throw new Error("Publish needs its workspace provider.");
  const snapshot = useSyncExternalStore(
    value.workspace.subscribe,
    value.workspace.getSnapshot,
    value.workspace.getSnapshot,
  );
  return { ...value, snapshot };
}
