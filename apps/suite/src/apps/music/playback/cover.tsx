// AUTHORED-BY Claude Opus 5.6
"use client";
import { podScopedUrl } from "@jeswr/guarded-fetch";
import { useEffect, useState } from "react";
import type { PodSession } from "@/lib/session/pod-session";
import { acquireCoverUrl } from "../lib/browser/object-url";
import { coverImage } from "../lib/cover";
import { artworkUrl, type MusicPreferences } from "../lib/model";
import { sourceOf } from "../lib/shared/open";

type CoverSession = Pick<PodSession, "webId" | "fetch" | "storageUrl" | "mode">;

/**
 * The picture for an album or artist. The person's own cover art comes from their pod; a picture
 * kept elsewhere is only fetched when they have allowed it. Everything else gets a drawn cover.
 */
export function useCoverImage(
  identity: string,
  image: string | undefined,
  session: CoverSession | undefined,
  preferences: MusicPreferences | undefined,
): { url: string; failed: () => void; drawn: boolean } {
  const [broken, setBroken] = useState<string>();
  const [cover, setCover] = useState<{ source: string; url: string }>();
  const from = image && session ? sourceOf(session, image) : undefined;
  const local =
    image && from ? podScopedUrl(from.storageUrl, image, { allowRoot: false }) : undefined;
  const fetch = from?.fetch;
  const storage = from?.storageUrl;
  useEffect(() => {
    if (!local || !fetch || !storage) return;
    const shared = acquireCoverUrl(fetch, storage, local);
    let live = true;
    void shared.promise.then(
      (url) => {
        if (live) setCover({ source: local, url });
      },
      () => {},
    );
    return () => {
      live = false;
      shared.release();
    };
  }, [local, fetch, storage]);
  const found = local
    ? cover?.source === local
      ? cover.url
      : undefined
    : preferences && artworkUrl(image, preferences);
  const own = found && found !== broken ? found : undefined;
  return {
    url: own ?? coverImage(identity),
    failed: () => setBroken(own),
    drawn: !own,
  };
}

export function Cover({
  identity,
  image,
  session,
  preferences,
}: {
  identity: string;
  image?: string | undefined;
  session: CoverSession | undefined;
  preferences: MusicPreferences | undefined;
}) {
  const { url, failed, drawn } = useCoverImage(identity, image, session, preferences);
  return (
    // biome-ignore lint/performance/noImgElement: Covers are private or drawn here; a proxy could do neither.
    <img
      src={url}
      alt=""
      data-drawn={drawn ? "" : undefined}
      loading="lazy"
      decoding="async"
      draggable={false}
      referrerPolicy="no-referrer"
      onError={failed}
    />
  );
}
