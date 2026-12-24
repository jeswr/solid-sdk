// AUTHORED-BY Claude Opus 5.6
"use client";
import { useNeedsConnection } from "@/shell/sync/requires-online";
import { useWallet } from "../state/wallet-context";

/**
 * Whether cards can be changed, and what belongs to them fetched: not offline, and not while the
 * cards on the screen are ones the pod could not be asked about.
 */
export function usePodAccess() {
  const { snapshot } = useWallet();
  const { disabled: offline, reason } = useNeedsConnection();
  return { online: !(offline || snapshot.stale), offline, reason };
}
