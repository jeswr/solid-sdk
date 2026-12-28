// AUTHORED-BY Codex GPT-6.1-Sol
"use client";

import {
  createNotify,
  type NotificationDraft,
  type NotifyOptions,
  type NotifyResult,
} from "@jeswr/pod-access/notify";
import { usePodAuth } from "@jeswr/pod-auth/react";
import { useLayoutEffect, useMemo, useRef } from "react";

export type {
  InboxNotification,
  InboxReaderOptions,
  NotificationDraft,
  NotifyActivity,
  NotifyOptions,
  NotifyResult,
} from "@jeswr/pod-access/notify";
export {
  assignmentAnnounce,
  mentionNotification,
  notificationKind,
  roomInvitation,
  shareNotification,
} from "@jeswr/pod-access/notify";
export type { ResourceGrant, ResourceGrantRefusal } from "@jeswr/pod-auth";
export { ResourceGrantError, withinResourceGrants } from "@jeswr/pod-auth";
export type { AccountsSession } from "./accounts.js";
export { AccountsProvider, useAccounts } from "./accounts.js";
export type { UseInboxResult } from "./use-inbox.js";
export { useInbox } from "./use-inbox.js";
export type {
  Registration,
  RegistrationCreated,
  RegistrationErrorCode,
  RegistrationOperationOptions,
  RegistrationPreview,
  RegistrationRequest,
  RegistrationStep,
  UseRegistrationOptions,
  UsernameAvailability,
} from "./use-registration.js";
export { RegistrationError, useRegistration } from "./use-registration.js";
export type { ResourceGrants } from "./use-resource-grants.js";
export { useResourceGrants } from "./use-resource-grants.js";
export { useUndoStack } from "./use-undo-stack.js";

/** Deliver a template as the session user; an explicit actor must match that WebID. */
export type NotifyAction = (
  agentWebId: string,
  activity: NotificationDraft & { actor?: string },
) => Promise<NotifyResult>;

/**
 * Read the PodAuthProvider's fetch and actor. Reset the inbox cache whenever session identity
 * changes, including logout/login as the same account. `clock`, `recipientProtocol`,
 * `pinningFetch` and the transport policy (`devLoopback`, `dnsLookup`, `ownStorageRoots`,
 * `ownInboxUrl`) are all forwarded to the notifier. `ownStorageRoots` defaults to the storages the
 * session has verified, so nobody is sent a notification into the sender's own storage; an explicit
 * list (also an empty one) replaces them.
 */
export function useNotify(options: Omit<NotifyOptions, "fetch" | "webId"> = {}): NotifyAction {
  const { fetch, identity } = usePodAuth();
  const { clock, recipientProtocol, pinningFetch, devLoopback, dnsLookup, ownInboxUrl } = options;
  // Callers often pass a fresh array literal; key the session on its contents (int10 615-F7).
  const rootsKey = JSON.stringify(options.ownStorageRoots ?? identity?.storages ?? []);
  const active = useRef<object | null>(null);
  const state = useMemo(() => {
    const session = {};
    const scoped =
      (transport: typeof fetch): typeof fetch =>
      async (input, init) => {
        if (active.current !== session) throw new Error("Notification session changed");
        return transport(input, init);
      };
    const notify = identity?.webId
      ? createNotify({
          webId: identity.webId,
          fetch: scoped(fetch),
          clock,
          recipientProtocol,
          pinningFetch: pinningFetch === undefined ? undefined : scoped(pinningFetch),
          devLoopback,
          dnsLookup,
          ownInboxUrl,
          ownStorageRoots: JSON.parse(rootsKey) as string[],
        })
      : null;
    const action: NotifyAction = async (agentWebId, activity) => {
      const actor = activity.actor ?? identity?.webId;
      if (!actor || !notify) return { delivered: false, inbox: null, reason: "unauthenticated" };
      return notify(agentWebId, { ...activity, actor });
    };
    return { session, action };
  }, [
    fetch,
    identity,
    clock,
    recipientProtocol,
    pinningFetch,
    devLoopback,
    dnsLookup,
    ownInboxUrl,
    rootsKey,
  ]);
  // Only committed renders may activate a session. Revoke it on replacement or unmount.
  useLayoutEffect(() => {
    active.current = state.session;
    return () => {
      active.current = null;
    };
  }, [state]);
  return state.action;
}
