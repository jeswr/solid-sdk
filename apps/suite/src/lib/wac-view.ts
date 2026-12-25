// AUTHORED-BY Claude Opus 5.6
import { createWacView, wacViewRefusal } from "@jeswr/pod-access";
import { changesSoFar } from "./session/pod-changes";

type Fetch = typeof globalThis.fetch;
const views = new WeakMap<Fetch, Map<string, Fetch>>();
const transports = new WeakMap<Fetch, Fetch>();

/** The transport a view was made from, or `fetch` itself: what per-session state is kept under. */
export const viewedTransport = (fetch: Fetch): Fetch => transports.get(fetch) ?? fetch;

/**
 * The session's transport for code that reads and writes access rules as WAC documents. On a pod
 * with ACP it shows them as WAC (see `createWacView`); on any other pod it changes nothing. There
 * is one view per transport and pod, so what it has learnt about the server is learnt once. A
 * storage that is not a folder has no folder rules to translate, and keeps its transport.
 */
export function wacView(fetch: Fetch, storageUrl: string): Fetch {
  if (!storageUrl.endsWith("/")) return fetch;
  let byPod = views.get(fetch);
  if (!byPod) {
    byPod = new Map();
    views.set(fetch, byPod);
  }
  let view = byPod.get(storageUrl);
  if (!view) {
    view = createWacView({
      fetch,
      root: storageUrl,
      publicFetch: (input, init) => globalThis.fetch(input, init),
      changes: changesSoFar,
    });
    byPod.set(storageUrl, view);
    // A view given back here is already one.
    views.set(view, new Map([[storageUrl, view]]));
    transports.set(view, fetch);
  }
  return view;
}

const REFUSALS: Partial<Record<NonNullable<ReturnType<typeof wacViewRefusal>>, string>> = {
  open: "Your storage lets anyone read everything in it, so sharing can't be managed here.",
  inherited: "A folder above this one gives that access. Change that folder's sharing instead.",
  unsupported: "This has access rules that can't be shown or changed here.",
  unavailable: "The access rules for this couldn't be read. Try again.",
};
/** Why the view refused, asked of the causes too because apps wrap a refusal in their own errors. */
export function refusalOf(error: unknown): ReturnType<typeof wacViewRefusal> {
  let current = error;
  for (let depth = 0; depth < 8 && current instanceof Error; depth++) {
    const refusal = wacViewRefusal(current);
    if (refusal) return refusal;
    current = current.cause;
  }
}
/** What to tell someone when the view refused, or undefined when `error` has another reason. */
export function refusalMessage(error: unknown): string | undefined {
  const refusal = refusalOf(error);
  return refusal && REFUSALS[refusal];
}
