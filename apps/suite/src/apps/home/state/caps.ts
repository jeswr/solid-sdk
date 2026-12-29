// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.5
"use client";
/**
 * The session's capability flags for Home and Permissions (03-home-permissions §6), derived once
 * per session from the storage's advertised features with `deriveSuiteCaps`. The built-in demo pod
 * advertises nothing, so it derives nothing and keeps its labels; `SUITE_TEST_CAPS` overrides win.
 */

import type { StorageClient } from "@jeswr/storage-client";
import { deriveSuiteCaps } from "@jeswr/suite-sdk/react";
import { useEffect, useMemo, useState } from "react";
import { openPodClient } from "@/lib/session/pod-client";
import type { PodSession } from "@/lib/session/pod-session";
import { useSuiteEnvironment } from "@/shell/environment";
import { type CapFlags, type HomeCaps, homeCaps } from "../lib/permissions/caps";

export interface Discovered {
  flags: CapFlags;
  /** The storage client the server search runs on; present only after discovery. */
  storage: StorageClient;
  /** The storage description's `id` (LWS grants name it; it can differ from the root). */
  storageId: string;
}

const discoveries = new WeakMap<
  typeof globalThis.fetch,
  { identity: string; value: Promise<Discovered | undefined> }
>();

/** One discovery per session; failures resolve undefined and the labels keep the grant records. */
export function discoverCaps(
  session: Pick<PodSession, "mode" | "fetch" | "storageUrl" | "webId">,
): Promise<Discovered | undefined> {
  // Offline, nothing is discovered or remembered: the next try runs once the connection returns.
  if (session.mode === "demo" || !navigator.onLine) return Promise.resolve(undefined);
  const identity = `${session.webId}\u0000${session.storageUrl}`;
  const hit = discoveries.get(session.fetch);
  if (hit?.identity === identity) return hit.value;
  const value: Promise<Discovered | undefined> = openPodClient(session).then(
    ({ storage, features, description }) => ({
      flags: deriveSuiteCaps(features),
      storage,
      storageId: description.id,
    }),
    () => {
      // A failed discovery is retried by the next caller, never held for the session.
      if (discoveries.get(session.fetch)?.value === value) discoveries.delete(session.fetch);
      return undefined;
    },
  );
  discoveries.set(session.fetch, { identity, value });
  return value;
}

export interface HomeCapsState extends HomeCaps {
  storage?: StorageClient;
  storageId?: string;
}

export function useHomeCaps(
  session: Pick<PodSession, "mode" | "fetch" | "storageUrl" | "webId">,
): HomeCapsState {
  const overrides = useSuiteEnvironment().SUITE_TEST_CAPS;
  const [found, setFound] = useState<{ session: object; value: Discovered | undefined }>();
  useEffect(() => {
    let live = true;
    const discover = () =>
      void discoverCaps(session).then((value) => {
        if (live) setFound({ session, value });
      });
    discover();
    window.addEventListener("online", discover);
    return () => {
      live = false;
      window.removeEventListener("online", discover);
    };
  }, [session]);
  const discovered = found?.session === session ? found.value : undefined;
  return useMemo(
    () => ({
      ...homeCaps(discovered?.flags, overrides),
      ...(discovered ? { storage: discovered.storage, storageId: discovered.storageId } : {}),
    }),
    [discovered, overrides],
  );
}
