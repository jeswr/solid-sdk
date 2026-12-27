// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
/**
 * A pod transport that waits when the server says it is busy (429 or 503) instead of failing the
 * import. It never sends more requests at a time than its caller does.
 */
import { isStrongEtag } from "./pod-writer-policy.js";

const TRIES = 5;
/** Without `Retry-After`: 1, 2, 4, then 8 seconds. */
const FIRST_WAIT_MS = 1_000;
/** A server that wants longer than this gets it from the person, who can carry on later. */
const LONGEST_WAIT_MS = 30_000;
/** All waits of one transport together, within any `WINDOW_MS`: hosts can keep one for weeks. */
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

export type SteadyFetch = typeof fetch & {
  /**
   * The same transport, with `check` run after every wait and just before the request is sent
   * again. What was proven before the wait may no longer hold. A rejection is the answer.
   */
  readonly rechecking: (check: () => Promise<unknown> | undefined) => typeof fetch;
};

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
export function createSteadyFetch(transport: typeof fetch, signal?: AbortSignal): SteadyFetch {
  // Even with concurrent requests, at most 600 one-second waits fit in the rolling hour.
  let waits: { at: number; ms: number }[] = [];

  /** Wait as long as this answer asks for, or not at all (false) when that is too long. */
  async function pause(response: Response, attempt: number, stop: AbortSignal): Promise<boolean> {
    const wait = Math.max(askedToWait(response), FIRST_WAIT_MS * 2 ** (attempt - 1));
    const now = Date.now();
    waits = waits.filter(({ at }) => now - at < WINDOW_MS);
    const waited = waits.reduce((sum, { ms }) => sum + ms, 0);
    if (wait > LONGEST_WAIT_MS || waited + wait > MOST_WAITING_MS) return false;
    stop.throwIfAborted();
    waits.push({ at: now, ms: wait });
    await sleep(wait, stop);
    return true;
  }

  const sending =
    (check?: () => Promise<unknown> | undefined): typeof fetch =>
    async (input, init) => {
      const request = input instanceof Request ? input : undefined;
      const method = (init?.method ?? request?.method ?? "GET").toUpperCase();
      const reads = method === "GET" || method === "HEAD";
      const own = init?.signal ?? request?.signal;
      const stop = AbortSignal.any([...(own ? [own] : []), ...(signal ? [signal] : [])]);
      const headers = new Headers(init?.headers ?? request?.headers);
      const expected = headers.get("if-match");
      const creates = headers.get("if-none-match") === "*";
      const conditionalPut = method === "PUT" && (creates || isStrongEtag(expected));
      const repeatable = !request?.body && !(init?.body instanceof ReadableStream);

      /** Whether a PUT that was answered with 503 can only have left things as they were. */
      async function notCarriedOut(): Promise<boolean> {
        const head = await steady(request?.url ?? String(input), {
          method: "HEAD",
          redirect: "error",
          cache: "no-cache",
          signal: stop,
        });
        discard(head);
        return creates
          ? head.status === 404 || head.status === 410
          : head.ok && head.headers.get("etag") === expected;
      }

      let unsure: Response | undefined;
      let pending: Response | undefined;
      try {
        for (let attempt = 1; ; attempt++) {
          const response = await transport(input, init);
          if (unsure && response.status === 412) {
            discard(response);
            return unsure;
          }
          pending = response;
          const busy = response.status === 429 || response.status === 503;
          const probe = response.status === 503 && !reads;
          if (
            !busy ||
            !repeatable ||
            attempt === TRIES ||
            (probe && !conditionalPut) ||
            !(await pause(response, attempt, stop)) ||
            (probe && !(await notCarriedOut()))
          ) {
            discard(unsure);
            return response;
          }
          if (probe) {
            discard(unsure);
            unsure = response;
          } else discard(response);
          pending = undefined;
          stop.throwIfAborted();
          await check?.();
          stop.throwIfAborted();
        }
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
