// AUTHORED-BY Claude Opus 5.6
import type { ChipRef } from "@jeswr/suite-sdk/chips/core";
import { isOwnPodIri } from "@jeswr/suite-sdk/pod-scoped-fetch";
import { deckHref } from "@/apps/slides/lib/deck-link";
import { isDemoAddress } from "./demo-pod/constants";
import { encodeRef } from "./refs";

/** Apps whose items open on the app's own page, by their folder in the pod. */
const APP_PAGES = new Set([
  "events",
  "journal",
  "money",
  "places",
  "publish",
  "trips",
  "whiteboard",
]);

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
  if ((ref.kind !== "place" && ref.kind !== "link") || !isOwnPodIri(ref.iri, storageUrl))
    return undefined;
  const target = new URL(ref.iri);
  target.hash = "";
  const url = target.href;
  const [app = "", section, item] = url.slice(storageUrl.length).split("/");
  // Media and Trips let the pod name their records, so an address may have no extension.
  const record = !!section && /\/[^/.]+(?:\.ttl)?$/u.test(url);
  // Media's items are directly in its folder, and each has a page.
  if (app === "media" && (!section || (!item && record)))
    return section ? `/media/item?${new URLSearchParams({ ref: url })}` : "/media";
  if (app === "trips" && record) return "/trips";
  // The app's folder and its own records; anything else kept there is an ordinary file.
  if (APP_PAGES.has(app) && (!section || url.endsWith(".ttl"))) return `/${app}`;
  // A published page is for the web, and its own address shows it. The demo has no web address.
  if (app === "public" && section === "sites" && item && !isDemoAddress(url)) return undefined;
  if (app === "slides" && section) return deckHref(url);
  if (app === "photos" && section === "albums" && item) return `/photos/a/${encodeRef(url)}`;
  if (app === "chat" && section === "rooms" && item) return `/chat/r/${encodeRef(url)}`;
  return `/drive/${url.endsWith("/") ? "f" : "p"}/${encodeRef(url)}`;
}
