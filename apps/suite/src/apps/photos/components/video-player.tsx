// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
"use client";
import { Button, ErrorState, formatBytes } from "@jeswr/suite-ui";
import { useEffect, useRef, useState } from "react";
import type { LibraryPhoto } from "../lib/data/library";
import { usePhotoUrl, useVideoUrl, VIDEO_PLAYBACK_LIMIT } from "./photo-image";

export function VideoPlayer({
  photo,
  autoPlay = false,
  onEnded,
  onUnplayable,
}: {
  photo: LibraryPhoto;
  autoPlay?: boolean;
  onEnded?: () => void;
  /** It can't be shown, or not without asking. */
  onUnplayable?: () => void;
}) {
  const media = useVideoUrl(photo.contentUrl);
  const poster = usePhotoUrl(photo.thumbnailUrl);
  const video = useRef<HTMLVideoElement>(null);
  const [failed, setFailed] = useState<"decode" | "unreachable">();
  const [metadataTimedOut, setMetadataTimedOut] = useState(false);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    if (!media.url || failed) return;
    const node = video.current;
    const timer = loaded
      ? undefined
      : setTimeout(() => {
          setMetadataTimedOut(true);
          setFailed("decode");
        }, 15000);
    return () => {
      clearTimeout(timer);
      node?.pause();
    };
  }, [media.url, loaded, failed]);
  // A slideshow that starts on a video already on the screen starts the video too.
  useEffect(() => {
    if (autoPlay && media.url) void video.current?.play()?.catch(() => {});
  }, [autoPlay, media.url]);
  const unplayable = Boolean(failed || media.error || media.tooLarge);
  const report = useRef(onUnplayable);
  report.current = onUnplayable;
  useEffect(() => {
    if (unplayable) report.current?.();
  }, [unplayable]);
  return (
    <div className="pho-viewer">
      <figure className="pho-video-stage" aria-label="Video viewer">
        {failed === "decode" ? (
          <div role="alert">
            <p>This browser can't play this video.</p>
            <a href={media.url} download={photo.name}>
              Download video
            </a>
            {metadataTimedOut && (
              <Button
                variant="outline"
                onClick={() => {
                  setFailed(undefined);
                  setMetadataTimedOut(false);
                  setLoaded(false);
                }}
              >
                Retry
              </Button>
            )}
          </div>
        ) : media.tooLarge ? (
          <div role="alert">
            <p>
              This video is over {formatBytes(VIDEO_PLAYBACK_LIMIT)}. Photos loads the whole file
              before it plays, which may slow down or stop this tab.
              {media.size !== undefined && ` Its size is ${formatBytes(media.size)}.`}
            </p>
            <Button variant="outline" onClick={media.loadAnyway}>
              Load it anyway
            </Button>
          </div>
        ) : media.error || failed ? (
          <ErrorState
            error="unreachable"
            actions={{
              retry: () => {
                setFailed(undefined);
                setLoaded(false);
                if (!media.url) media.retry();
              },
            }}
          />
        ) : media.url ? (
          // biome-ignore lint/a11y/useMediaCaption: personal videos have no supplied captions; native controls remain available
          <video
            ref={video}
            src={media.url}
            poster={poster.url}
            aria-label={photo.name}
            controls
            playsInline
            autoPlay={autoPlay}
            onEnded={onEnded}
            preload="metadata"
            onLoadedMetadata={() => setLoaded(true)}
            onError={(event) => {
              const code = event.currentTarget.error?.code;
              setFailed(code === 3 || code === 4 ? "decode" : "unreachable");
            }}
          />
        ) : (
          <>
            {poster.url && (
              // biome-ignore lint/performance/noImgElement: a private picture is an object URL in this browser
              <img src={poster.url} alt="" draggable={false} />
            )}
            <span className="pho-slide-wait" role="status">
              Loading {photo.name}…
            </span>
          </>
        )}
      </figure>
    </div>
  );
}
