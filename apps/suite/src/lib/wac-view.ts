// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
import { createWacView, wacViewRefusal } from "@jeswr/pod-access";
import { parseLinkHeaders } from "@jeswr/storage-capabilities";
import { changesSoFar } from "./session/pod-changes";

type Fetch = typeof globalThis.fetch;
const views = new WeakMap<Fetch, Map<string, Fetch>>();
const transports = new WeakMap<Fetch, Fetch>();
/** An explicit group of policy reads for one check. A new group starts a
 * new ACP ancestry walk, even when the previous one ended moments ago. */
export const accessCheck = Symbol();
export interface AccessRequest extends RequestInit {
  readonly [accessCheck]?: object | undefined;
}

// A folder's ACR may be requested both as its own document and for the
// member rules inherited by a child. These are two views of the very
// same response. Keep the second copy only for this one set of reads.
class FolderReads {
  readonly rules = new Map<string, Promise<Response>>();
  readonly links = new Map<string, Promise<Response>>();
  private readonly version = changesSoFar();
  private readonly since = Date.now();
  private readonly started = performance.now();

  // Never extend the ACP translator's own two-second window. A new
  // check always gets a new object, even in the same millisecond.
  current() {
    const elapsed = Date.now() - this.since;
    const age = performance.now() - this.started;
    return (
      this.version === changesSoFar() && elapsed >= 0 && elapsed < 2000 && age >= 0 && age < 2000
    );
  }
}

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
function checkFolderLinks(
  fetch: Fetch,
  root: string,
  group: (check?: object) => FolderReads | undefined,
): Fetch {
  const folders = new Map<string, string>();
  async function checked(
    input: RequestInfo | URL,
    url: string,
    folder: string,
    init: RequestInit,
    reads?: FolderReads,
  ) {
    const [rules, parent] = await Promise.allSettled([
      fetch(input, init),
      reads?.links.get(folder) ??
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

  return async (input, init) => {
    const request = input instanceof Request ? input : undefined;
    const url = request?.url ?? String(input);
    const method = init?.method ?? request?.method ?? "GET";
    const folder = folders.get(url);
    const tagged = (init as AccessRequest | undefined)?.[accessCheck];
    if (folder && method === "GET" && init?.cache === "no-store") {
      // Only pair the translator's ordinary reads. Keep the same request
      // options for every conditional, signalled or otherwise special read.
      const headers = new Headers(init.headers);
      const simple =
        !request &&
        !init.signal &&
        init.redirect === "manual" &&
        Object.keys(init).every((key) =>
          ["headers", "method", "cache", "redirect"].includes(key),
        ) &&
        [...headers].length === 1;
      const reads = simple ? group(tagged) : undefined;
      if (reads) {
        const accept = headers.get("accept");
        // First the folder itself, then the member rules for a descendant.
        // Only share a response that satisfies the latter's media type.
        if (tagged && accept?.startsWith("text/turtle")) {
          const own = checked(input, url, folder, init, reads);
          reads.rules.set(url, own);
          return (await own).clone();
        }
        if (!init.method && accept === "text/turtle") {
          const pending = reads.rules.get(url);
          if (pending) {
            reads.rules.delete(url);
            const answer = await pending;
            if (
              answer.status === 404 ||
              answer.headers.get("content-type")?.split(";")[0] === "text/turtle"
            )
              return answer;
            void answer.body?.cancel().catch(() => {});
          }
        }
      }
      return checked(input, url, folder, init, reads);
    }
    const pending = fetch(input, init);
    if (
      tagged &&
      method === "HEAD" &&
      url.endsWith("/") &&
      !init?.headers &&
      !init?.signal &&
      init?.redirect === "manual" &&
      init.cache === "no-store"
    )
      group(tagged)?.links.set(url, pending);
    return remember(url, await pending);
  };
  function remember(url: string, response: Response) {
    if (
      url.startsWith(root) &&
      url.endsWith("/") &&
      response.headers.get("link")?.includes(".acr")
    ) {
      const access = folderAccess(url, response);
      if (access?.endsWith(".acr") && access.startsWith(root)) folders.set(access, url);
    }
    return response;
  }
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
    let lastCheck: WeakRef<object> | undefined;
    const batches = new WeakMap<object, FolderReads>();
    let writing = 0;
    const group = (check?: object) => {
      const active = lastCheck?.deref();
      if (writing || !active || (check && check !== active)) return;
      const reads = batches.get(active);
      if (reads?.current()) return reads;
    };
    const translated = createWacView({
      fetch: checkFolderLinks(fetch, storageUrl, group),
      root: storageUrl,
      publicFetch: (input, init) => globalThis.fetch(input, init),
      changes: () => changesSoFar() + rechecks,
    });
    view = (input, init) => {
      // ACP's apparent ACL includes grants from every ancestor. A no-store
      // check before writing must refresh those grants as well as the ACR.
      const request = input instanceof Request ? input : undefined;
      const writingNow = !/^(GET|HEAD)$/i.test(init?.method ?? request?.method ?? "GET");
      const check = (init as AccessRequest | undefined)?.[accessCheck];
      const control = /\.a(?:cl|cr)(?:#|$)/.test(request?.url ?? String(input));
      if (writingNow || (!check && control)) {
        lastCheck = undefined;
        if ((init?.cache ?? request?.cache) === "no-store") rechecks++;
      } else if (check && check !== lastCheck?.deref()) {
        rechecks++;
        lastCheck = new WeakRef(check);
        batches.set(check, new FolderReads());
      }
      if (writingNow) {
        writing++;
        return translated(input, init).finally(() => {
          writing--;
          lastCheck = undefined;
        });
      }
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
