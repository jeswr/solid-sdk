// AUTHORED-BY GPT-6.3 Astra
export type PauseReason = "signin" | "network" | "busy" | "quota" | "storage";

export class PauseError extends Error {
  constructor(
    readonly reason: PauseReason,
    message: string,
    readonly resourceUrl?: string,
  ) {
    super(message);
  }
}

function networkFailure(error: Error): boolean {
  return (
    error.name === "NetworkError" ||
    error.name === "TimeoutError" ||
    (error.constructor === TypeError &&
      /failed to fetch|fetch failed|load failed|network|offline|connection|terminated/i.test(
        error.message,
      ))
  );
}

/** Access checks preserve causes while adding the name of the protected resource. */
export function pauseFor(error: unknown): PauseError | undefined {
  const visited = new Set<Error>();
  for (let cause = error; cause instanceof Error && !visited.has(cause); cause = cause.cause) {
    visited.add(cause);
    if (cause instanceof PauseError) return cause;
    // An account-bound fetch can expire before sending the HTTP request.
    if (
      ("status" in cause && cause.status === 401) ||
      cause.name === "SessionSupersededError" ||
      cause.message === "Account session is unavailable"
    )
      return new PauseError("signin", cause.message);
    if (networkFailure(cause)) return new PauseError("network", cause.message);
  }
  return undefined;
}

export const TRIES = 3;
const MAX_WAIT = 30_000;
const temporary = new Set([408, 425, 429, 500, 502, 503, 504]);
export const isTemporary = (status: number) => temporary.has(status);
const busy = () => new PauseError("busy", "The pod asked us to wait");

function delay(attempt: number, response?: Response) {
  const retry = response?.headers.get("retry-after")?.trim();
  let minimum = 0;
  if (retry) {
    minimum = /^\d+$/.test(retry) ? Number(retry) * 1000 : Date.parse(retry) - Date.now();
    if (minimum > MAX_WAIT) throw busy(); // Never retry sooner than the server asked.
  }
  return Math.max(minimum || 0, Math.round(125 * 2 ** attempt * (1 + Math.random())));
}

export function backoff(attempt: number, signal?: AbortSignal | null, response?: Response) {
  signal?.throwIfAborted();
  const ms = delay(attempt, response);
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", abort);
      resolve();
    }, ms);
    function abort() {
      clearTimeout(timer);
      reject(signal?.reason);
    }
    signal?.addEventListener("abort", abort, { once: true });
  });
}

/**
 * A probe returns the observed outcome. Only a positive check that the original
 * precondition still holds may return undefined and permit another write.
 */
export async function withRetries(
  url: string,
  request: () => Promise<Response>,
  signal?: AbortSignal | null,
  probe?: (lostReply: boolean) => Promise<Response | undefined>,
  beforeRetry?: () => Promise<void>,
): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    signal?.throwIfAborted();
    let response: Response | undefined;
    let lost: PauseError | undefined;
    try {
      response = await request();
      if (!isTemporary(response.status)) return response;
    } catch (error) {
      signal?.throwIfAborted();
      if (!(error instanceof Error) || !networkFailure(error)) throw error;
      lost = new PauseError("network", error.message);
    }
    const last = attempt === TRIES - 1;
    if (!last) {
      await response?.body?.cancel();
      await backoff(attempt, signal, response);
    }
    if (probe) {
      signal?.throwIfAborted();
      const observed = await probe(!!lost);
      if (observed) return observed;
    }
    if (last) {
      if (lost) throw lost;
      // A particular file can keep causing a 500. A gateway timeout,
      // rate limit or unavailable service calls for one pause instead.
      const reply = response as Response;
      if (reply.status === 500) return reply;
      throw new PauseError("busy", `Pod request failed (${reply.status})`, url);
    }
    await beforeRetry?.();
  }
}
