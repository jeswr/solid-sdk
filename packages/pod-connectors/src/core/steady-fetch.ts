// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
/**
 * A pod transport that waits when the server says it is busy (429 or 503) instead of failing the
 * import. It never sends more requests at a time than its caller does.
 */
import { snapshotFetchInput } from "@jeswr/guarded-fetch";
import { isCompletedPut, ResourceWriteError } from "../pod/resource.js";
import { IntegrationAuthError } from "./errors.js";
import { isStrongEtag } from "./pod-writer-policy.js";

const TRIES = 5;
/** Without `Retry-After`: 1, 2, 4, then 8 seconds. */
const FIRST_WAIT_MS = 1_000;
/** A server that wants longer than this gets it from the person, who can carry on later. */
const LONGEST_WAIT_MS = 30_000;
/** All waits of one writer or set of checks, within any `WINDOW_MS`. */
const MOST_WAITING_MS = 10 * 60_000;
const WINDOW_MS = 60 * 60_000;

/** What `Retry-After` asks for in milliseconds: seconds, or an HTTP date. */
function askedToWait(response: Response): number {
  const value = response.headers.get("retry-after")?.trim() ?? "";
  const wait = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - Date.now();
  return Number.isNaN(wait) ? 0 : wait;
}

function sleep(ms: number, stop: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const leave = () => {
      clearTimeout(timer);
      reject(stop.reason);
    };
    const timer = setTimeout(() => {
      stop.removeEventListener("abort", leave);
      resolve();
    }, ms);
    stop.addEventListener("abort", leave, { once: true });
  });
}

const discard = (response: Response | undefined) => void response?.body?.cancel().catch(() => {});

class WrongResource extends Error {}

export type SteadyFetch = typeof fetch & {
  /**
   * The same transport, with `check` run after every wait and just before the request is sent
   * again. What was proven before the wait may no longer hold. A rejection is the answer.
   */
  readonly rechecking: (
    check: () => Promise<unknown> | undefined,
    /** A PUT may have reached the pod without a usable reply, including during cancellation. */
    unconfirmedPut?: () => Promise<void>,
  ) => typeof fetch;
};

/** Share the rolling limit even when cleanup needs an independent cancellation signal. */
export class WaitBudget {
  // Even with concurrent requests, at most 600 one-second waits fit in the rolling hour.
  private waits: { at: number; ms: number }[] = [];

  async pause(response: Response, attempt: number, stop: AbortSignal): Promise<boolean> {
    const wait = Math.max(askedToWait(response), FIRST_WAIT_MS * 2 ** (attempt - 1));
    const now = Date.now();
    this.waits = this.waits.filter(({ at }) => now - at < WINDOW_MS);
    const waited = this.waits.reduce((sum, { ms }) => sum + ms, 0);
    if (wait > LONGEST_WAIT_MS || waited + wait > MOST_WAITING_MS) return false;
    stop.throwIfAborted();
    this.waits.push({ at: now, ms: wait });
    await sleep(wait, stop);
    return true;
  }
}

async function recheck(check: () => Promise<unknown> | undefined, stop: AbortSignal) {
  let leave!: () => void;
  const cancelled = new Promise<never>((_, reject) => {
    leave = () => reject(stop.reason);
    stop.addEventListener("abort", leave, { once: true });
  });
  try {
    await Promise.race([check(), cancelled]);
  } finally {
    stop.removeEventListener("abort", leave);
  }
}

/**
 * Sends a request again, up to four times, when the server answers 429 or 503. A 429 was not
 * carried out, so anything may be sent again. A 503 can come from a gateway after the pod has
 * carried the request out, so of the writes only a PUT with a precondition is sent again, and
 * only when a HEAD shows that the document is still as that precondition expects. If the repeated
 * PUT then answers 412, whose version is stored is unknown: the answer is the 503, never a 412
 * that reads as "it was there already".
 *
 * `signal` ends a wait, as does the request's own signal.
 */
