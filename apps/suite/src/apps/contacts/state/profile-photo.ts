// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import { createPodScopedFetch, isWithinPodScope } from "@jeswr/guarded-fetch";
import { classifyError } from "@jeswr/suite-sdk/errors";
import { demoPublicFetch } from "@/lib/demo-pod/constants";
import type { PodSession } from "@/lib/session/types";
import { preparePhoto } from "../lib/model/photo";

/** The largest picture read from a profile. */
export const PROFILE_PHOTO_BYTES = 10 * 1024 * 1024;
const PROFILE_PHOTO_MS = 8000;

async function capped(response: Response): Promise<Blob> {
  if (!response.ok) {
    void response.body?.cancel().catch(() => {});
    throw response;
  }
  const reader = response.body?.getReader();
  if (!reader) throw new Error("No picture there");
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return new Blob(chunks);
    size += value.byteLength;
    if (size > PROFILE_PHOTO_BYTES) {
      void reader.cancel().catch(() => {});
      throw new Error("That picture is too large");
    }
    chunks.push(value);
  }
}

/**
 * The picture a profile links to, ready to store with the contact, or undefined when it can't be
 * read here. A 403 is reported so the form can explain why only the link is available.
 * As for the profile itself, only an address in the user's own storage is asked with
 * their account; any other is read without credentials, and redirects aren't followed.
 */
export async function profilePhoto(
  session: PodSession,
  url: string,
  onDenied?: () => void,
): Promise<Blob | undefined> {
  const http = isWithinPodScope(session.storageUrl, url)
    ? createPodScopedFetch(session.storageUrl, { fetch: session.fetch })
    : session.mode === "demo"
      ? demoPublicFetch(session)
      : session.publicFetch;
  const stop = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      stop.abort();
      reject(new Error("Too slow"));
    }, PROFILE_PHOTO_MS);
  });
  try {
    const picture = http(url, {
      credentials: "omit",
      redirect: "error",
      referrerPolicy: "no-referrer",
      signal: stop.signal,
    }).then(capped);
    return await preparePhoto(await Promise.race([picture, late]));
  } catch (error) {
    if (classifyError(error) === "forbidden") onDenied?.();
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}
