// AUTHORED-BY Claude Opus 5.6
import { createWacView } from "@jeswr/pod-access";

type Fetch = typeof globalThis.fetch;
const views = new WeakMap<Fetch, Map<string, Fetch>>();

/**
 * The session's transport for code that reads and writes access rules as WAC documents. On a pod
 * with ACP it shows them as WAC (see `createWacView`); on any other pod it changes nothing. There
 * is one view per transport and pod, so what it has learnt about the server is learnt once.
 */
export function wacView(fetch: Fetch, storageUrl: string): Fetch {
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
    });
    byPod.set(storageUrl, view);
    // A view given back here is already one.
    views.set(view, new Map([[storageUrl, view]]));
  }
  return view;
}
