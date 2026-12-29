// AUTHORED-BY Codex GPT-6
import { AsyncLocalStorage } from "node:async_hooks";
import { PrivateWriteError } from "@jeswr/pkg-memory";
import { limitedBody, mediaType, RDF_MEDIA_TYPES } from "./content.js";
import { requireAuxiliaryMutationAccess, requireGenericPodAccess } from "./personal-data.js";
import type { PodPort } from "./pod-port.js";

// Limits travel through the normal PodPort methods, including decorators. Only
// the fetch adapter consumes this context; callers never recover its transport.
const operations = new AsyncLocalStorage<(fetcher: typeof fetch) => typeof fetch>();
interface OperationState {
  signal: AbortSignal;
  pending: number;
  progress?: () => void;
  pauseStall?: () => void;
}
const privateWrites = new AsyncLocalStorage<OperationState>();

/** The transport deadline must report an unconfirmed private PUT even if a
 * decorated port does not observe cancellation. Never start one after timeout. */
export function beginPrivateWrite() {
  const state = privateWrites.getStore();
  if (!state) return undefined;
  state.signal.throwIfAborted();
  state.pending++;
  return () => {
    state.pending--;
  };
}
type ReadMode = "complete" | "fetch" | "fetch-complete" | "authorization";
const readModes = new AsyncLocalStorage<ReadMode>();
const dataAccess = new AsyncLocalStorage<
  (url: string, mutation?: boolean, mutationAlias?: boolean) => void
>();

/** Personal access is internal; profile discovery still excludes the memory area. */
export function withPodDataAccess<T>(
  pod: PodPort,
  personal: boolean | "profile-discovery",
  operation: () => T,
  auxiliaries?: ReadonlySet<string>,
): T {
  return dataAccess.run(
    personal === true
      ? () => {}
      : (url, mutation, mutationAlias) => {
          requireGenericPodAccess(pod, url, mutation, personal === "profile-discovery");
          if ((mutation || mutationAlias) && auxiliaries)
            requireAuxiliaryMutationAccess(url, auxiliaries);
        },
    operation,
  );
}

export const POD_READ_TIMEOUT_MS = 5000;
export const POD_WRITE_TIMEOUT_MS = 30_000;

/** Only known native reads may omit bodies or receive a truncated fetch prefix. */
export function withPodReadMode<T>(mode: ReadMode, operation: () => T): T {
  return readModes.run(mode, operation);
}

export function podReadMode(): ReadMode {
  return readModes.getStore() ?? "complete";
}

/** Memory and context setup each provision and validate several resources.
 * Give each step the normal stall limit, with a fixed cap on the whole write. */
export function withPodWriteLimits<T>(operation: () => Promise<T>): Promise<T> {
  return withPodReadLimits(operation, "write");
}

/** Unwind the lock even when a decorated port ignores cancellation of a read.
 * A mutation must settle before the store is allowed to release its lock. */
export async function podStep<T>(operation: () => Promise<T>, mutation = false): Promise<T> {
  const state = privateWrites.getStore();
  if (!state) return operation();
  const { signal } = state;
  signal.throwIfAborted();
  let stop: (() => void) | undefined;
  try {
    if (mutation) return await operation();
    const aborted = new Promise<never>((_, reject) => {
      stop = () => reject(signal.reason);
      signal.addEventListener("abort", stop, { once: true });
    });
    return await Promise.race([operation(), aborted]);
  } finally {
    if (stop) signal.removeEventListener("abort", stop);
    if (!signal.aborted) state.progress?.();
  }
}

/** Only for verifying or conditionally releasing this call's own mutex. Keep
 * the caller's authorization and the normal read limits, with a fresh signal. */
export async function withLockCleanup<T>(operation: () => Promise<T>): Promise<T> {
  // Cleanup has its own stall limit. Let it report a lost release without
  // racing the previous step's timer. The overall write limit stays in force.
  const outer = privateWrites.getStore();
  outer?.pauseStall?.();
  try {
    return await operations.exit(() => withPodReadLimits(operation));
  } finally {
    if (!outer?.signal.aborted) outer?.progress?.();
  }
}

