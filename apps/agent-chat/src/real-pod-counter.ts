// AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-wire)
import {
  createPodMonotonicCounter,
  type PodMonotonicCounterOptions,
} from "@jeswr/pod-monotonic-counter";
import {
  type BoundCounter,
  type CounterRequest,
  type CounterStatus,
  isLedgerCommitment,
} from "./engine/pod-counter.js";

/** One instance per signed-in pod per page. Never exposes the storage client or remote ETags. */
export async function createRealPodCounter(
  options: PodMonotonicCounterOptions,
): Promise<BoundCounter> {
  const { url, writer: expectedWriter } = options;
  const encoded = new TextEncoder().encode(JSON.stringify([new URL(url).href, expectedWriter]));
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", encoded));
  const binding = `sha-256:${Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
  const verification = { expectedWriter };
  let ready: ReturnType<typeof createPodMonotonicCounter> | undefined;
  let missingOnFirstLoad = false;
  const attempts = { check: 0, advance: 0 };
  let behind = false;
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
  return { binding, request };
}
