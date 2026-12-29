// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
import { createWacView, wacViewRefusal } from "@jeswr/pod-access";
import { parseLinkHeaders } from "@jeswr/storage-capabilities";
import { changesSoFar } from "./session/pod-changes";

type Fetch = typeof globalThis.fetch;
const views = new WeakMap<Fetch, Map<string, Fetch>>();
const transports = new WeakMap<Fetch, Fetch>();

/** The transport a view was made from, or `fetch` itself: what per-session state is kept under. */
export const viewedTransport = (fetch: Fetch): Fetch => transports.get(fetch) ?? fetch;

function folderAccess(folder: string, response: Response) {
  if (response.redirected || (response.url && response.url !== folder)) return;
  if (!response.ok && response.status !== 404) return;
  const links = parseLinkHeaders(response.headers.get("link"), folder, {
    onOverflow: "throw",
    onMalformed: "throw",
    maxResolvedBytes: 1024 * 1024,
  }).filter(
    ({ rel }) =>
      rel.includes("acl") || rel.includes("http://www.w3.org/ns/solid/acp#accessControl"),
  );
  if (links.length === 1 && links[0]?.context === folder) return links[0].target;
}

/** The translator remembers where each folder's rules live. A fresh GET at
 * yesterday's address, even a 404, says nothing about the rules in force now.
 * Check the advertised address alongside reads of inherited policies. */
function checkFolderLinks(fetch: Fetch, root: string): Fetch {
  const folders = new Map<string, string>();
  return async (input, init) => {
    const request = input instanceof Request ? input : undefined;
    const url = request?.url ?? String(input);
    const method = init?.method ?? request?.method ?? "GET";
    const folder = folders.get(url);
    if (folder && method === "GET" && init?.cache === "no-store") {
      const [rules, parent] = await Promise.allSettled([
        fetch(input, init),
        fetch(folder, {
          method: "HEAD",
          cache: "no-store",
          redirect: "manual",
          ...(init.signal && { signal: init.signal }),
        }),
      ]);
      if (rules.status === "rejected") throw rules.reason;
      try {
        if (parent.status === "rejected") throw parent.reason;
        if (folderAccess(folder, parent.value) !== url)
          throw new Error("The folder's sharing rules may have moved. Reload and try again.");
        return rules.value;
      } catch (error) {
        void rules.value.body?.cancel().catch(() => {});
        throw error;
      }
    }
    const response = await fetch(input, init);
    if (
      url.startsWith(root) &&
      url.endsWith("/") &&
      response.headers.get("link")?.includes(".acr")
    ) {
      const access = folderAccess(url, response);
      if (access?.endsWith(".acr") && access.startsWith(root)) folders.set(access, url);
    }
    return response;
  };
}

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
    let rechecks = 0;
    const translated = createWacView({
      fetch: checkFolderLinks(fetch, storageUrl),
      root: storageUrl,
      publicFetch: (input, init) => globalThis.fetch(input, init),
      changes: () => changesSoFar() + rechecks,
    });
    view = (input, init) => {
      // ACP's apparent ACL includes grants from every ancestor. A no-store
      // check before writing must refresh those grants as well as the ACR.
      const request = input instanceof Request ? input : undefined;
      if (
        (init?.cache ?? request?.cache) === "no-store" &&
        /\.acl(?:#|$)/.test(request?.url ?? String(input))
      )
        rechecks++;
      return translated(input, init);
    };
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
