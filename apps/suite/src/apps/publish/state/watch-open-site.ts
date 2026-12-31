// AUTHORED-BY GPT-6.3 Astra
import type { PodSession } from "@/lib/session/pod-session";
import type { PublishWorkspace } from "./workspace";

/** One set of listeners for the open site. An event is a hint, never a read address.
 * Away from the demo, two devices may have no local event in common. Check just
 * the open page occasionally, and only while it is on screen. */
export function watchOpenSite(
  session: Pick<PodSession, "mode" | "subscribe">,
  revisit: PublishWorkspace["revisit"],
  site: string,
  page?: string,
) {
  const controller = new AbortController();
  const folder = new URL("./", site).href;
  const changes = page?.replace(/\/pages\/([^/]+)$/, "/changes/$1");
  let later: ReturnType<typeof setTimeout> | undefined;
  const check = (pageOnly: boolean) => {
    if (document.visibilityState === "visible" && navigator.onLine)
      void revisit(site, page, pageOnly, controller.signal);
  };
  // Focus and visibility often arrive together. One update may also change several files.
  function schedule() {
    clearTimeout(later);
    later = setTimeout(() => check(false), 250);
  }
  const unsubscribe = session.subscribe((url) => {
    if (!url.startsWith(folder)) return;
    const name = url.slice(folder.length);
    if (
      name === "site.ttl" ||
      name === "look.ttl" ||
      (page ? url === page || url === changes : /^(pages|changes)\/[a-z0-9-]+\.ttl$/.test(name))
    )
      schedule();
  });
  if (page) check(true);
  const poll = page && session.mode !== "demo" ? setInterval(() => check(true), 15_000) : undefined;
  window.addEventListener("focus", schedule);
  window.addEventListener("online", schedule);
  document.addEventListener("visibilitychange", schedule);
  return () => {
    controller.abort();
    unsubscribe();
    clearTimeout(later);
    clearInterval(poll);
    window.removeEventListener("focus", schedule);
    window.removeEventListener("online", schedule);
    document.removeEventListener("visibilitychange", schedule);
  };
}
