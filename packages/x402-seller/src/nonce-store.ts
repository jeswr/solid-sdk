// AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-shop)
import type { RealSettlementResponse } from "@jeswr/agent-reference/settlement/x402/real-objects";

export interface StoredReply {
  body: string;
  paymentResponse?: string;
}

export interface NonceClaim {
  key: string;
  fingerprint: string;
  expiresAt: number;
  now: number;
}

export interface SettlementRetry {
  order: string;
  settlement?: RealSettlementResponse;
}

export type ClaimResult =
  | { state: "claimed"; token: string; retry?: SettlementRetry }
  | { state: "complete"; reply: StoredReply }
  | { state: "conflict" | "pending" | "full" };

type Operation<T> = T | Promise<T>;

/** Implementations must atomically claim a key and check ownership on completion/release. */
export interface NonceStore {
  claim(claim: NonceClaim): Operation<ClaimResult>;
  complete(key: string, token: string, reply: StoredReply): Operation<void>;
  /** Preserve the payment binding and release the lease after a settlement attempt. */
  retry(key: string, token: string, state: SettlementRetry): Operation<void>;
  /** Call only before any attempt to settle. */
  release(key: string, token: string): Operation<void>;
}

interface NonceEntry {
  fingerprint: string;
  expiresAt: number;
  token?: string;
  reply?: StoredReply;
  retry?: SettlementRetry;
}

/** Single process only. An expired EIP-3009 authorization cannot be resubmitted. */
export class InMemoryNonceStore implements NonceStore {
  private readonly entries = new Map<string, NonceEntry>();

  constructor(private readonly capacity = 4096) {
    if (!Number.isSafeInteger(capacity) || capacity < 1)
      throw new Error("Invalid nonce store capacity");
  }

  claim({ key, fingerprint, expiresAt, now }: NonceClaim): ClaimResult {
    if (!Number.isSafeInteger(now) || !Number.isSafeInteger(expiresAt) || expiresAt <= now)
      throw new Error("Invalid nonce expiry");
    for (const [id, entry] of this.entries) {
      if (entry.expiresAt <= now) this.entries.delete(id);
    }
    const previous = this.entries.get(key);
    if (previous) {
      if (previous.fingerprint !== fingerprint) return { state: "conflict" };
      if (previous.reply) return { state: "complete", reply: { ...previous.reply } };
      if (previous.token) return { state: "pending" };
      previous.token = crypto.randomUUID();
      return { state: "claimed", token: previous.token, retry: structuredClone(previous.retry) };
    }
    if (this.entries.size >= this.capacity) return { state: "full" };
    const token = crypto.randomUUID();
    this.entries.set(key, { expiresAt, fingerprint, token });
    return { state: "claimed", token };
  }

  complete(key: string, token: string, reply: StoredReply): void {
    const entry = this.entries.get(key);
    if (entry?.token !== token || entry.reply) throw new Error("Nonce reservation lost");
    entry.reply = { ...reply };
  }

  retry(key: string, token: string, state: SettlementRetry): void {
    const entry = this.entries.get(key);
    if (entry?.token !== token || entry.reply) throw new Error("Nonce reservation lost");
    entry.retry = structuredClone(state);
    entry.token = undefined;
  }

  release(key: string, token: string): void {
    const entry = this.entries.get(key);
    if (entry?.token === token && !entry.reply && !entry.retry) this.entries.delete(key);
  }
}
