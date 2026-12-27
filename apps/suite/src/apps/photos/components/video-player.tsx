// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
"use client";
import type { ErrorCategory } from "@jeswr/suite-sdk/errors";
import { Button, formatBytes } from "@jeswr/suite-ui";
import { useEffect, useRef, useState } from "react";
import { isWebKitPlayer, VIDEO_START_MS } from "../lib/browser/video-stream";
import type { LibraryPhoto } from "../lib/data/library";
import { downloadPhoto } from "./download";
import { LibraryFailure } from "./library-state";
import { useMediaSource } from "./media-source";
import { usePhotoUrl, useVideoUrl, VIDEO_PLAYBACK_LIMIT } from "./photo-image";

interface VideoProps {
  photo: LibraryPhoto;
  autoPlay?: boolean;
  onEnded?: () => void;
  /** Whether it can't be shown, or not without asking. */
  onUnplayable?: (unplayable: boolean) => void;
}

export function VideoPlayer(props: VideoProps) {
  const media = useVideoUrl(props.photo.contentUrl);
  // A retry can resume this recording. A new source or session starts with
  // fresh metadata, position and error state, even at the same address.
  const [player, setPlayer] = useState({ scope: media.scope, key: 0 });
  if (player.scope !== media.scope) setPlayer({ scope: media.scope, key: player.key + 1 });
  return <Playback key={player.key} {...props} media={media} />;
}

function Playback({
  photo,
  autoPlay = false,
  onEnded,
  onUnplayable,
  media,
}: VideoProps & { media: ReturnType<typeof useVideoUrl> }) {
  const source = useMediaSource();
  const poster = usePhotoUrl(photo.thumbnailUrl);
  const video = useRef<HTMLVideoElement>(null);
  const [failed, setFailed] = useState<"decode" | ErrorCategory>();
  const [metadataTimedOut, setMetadataTimedOut] = useState(false);
  const [loaded, setLoaded] = useState(false);
  /** Where to go on after a part of a long video couldn't be read. */
  const resume = useRef(0);
  /** Where that happened the time before. */
  const stuck = useRef<number>(undefined);
  const streamed = Boolean(media.stream);
  const native = process.env.NEXT_PUBLIC_SUITE_TARGET === "native";
  const { stream, readWhole } = media;
  // An access refusal ends even the initial buffering, without waiting for the
  // metadata timeout or for a browser error that might never come.
  useEffect(() => {
    return stream?.onRefusal((reason) => {
      if (loaded) resume.current = video.current?.currentTime ?? 0;
      setFailed(reason);
    });
  }, [loaded, stream]);
  useEffect(() => {
    if (!media.url || failed || loaded) return;
    const quick = stream && isWebKitPlayer();
    const timer = setTimeout(
      () => {
        const refusal = stream?.refusal();
        if (refusal) return setFailed(refusal);
        if (quick) return readWhole();
        // A file that is here says at once whether it plays; one that is on its way may not.
        setMetadataTimedOut(!streamed);
        setFailed(streamed ? "unreachable" : "decode");
      },
      quick ? VIDEO_START_MS : streamed ? 45_000 : 15_000,
    );
    return () => clearTimeout(timer);
  }, [media.url, loaded, failed, stream, streamed, readWhole]);
  // Only leaving it stops a video: one that was started before its length was known plays on.
  useEffect(() => {
    if (!media.url || failed) return;
    const node = video.current;
    return () => node?.pause();
  }, [media.url, failed]);
  // A slideshow that starts on a video already on the screen starts the video too.
  useEffect(() => {
    if (autoPlay && media.url) void video.current?.play()?.catch(() => {});
  }, [autoPlay, media.url]);
  const failure = failed === "decode" ? failed : (media.error ?? failed);
  const unplayable = Boolean(failure || media.tooLarge);
  const report = useRef(onUnplayable);
  report.current = onUnplayable;
  useEffect(() => {
    report.current?.(unplayable);
  }, [unplayable]);
  return (
    <div className="pho-viewer">
      <figure className="pho-video-stage" aria-label="Video viewer">
        {failure === "decode" ? (
          <div role="alert">
            <p>
              {native ? "Photos can't play this video." : "This browser can't play this video."}
            </p>
            {streamed ? (
              <Button variant="outline" onClick={() => void downloadPhoto(source, photo)}>
                Download video
              </Button>
            ) : (
              <a href={media.url} download={photo.name}>
                Download video
              </a>
            )}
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
              before it plays, which may slow down or stop {native ? "the app" : "this tab"}.
              {media.size !== undefined && ` Its size is ${formatBytes(media.size)}.`}
            </p>
            <Button variant="outline" onClick={media.loadAnyway}>
              Load it anyway
            </Button>
          </div>
        ) : failure ? (
          <LibraryFailure
            failure={failure}
            retry={() => {
              setFailed(undefined);
              setLoaded(false);
              if (
                !media.stream?.refusal() &&
                streamed &&
                stuck.current !== undefined &&
                Math.abs(resume.current - stuck.current) <= 1
              )
                media.readWhole();
              else if (streamed || !media.url) media.retry();
              if (streamed && !media.stream?.refusal()) stuck.current = resume.current;
            }}
          />
        ) : media.url ? (
          <>
            {streamed && !loaded && (
              <span className="sr-only" role="status">
                Loading {photo.name}…
              </span>
            )}
            {/* biome-ignore lint/a11y/useMediaCaption: personal videos have no supplied captions; native controls remain available */}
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
              onLoadedMetadata={(event) => {
                setLoaded(true);
                if (resume.current) event.currentTarget.currentTime = resume.current;
                resume.current = 0;
              }}
              onError={(event) => {
                const code = event.currentTarget.error?.code;
                if (streamed && loaded) resume.current = event.currentTarget.currentTime;
                const refusal = media.stream?.refusal();
                if (refusal) return setFailed(refusal);
                if (streamed && !loaded && isWebKitPlayer()) return media.readWhole();
                if (media.stream?.broken())
                  return loaded ? setFailed("unreachable") : media.readWhole();
                setFailed(code === 3 || code === 4 ? "decode" : "unreachable");
              }}
            />
          </>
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
