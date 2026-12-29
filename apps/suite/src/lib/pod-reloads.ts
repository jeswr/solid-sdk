// AUTHORED-BY Claude Opus 5.6
/** Pod changes arrive in bursts, and one app hears of every other app's; a full reload is dear. */

/** How long after a reload the next one may start. */
export const RELOAD_GAP_MS = 150;

/**
 * Join requests to reload: the first runs at once, and while it runs, or has just ended, any
 * number of further requests make one more. At most one reload is under way and one waits.
 * The one that waits starts after the last request it stands for, so it sees every change.
 */
export function groupReloads(
  reload: () => Promise<unknown>,
  gap = RELOAD_GAP_MS,
): { request(): void; stop(): void } {
  let state: "idle" | "running" | "resting" = "idle";
  let waiting = false;
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const rest = () => {
    if (stopped) return;
    state = "resting";
    timer = setTimeout(() => {
      state = "idle";
      if (waiting) request();
    }, gap);
  };
  function request() {
    if (stopped) return;
    waiting = state !== "idle";
    if (waiting) return;
    state = "running";
    // The apps' stores show a failed reload themselves.
    void reload().then(rest, rest);
  }
  return {
    request,
    stop() {
      stopped = true;
      clearTimeout(timer);
    },
  };
}

/** Reload when the pod changes, in groups. `wanted` leaves out changes that can't matter. */
export function reloadOnChange(
  session: { subscribe(listener: (url: string) => void): () => void },
  reload: () => Promise<unknown>,
  wanted: (url: string) => boolean = () => true,
): () => void {
  const reloads = groupReloads(reload);
  const stop = session.subscribe((url) => {
    if (wanted(url)) reloads.request();
  });
  return () => {
    stop();
    reloads.stop();
  };
}

/**
 * Whether a changed address can matter to these folders: something inside one, or a folder that
 * holds one. The session also announces the whole storage when the window gets the focus back.
 */
export const changeTouches = (url: string, folders: Iterable<string>): boolean =>
  [...folders].some(
    (folder) => url.startsWith(folder) || (url.endsWith("/") && folder.startsWith(url)),
  );

/**
 * An app's own folders (paths in the storage), and wherever else what it shows was read from.
 * Something still being saved has no address yet, and is left out.
 */
export function foldersOf(
  storageUrl: string,
  paths: readonly string[],
  addresses: readonly string[],
): Set<string> {
  const folders = new Set(paths.map((path) => new URL(path, storageUrl).href));
  for (const address of addresses) {
    if (!address.startsWith(storageUrl) || address === storageUrl) continue;
    const folder = new URL(".", address).href;
    // A document at the top counts by itself: its folder holds every other app.
    folders.add(folder === storageUrl ? address : folder);
  }
  return folders;
}