export function createSteadyFetch(
  transport: typeof fetch,
  signal?: AbortSignal,
  budget = new WaitBudget(),
): SteadyFetch {
  const sending =
    (
      check?: () => Promise<unknown> | undefined,
      unconfirmedPut?: () => Promise<void>,
    ): typeof fetch =>
    async (target, options) => {
      const { input, init, url } = snapshotFetchInput(target, options, {
        forward: true,
        initSemantics: "direct",
      });
      const request = input instanceof Request ? input : undefined;
      const method = (init?.method ?? request?.method ?? "GET").toUpperCase();
      const reads = method === "GET" || method === "HEAD";
      const redirect = init?.redirect ?? request?.redirect ?? "follow";
      const own = init && "signal" in init ? init.signal : request?.signal;
      const stop = AbortSignal.any([...(own ? [own] : []), ...(signal ? [signal] : [])]);
      const headers = new Headers(init?.headers ?? request?.headers);
      // The caller can reuse an init object or a buffer as soon as fetch starts. All attempts
      // must still carry the bytes and preconditions used for the first one.
      if (init?.headers) init.headers = Object.fromEntries(headers);
      if (init) {
        const body = init.body;
        if (ArrayBuffer.isView(body))
          init.body = new Uint8Array(body.buffer, body.byteOffset, body.byteLength).slice();
        else if (body instanceof ArrayBuffer) init.body = body.slice(0);
        else if (body instanceof URLSearchParams) init.body = new URLSearchParams(body);
      }
      const expected = headers.get("if-match");
      const creates = headers.get("if-none-match") === "*";
      const conditionalPut = method === "PUT" && (creates || isStrongEtag(expected));
      const repeatable =
        !request?.body &&
        !(init?.body instanceof ReadableStream) &&
        !(init?.body instanceof FormData);

      /** The condition still holds now. A slow first PUT can still arrive after this HEAD. */
      async function notCarriedOut(): Promise<boolean> {
        const head = await steady(url, {
          method: "HEAD",
          redirect: "error",
          cache: "no-cache",
          signal: stop,
        }).catch((error) => {
          if (error instanceof WrongResource) return undefined;
          throw error;
        });
        if (!head) return false;
        discard(head);
        return creates
          ? head.status === 404 || head.status === 410
          : head.status === 200 && head.headers.get("etag") === expected;
      }

      let unsure: Response | undefined;
      let pending: Response | undefined;
      let mayHaveStored = false;
      async function send(): Promise<Response> {
        for (let attempt = 1; ; attempt++) {
          stop.throwIfAborted();
          mayHaveStored = method === "PUT";
          let response: Response;
          try {
            response = await transport(input, init);
          } catch (error) {
            // Credential acquisition can fail before dispatch. Keep that
            // refusal unless an earlier attempt might have reached the pod.
            if (!unsure && error instanceof IntegrationAuthError) mayHaveStored = false;
            throw error;
          }
          pending = response;
          // Host transports can follow a redirect internally. Another document's
          // version or 404 cannot authorize cleanup or prove this file is gone.
          if (
            (method !== "GET" || redirect !== "follow") &&
            (response.redirected ||
              (response.url && response.url.split("#", 1)[0] !== url.split("#", 1)[0]))
          )
            throw new WrongResource("The pod replied for another resource.");
          if (unsure && response.status === 412) {
            discard(response);
            return unsure;
          }
          // A queued replacement may still expose the previous, private
          // version to every confirmation HEAD. It cannot advance the import.
          // The storage adapter uses 205 for a completed replacement.
          // Keep the stricter receipt check for permission to clean up a creation.
          if (
            mayHaveStored &&
            response.ok &&
            response.status !== 205 &&
            !isCompletedPut(response.status)
          )
            throw new ResourceWriteError(url, response.status);
          // A refusal settles this attempt only. A previous 503 can still
          // expose the same bytes until a successful retry takes its place.
          mayHaveStored &&=
            response.status >= 500 || response.status === 408 || (!!unsure && !response.ok);
          const busy = response.status === 429 || response.status === 503;
          const probe = response.status === 503 && !reads;
          if (
            !busy ||
            !repeatable ||
            attempt === TRIES ||
            (probe && !conditionalPut) ||
            !(await budget.pause(response, attempt, stop)) ||
            (probe && !(await notCarriedOut()))
          ) {
            discard(unsure);
            return response;
          }
          if (probe) {
            discard(unsure);
            unsure = response;
          } else discard(response);
          mayHaveStored = !!unsure;
          pending = undefined;
          stop.throwIfAborted();
          if (check) await recheck(check, stop);
        }
      }
      try {
        return await send().finally(() => (mayHaveStored ? unconfirmedPut?.() : undefined));
      } catch (error) {
        // No response is going back to the caller after a failed probe, guard or retry.
        discard(pending);
        discard(unsure);
        throw error;
      }
    };
  const steady = sending();
  return Object.assign(steady, { rechecking: sending });
}
