// AUTHORED-BY Claude Opus 5.6
import type { ChipRef } from "@jeswr/suite-sdk/chips/core";
import { isOwnPodIri } from "@jeswr/suite-sdk/pod-scoped-fetch";
import { deckHref } from "@/apps/slides/lib/deck-link";
import { appItemPage } from "./app-item";
import { chatPage } from "./chat-link";
import { isDemoAddress } from "./demo-pod/constants";
import { encodeRef } from "./refs";

/** Apps whose links the shared table answers; the others' addresses are left to `chipHref`. */
const APP_PAGES = new Set([
  "events",
  "journal",
  "media",
  "money",
  "places",
  "publish",
  "recipes",
  "trips",
  "whiteboard",
  "whiteboards",
]);
/** Apps that let the pod name their records, so an address may have no extension. */
const NAMED_BY_POD = new Set(["journal", "media", "trips", "whiteboards"]);

/**
 * The page in the suite that shows a chip's target, for the kinds that `chipHref` leaves as the
 * plain address: places and links in the signed-in pod, and the demo's people, whose profile
 * addresses exist only inside the demo. Undefined for everything else.
 */
export function suitePageFor(ref: ChipRef, storageUrl: string): string | undefined {
  if (ref.kind === "person")
    return isDemoAddress(ref.iri) && ref.label
      ? `/contacts?${new URLSearchParams({ q: ref.label })}`
      : undefined;
  // Kinds that several apps keep: the address says which one this is from.
  const record = ref.kind === "file" && /\.ttl(?:#|$)/u.test(ref.iri);
  if (record || ["presentation", "form", "email", "event"].includes(ref.kind)) {
    const page = isOwnPodIri(ref.iri, storageUrl) && appItemPage(ref.iri, storageUrl);
    return page && page.href !== `/${page.app}` ? page.href : undefined;
  }
  if ((ref.kind !== "place" && ref.kind !== "link") || !isOwnPodIri(ref.iri, storageUrl))
    return undefined;
  const target = new URL(ref.iri);
  target.hash = "";
  const url = target.href;
  const [app = "", section, item] = url.slice(storageUrl.length).split("/");
  // Media's own settings, beside its items, have no page.
  if (APP_PAGES.has(app) && !(app === "media" && item)) {
    if (!section) return app === "whiteboards" ? "/whiteboard" : `/${app}`;
    // The app's own records; anything else kept there is an ordinary file.
    if (url.endsWith(".ttl") || (NAMED_BY_POD.has(app) && /\/[^/.]+$/u.test(url)))
      return appItemPage(ref.iri, storageUrl)?.href;
  }
  // A published page is for the web, and its own address shows it. The demo has no web address.
  if (app === "public" && section === "sites" && item && !isDemoAddress(url)) return undefined;
  if (app === "slides" && section) return deckHref(url);
  if (app === "photos" && section === "albums" && item) return `/photos/a/${encodeRef(url)}`;
  return (
    chatPage(ref.iri, storageUrl) ?? `/drive/${url.endsWith("/") ? "f" : "p"}/${encodeRef(url)}`
  );
}
