// AUTHORED-BY Claude Opus 5.6
import { refuseRedirects } from "@jeswr/guarded-fetch";
import { photoType } from "../../../contacts/lib/model/photo";
import { boundedBlob } from "../../../drive/lib/preview/image-resolver";
import { publicHost } from "./remote";

/** The largest picture read to show beside a name. */
export const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
/** How long somebody's server may take to give it. */
export const PHOTO_TIMEOUT_MS = 15_000;

/**
 * Where a profile's picture is. On the profile's own host, reading it tells nobody anything that
 * reading the profile did not. Anywhere "elsewhere", whoever wrote the profile would learn who is
 * looking and when, as with a tracking picture in an email. Other addresses are never asked.
 */
export function photoReach(webId: string, photo: string): "same" | "elsewhere" | "never" {
  if (new URL(webId).origin === new URL(photo).origin) return "same";
  return publicHost(photo) ? "elsewhere" : "never";
}

/** Reads as a stranger would: no account, no cookies, no word of the page that asks. */
export function anonymousFetch(publicFetch: typeof globalThis.fetch): typeof globalThis.fetch {
  return refuseRedirects((input, init) =>
    publicFetch(input, { ...init, credentials: "omit", referrerPolicy: "no-referrer" }),
  );
}

/** A picture's bytes, typed by what they are and not by what the server calls them. */
export async function readPhoto(
  fetch: typeof globalThis.fetch,
  url: string,
  signal: AbortSignal,
): Promise<Blob | undefined> {
  const both = AbortSignal.any([signal, AbortSignal.timeout(PHOTO_TIMEOUT_MS)]);
  const response = await fetch(url, { signal: both });
  if (!response.ok) {
    void response.body?.cancel().catch(() => undefined);
    return undefined;
  }
  const blob = await boundedBlob(response, MAX_PHOTO_BYTES, both);
  const type = blob && (await photoType(blob));
  return type && blob.slice(0, blob.size, type);
}
