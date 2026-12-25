// AUTHORED-BY GPT-6.3 Astra
/** The caller disposes the parent listener and timer as soon as its read finishes. */
export function deadline(ms: number, parent?: AbortSignal) {
  const controller = new AbortController();
  const cancel = () => controller.abort(parent?.reason);
  if (parent?.aborted) cancel();
  else parent?.addEventListener("abort", cancel, { once: true });
  const timer = setTimeout(
    () => controller.abort(new DOMException("Timed out", "TimeoutError")),
    ms,
  );
  return {
    signal: controller.signal,
    dispose() {
      clearTimeout(timer);
      parent?.removeEventListener("abort", cancel);
    },
  };
}

type Subscription = [WeakRef<AbortSignal>, EventListener];
function detach(listeners: Subscription[]) {
  for (const [source, listener] of listeners)
    source.deref()?.removeEventListener("abort", listener);
}
// A session spans thousands of requests. Its signal must not retain a completed
// request's controller, nor may a live request lose its link to sign-out.
function relay(to: WeakRef<AbortController>): EventListener {
  return (event) => to.deref()?.abort((event.target as AbortSignal).reason);
}
function signalCombiner() {
  const lifetime = new WeakMap<
    AbortSignal,
    { controller: AbortController; parents: Set<AbortSignal> }
  >();
  const cleanup = new FinalizationRegistry(detach);
  return (signals: Iterable<AbortSignal>) => {
    const parents = new Set(signals);
    const controller = new AbortController();
    const { signal } = controller;
    for (const parent of parents)
      if (parent.aborted) {
        controller.abort(parent.reason);
        return signal;
      }
    const forward = relay(new WeakRef(controller));
    const listeners: Subscription[] = [];
    for (const parent of parents) {
      parent.addEventListener("abort", forward, { once: true });
      listeners.push([new WeakRef(parent), forward]);
    }
    lifetime.set(signal, { controller, parents });
    cleanup.register(signal, listeners, signal);
    signal.addEventListener(
      "abort",
      () => {
        cleanup.unregister(signal);
        detach(listeners);
        lifetime.delete(signal);
      },
      { once: true },
    );
    return signal;
  };
}

/** Run before constructing any sign-in clients. The shared clients also use signal composition. */
export function prepareBrowser() {
  try {
    if (
      !globalThis.indexedDB ||
      !navigator.locks?.request ||
      !globalThis.crypto?.subtle ||
      typeof crypto.randomUUID !== "function" ||
      typeof URL.canParse !== "function" ||
      typeof AbortSignal.timeout !== "function" ||
      typeof AbortSignal.prototype.throwIfAborted !== "function"
    )
      return false;
    if (typeof AbortSignal.any !== "function")
      Object.defineProperty(AbortSignal, "any", {
        value: signalCombiner(),
        configurable: true,
        writable: true,
      });
    return true;
  } catch {
    return false;
  }
}
