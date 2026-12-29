// AUTHORED-BY Codex GPT-6.2 Sol
import { vi } from "vitest";
import {
  CHAT_SAVE_TIMEOUT_MS,
  TAKEOVER_LEASE_MS,
  TAKEOVER_RETRY_MS,
} from "../../src/engine/storage.js";

// The first ask is immediate. Budget one retry tick for a request a new owner
// missed, and one deadline for the outgoing window's flush and confirmation.
// Allow a lease window of headroom for lock delivery, engine restore and chat
// reload. A queued tab can acquire ahead of the requester and have to yield too.
const TAKEOVER_WAIT_MS = 2 * (TAKEOVER_RETRY_MS + CHAT_SAVE_TIMEOUT_MS + TAKEOVER_LEASE_MS);

export function waitForTakeover(assertion: () => void) {
  return vi.waitFor(assertion, { timeout: TAKEOVER_WAIT_MS });
}
