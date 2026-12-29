// AUTHORED-BY Claude Sonnet 5.5
// AUTHORED-BY GPT 6.2 Astra (Codex)
import { abortable, fail } from "./errors.js";
import type { ExposureQuestion, ExposureState } from "./exposure.js";
import type { MediaStoreOptions } from "./types.js";

export function createExposureGate(
  options: Pick<
    MediaStoreOptions<unknown, unknown>,
    "exposure" | "allowUnknownExposureFor" | "exposureTtlMs" | "now"
  >,
) {
  const now = options.now ?? Date.now;
  const exposureTtlMs = options.exposureTtlMs ?? 60_000;
  const privateUntil = new Map<string, number>();
  /**
   * Ask the probe about one container. Only a clear answer is reported as one: a missing probe,
   * a probe that throws and any value but the three states are `failed`, which no override can
   * lift (the override is for a probe that says `unknown` itself, such as the LWS adapter).
   */
  async function exposureOf(
    target: string,
    signal: AbortSignal | undefined,
    question?: ExposureQuestion,
  ): Promise<ExposureState | "failed"> {
    const probe = options.exposure;
    if (probe === undefined) return "failed";
    let state: ExposureState | "failed";
    try {
      const answer = await abortable(
        signal,
        question ? probe(target, signal, question) : probe(target, signal),
      );
      state =
        answer === "private" || answer === "exposed" || answer === "unknown" ? answer : "failed";
    } catch (cause) {
      if (signal?.aborted) throw cause;
      state = "failed";
    }
    // What a new member would inherit says nothing about the container itself.
    if (state === "private" && !question) privateUntil.set(target, now() + exposureTtlMs);
    return state;
  }

  /**
   * The per-container override, asked fresh on every refusal for `target` (never cached, never
   * shared between containers). A throw, a rejection or any value but `true` is a no.
   */
  async function unknownAllowed(target: string, signal: AbortSignal | undefined): Promise<boolean> {
    const allow = options.allowUnknownExposureFor;
    if (typeof allow !== "function") return false;
    try {
      return (await abortable(signal, Promise.resolve(allow(target)))) === true;
    } catch (cause) {
      if (signal?.aborted) throw cause;
      return false;
    }
  }

  /** Refuse a write into `target` unless it is known private (or `unknown` and allowed for it). */
  async function requireNotExposed(target: string, signal: AbortSignal | undefined): Promise<void> {
    if ((privateUntil.get(target) ?? 0) > now()) return;
    const state = await exposureOf(target, signal);
    if (state === "exposed") throw fail("exposed", "library-exposed");
    if (state === "failed" || (state === "unknown" && !(await unknownAllowed(target, signal)))) {
      throw fail("exposed", "exposure-unknown");
    }
  }

  return { exposureOf, requireNotExposed, unknownAllowed };
}