/** One deadline and bounded transport for the initial read and all projection reads. */
export async function withPodReadLimits<T>(
  operation: () => Promise<T>,
  mode?: "write",
): Promise<T> {
  // Search supplies its own (possibly tighter) deadline and streaming budget.
  if (hasPodFetchLimits()) return operation();
  const controller = new AbortController();
  const state: OperationState = { signal: controller.signal, pending: 0 };
  let timer: ReturnType<typeof setTimeout> | undefined;
  let overall: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_resolve, reject) => {
    const expire = () => {
      controller.abort();
      reject(
        state.pending ? new PrivateWriteError(false) : new Error("Pod read deadline reached."),
      );
    };
    timer = setTimeout(expire, POD_READ_TIMEOUT_MS);
    if (mode === "write") {
      overall = setTimeout(expire, POD_WRITE_TIMEOUT_MS);
      state.progress = () => {
        if (timer) timer.refresh();
        else timer = setTimeout(expire, POD_READ_TIMEOUT_MS);
      };
      state.pauseStall = () => {
        clearTimeout(timer);
        timer = undefined;
      };
    }
  });
  try {
    return await Promise.race([
      privateWrites.run(state, () =>
        withPodFetchLimits((fetcher) => boundedFetch(fetcher, controller.signal), operation),
      ),
      deadline,
    ]);
  } finally {
    clearTimeout(timer);
    clearTimeout(overall);
    controller.abort();
  }
}

function boundedFetch(fetcher: typeof fetch, operationSignal: AbortSignal): typeof fetch {
  return async (input, init) => {
    const suppliedSignal = init?.signal ?? (input instanceof Request ? input.signal : null);
    const signal = suppliedSignal
      ? AbortSignal.any([suppliedSignal, operationSignal])
      : operationSignal;
    signal.throwIfAborted();
    const response = await fetcher(input, { ...init, signal });
    if (signal.aborted) {
      void response.body?.cancel().catch(() => {});
      signal.throwIfAborted();
    }
    // Scope/status checks own redirects and errors. Metadata/mutation responses
    // are not resource reads; preserve null-body statuses such as DELETE 205.
    const method = (
      init?.method ?? (input instanceof Request ? input.method : "GET")
    ).toUpperCase();
    if (!response.ok || method !== "GET" || response.status === 204 || response.status === 205)
      return response;
    const mode = podReadMode();
    const contentType = mediaType(response.headers.get("content-type"));
    let body: Uint8Array | null = null;
    if (
      (mode === "authorization" && !RDF_MEDIA_TYPES.has(contentType)) ||
      (mode === "fetch" && !RDF_MEDIA_TYPES.has(contentType) && !contentType.startsWith("text/"))
    ) {
      void response.body?.cancel().catch(() => {});
    } else {
      const limited = await limitedBody(response, signal, mode === "fetch");
      signal.throwIfAborted();
      if (limited.truncated && mode !== "fetch") {
        throw new Error("Resource exceeds the bounded read limit.");
      }
      body = limited.bytes;
    }
    const bounded = new Response(body === null ? null : new Uint8Array(body), {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
    });
    Object.defineProperty(bounded, "url", { value: response.url });
    Object.defineProperty(bounded, "redirected", { value: response.redirected });
    return bounded;
  };
}

export function withPodFetchLimits<T>(
  wrap: (fetcher: typeof fetch) => typeof fetch,
  operation: () => T,
): T {
  return operations.run(wrap, operation);
}

export function podOperationFetch(fetcher: typeof fetch): typeof fetch {
  const bounded = operations.getStore()?.(fetcher) ?? fetcher;
  const check = dataAccess.getStore();
  if (!check) return bounded;
  return async (input, init) => {
    const url = input instanceof Request ? input.url : input.toString();
    const method = (
      init?.method ?? (input instanceof Request ? input.method : "GET")
    ).toUpperCase();
    const mutation = !["GET", "HEAD", "OPTIONS"].includes(method);
    check(url, mutation);
    const response = await bounded(input, init);
    try {
      if (response.url) check(response.url, mutation);
      const location = response.headers.get("location");
      if (response.status >= 300 && response.status < 400 && location)
        // Mutations never follow redirects. Ancestor mutation checks apply to
        // actual requests; still refuse a redirect advertising protected data.
        check(new URL(location, response.url || url).href, false, mutation);
    } catch (error) {
      void response.body?.cancel().catch(() => {});
      throw error;
    }
    return response;
  };
}

export function hasPodFetchLimits(): boolean {
  return operations.getStore() !== undefined;
}
