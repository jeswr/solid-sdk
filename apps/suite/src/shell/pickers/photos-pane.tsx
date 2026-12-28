// AUTHORED-BY Claude Opus 5.6
"use client";
import { useT } from "@jeswr/suite-i18n/react";
import { Button, formatBytes } from "@jeswr/suite-ui";
import { Check, Film, ImageIcon } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useDrive } from "@/apps/drive/state/drive-context";
import { createMediaCache, type MediaCache } from "@/apps/photos/lib/browser/media-cache";
import { useDateFormat } from "@/lib/use-date-format";
import { accepts, matches } from "./choices";
import { useOneStop } from "./list-keys";
import { Failed, Notice, PAGE, type PaneProps, useLoad, Waiting } from "./pane";
import styles from "./picker.module.css";
import { allPhotos, type PhotoChoice } from "./sources";

/** The photo library, newest first, or what matches the search. */
export function PhotosPane({ query, accept, multiple, limit, offline, chosen, choose }: PaneProps) {
  const t = useT();
  const { client, session } = useDrive();
  const { locale, formatDay } = useDateFormat();
  const all = useLoad(client, () => allPhotos(session, client));
  // Its own pictures, so that closing the picker frees them and nobody else's.
  const pictures = useMemo(() => createMediaCache(session), [session]);
  useEffect(() => () => pictures.clear(), [pictures]);
  const [shown, setShown] = useState({ query, count: PAGE });
  const count = shown.query === query ? shown.count : PAGE;

  const usable = (all.value ?? []).filter(({ name, type }) => accepts(accept, name, type));
  const found = query.trim()
    ? usable.filter((photo) =>
        matches(query, photo.name, photo.words, photo.day && formatDay(photo.day)),
      )
    : usable;
  const drawn = found.slice(0, count);
  const stop = useOneStop(drawn.map(({ item, url }) => item ?? url));

  if (all.failed) return <Failed place={t("apps.photos")} offline={offline} retry={all.retry} />;
  if (!all.value) return <Waiting />;
  const unusable = all.value.length - usable.length;
  return (
    <>
      {found.length > 0 ? (
        <>
          {query.trim() && (
            <p role="status" className="sr-only">
              {t("search.count", { count: found.length })}
            </p>
          )}
          <ul className={styles.grid} aria-label={t("apps.photos")}>
            {drawn.map((photo) => {
              const id = photo.item ?? photo.url;
              const picked = chosen.has(photo.url);
              return (
                <li key={id}>
                  <button
                    type="button"
                    {...stop(id)}
                    {...(multiple ? { "aria-pressed": picked } : {})}
                    aria-disabled={(photo.size ?? 0) > limit}
                    onClick={() => choose(photo)}
                  >
                    <Picture photo={photo} pictures={pictures} />
                    <span className={styles.name}>{photo.name}</span>
                    <span className={styles.meta}>
                      {[
                        ...(photo.day ? [formatDay(photo.day)] : []),
                        ...(photo.size === undefined
                          ? []
                          : [formatBytes(photo.size, locale).replace(" ", "\u00a0")]),
                      ].join(" · ")}
                    </span>
                    {picked && <Check size={24} className={styles.check} aria-hidden="true" />}
                  </button>
                </li>
              );
            })}
          </ul>
          {found.length > count && (
            <Button
              type="button"
              variant="ghost"
              onClick={() => setShown({ query, count: count + PAGE })}
            >
              {t("picker.more")}
            </Button>
          )}
        </>
      ) : query.trim() ? (
        <Notice>{t("picker.noMatch", { query: query.trim() })}</Notice>
      ) : (
        !unusable && <Notice>{t("picker.noPhotos")}</Notice>
      )}
      {!query.trim() && unusable > 0 && <Notice>{t("picker.hidden", { count: unusable })}</Notice>}
    </>
  );
}

/** Read when it comes near the screen, and not at all if someone scrolls past or closes. */
function Picture({ photo, pictures }: { photo: PhotoChoice; pictures: MediaCache }) {
  const frame = useRef<HTMLSpanElement>(null);
  const [src, setSrc] = useState<string>();
  const { thumbnail } = photo;
  useEffect(() => {
    const node = frame.current;
    if (!node || !thumbnail) return;
    let use: ReturnType<MediaCache["use"]> | undefined;
    let live = true;
    const read = () => {
      use = pictures.use(thumbnail);
      use.ready.then(
        (loaded) => live && setSrc(loaded.src),
        () => {},
      );
    };
    const observer =
      typeof IntersectionObserver === "undefined"
        ? undefined
        : new IntersectionObserver(
            (entries) => {
              if (!entries.some((entry) => entry.isIntersecting)) return;
              observer?.disconnect();
              read();
            },
            { rootMargin: "200px" },
          );
    if (observer) observer.observe(node);
    else read();
    return () => {
      live = false;
      observer?.disconnect();
      use?.release();
    };
  }, [thumbnail, pictures]);
  return (
    <span ref={frame} className={styles.picture} aria-hidden="true">
      {src ? (
        // biome-ignore lint/performance/noImgElement: authenticated object URLs must stay in this browser
        <img src={src} alt="" decoding="async" draggable={false} />
      ) : photo.type?.startsWith("video/") ? (
        <Film size={24} />
      ) : (
        <ImageIcon size={24} />
      )}
    </span>
  );
}
