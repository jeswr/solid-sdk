// AUTHORED-BY Claude Opus 5.6
"use client";
import { useEffect, useRef } from "react";
import { useConnectionState } from "@/shell/sync/connection-state";
import { type ChatClient, classifyChatError } from "../lib/client";
import type { AsyncResult } from "./chat-context";

/** Answers kept for one visit; the ones used longest ago go first. */
const MAX_ANSWERS = 60;
/** What the pod last answered, by what was asked. In memory only, and gone with the session. */
const answers = new WeakMap<ChatClient, Map<string, unknown>>();
const answersOf = (client: ChatClient) => {
  const found = answers.get(client) ?? new Map<string, unknown>();
  answers.set(client, found);
  return found;
};

/** Everything the pod last answered for one client, by what was asked. Makes no request. */
export const rememberedAnswers = (client: ChatClient): ReadonlyMap<string, unknown> =>
  answers.get(client) ?? new Map();

const listeners = new Set<() => void>();
/** Called when any answer changes, for a view beside the one that asked. */
export const subscribeRemembered = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** Whether a read failed only because the pod could not be reached, so what is known still holds. */
export const unreachable = ({ status, error }: Pick<AsyncResult<unknown>, "status" | "error">) =>
  status === "error" && classifyChatError(error) === "unreachable";

/**
 * A result with the pod's last answer standing in while there is no newer one: always while the
 * pod can't be reached, and, with `always`, also while it is being read. An answer that says no
 * (not found, not allowed) replaces what was known.
 */
export function useRemembered<T>(
  client: ChatClient,
  key: string,
  result: AsyncResult<T>,
  always = false,
): AsyncResult<T> {
  const offline = useConnectionState() !== "online";
  const { status, data } = result;
  const away = offline || unreachable(result);
  const seen = useRef<unknown>(undefined);
  useEffect(() => {
    const known = answersOf(client);
    // The next read can start in the render that brings an answer, which is then never "ready"
    // here. It is kept all the same: Chat lets go of a message it sent once an answer has it.
    const fresh = data !== undefined && data !== seen.current;
    seen.current = data;
    if (status === "ready" || fresh) {
      known.delete(key);
      known.set(key, data);
      for (const listener of listeners) listener();
      for (const oldest of known.keys()) {
        if (known.size <= MAX_ANSWERS) break;
        known.delete(oldest);
      }
    } else if (status === "error" && !away) known.delete(key);
  }, [client, key, status, data, away]);
  if (data !== undefined || !(away || (always && status === "loading"))) return result;
  const known = answers.get(client)?.get(key) as T | undefined;
  return known === undefined ? result : { ...result, data: known };
}
