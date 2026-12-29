// AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-wire)
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import {
  type CounterSnapshot,
  createPodMonotonicCounter,
  type PodMonotonicCounterOptions,
} from "@jeswr/pod-monotonic-counter";
import {
  type BoundCounter,
  type CounterCheckpoint,
  type CounterRequest,
  type CounterRetire,
  type CounterStatus,
  isLedgerCommitment,
} from "./engine/pod-counter.js";

async function sha256(value: unknown): Promise<string> {
  const encoded = new TextEncoder().encode(JSON.stringify(value));
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", encoded));
  return `sha-256:${Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

/** One instance per signed-in pod per page. Never exposes the storage client or remote ETags. */
export async function createRealPodCounter(
  options: PodMonotonicCounterOptions,
): Promise<BoundCounter> {
  const { url, writer: expectedWriter } = options;
  const binding = await sha256([new URL(url).href, expectedWriter]);
  const verification = { expectedWriter };
  let ready: ReturnType<typeof createPodMonotonicCounter> | undefined;
  let missingOnFirstLoad = false;
  const attempts = { check: 0, advance: 0 };
  let behind = false;
  // Set only when this page's own fresh (value 0) check found an existing pod record.
  let freshBehind: CounterSnapshot | undefined;
  let queue = Promise.resolve<CounterStatus>("unverifiable");
  const request: CounterRequest = (operation, local) => {
    queue = queue.then(async () => {
      if (behind) return "local-behind";
      if (!local || (operation !== "check" && operation !== "advance")) return "unverifiable";
      const { value, commitment, previous } = local;
      if (
        !Number.isSafeInteger(value) ||
        value < 0 ||
        !(isLedgerCommitment(commitment) || (value === 0 && commitment === "")) ||
        (value === 0
          ? previous !== null
          : value === 1
            ? previous !== ""
            : !isLedgerCommitment(previous))
      )
        return "unverifiable";
      try {
        ready ??= createPodMonotonicCounter(options).then(
          async (counter) => {
            await counter.probeConditionalWrites();
            return counter;
          },
          (error: unknown) => {
            // Discovery can retry. A probe result is retained for this session.
            ready = undefined;
            throw error;
          },
        );
        const counter = await ready;
        const result = await counter.check({ value, commitment }, verification);
        if (result.status === "local-behind") {
          behind = true;
          freshBehind = operation === "check" && value === 0 ? result.remote : undefined;
          return "local-behind";
        }
        if (result.status === "missing") {
          if (operation !== "check" || commitment !== "" || previous !== null)
            return "unverifiable";
          missingOnFirstLoad = true;
          return "missing";
        }
        if (result.status === "in-sync") return operation === "check" ? "in-sync" : "unverifiable";

        const expected =
          result.status === "local-ahead" &&
          result.remote.value === value - 1 &&
          result.remote.commitment === previous
            ? result.remote
            : result.status === "unverifiable" &&
                missingOnFirstLoad &&
                operation === "advance" &&
                value === 1 &&
                previous === ""
              ? { value: 0, etag: null }
              : undefined;
        // The signed predecessor must match. Never skip a value or repeat a recovery write.
        if (!expected || attempts[operation] >= value) return "unverifiable";
        attempts[operation] = value;
        let written = false;
        try {
          await counter.advance(expected, { value, commitment }, verification);
          written = true;
        } catch {
          // An uncertain or conflicting PUT may have committed. Verify the winning record.
        }
        const observed = await counter.check({ value, commitment }, verification);
        behind = observed.status === "local-behind";
        if (behind) return "local-behind";
        return observed.status === "in-sync" && (written || operation === "check")
          ? "in-sync"
          : "unverifiable";
      } catch {
        return "unverifiable";
      }
    });
    return queue;
  };
  const retire: CounterRetire = () => {
    const retired = queue.then(async (): Promise<CounterCheckpoint | undefined> => {
      if (!freshBehind || !ready) return undefined;
      // One attempt per fresh check: a failure needs a reload and a new explicit request.
      const shown = freshBehind;
      freshBehind = undefined;
      try {
        const counter = await ready;
        const observed = await counter.read();
        if (!observed || observed.writer !== expectedWriter || observed.value < 1) return undefined;
        // The confirmation applies only to the session we found before showing the warning.
        // The conditional write below protects the remaining gap between this read and the PUT.
        if (
          observed.value !== shown.value ||
          observed.commitment !== shown.commitment ||
          observed.etag !== shown.etag
        )
          return undefined;
        if (observed.value === Number.MAX_SAFE_INTEGER) return undefined;
        const checkpoint = {
          value: observed.value + 1,
          // Commits to the retired record, so the new chain names the session it replaced.
          commitment: await sha256([
            "errand-test-real-retired-session",
            binding,
            observed.value,
            observed.commitment,
          ]),
          previous: observed.commitment,
        };
        // The write is conditional on the observed ETag: a concurrent advance wins.
        await counter.advance(
          { value: observed.value, etag: observed.etag },
          { value: checkpoint.value, commitment: checkpoint.commitment },
          verification,
        );
        const confirmed = await counter.check(checkpoint, verification);
        if (confirmed.status !== "in-sync") return undefined;
        behind = false;
        missingOnFirstLoad = false;
        return checkpoint;
      } catch {
        return undefined;
      }
    });
    queue = retired.then(
      (checkpoint) => (checkpoint ? "in-sync" : "unverifiable"),
      () => "unverifiable",
    );
    return retired;
  };
  return { binding, request, retire };
}
