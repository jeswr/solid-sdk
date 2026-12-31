// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
"use client";
import { createPodScopedFetch } from "@jeswr/guarded-fetch";
import type { ErrorCategory } from "@jeswr/suite-sdk/errors";
import { Button, formatBytes } from "@jeswr/suite-ui";
import { useCallback, useEffect, useRef, useState } from "react";
import { UnplayableMedia } from "@/components/unplayable-media";
import { isWebKitPlayer, VIDEO_START_MS } from "../lib/browser/video-stream";
import type { LibraryPhoto } from "../lib/data/library";
import { fileName } from "./download";
import { LibraryFailure } from "./library-state";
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
  const { source, session } = media.scope;
  const poster = usePhotoUrl(photo.thumbnailUrl);
  const video = useRef<HTMLVideoElement>(null);
  const [failed, setFailed] = useState<"decode" | ErrorCategory>();
  const [metadataTimedOut, setMetadataTimedOut] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [waiting, setWaiting] = useState(false);
  /** Where to go on after a part of a long video couldn't be read. */
  const resume = useRef(0);
  const wasPlaying = useRef(false);
  /** Where that happened the time before. */
  const stuck = useRef<number>(undefined);
  const streamed = Boolean(media.stream);
  const native = process.env.NEXT_PUBLIC_SUITE_TARGET === "native";
  const { stream, readWhole } = media;
  // A failed part can reach the page before the player reports an error
  // and resets its position. Only the first report owns the handover.
  const fallbackFrom = useRef<string>(undefined);
  const replacing = useCallback(
    () => stream !== undefined && fallbackFrom.current === stream.url,
    [stream],
  );
  const rememberPosition = useCallback(() => {
    // A retry can fail before restoring its position at loadedmetadata.
    const time = video.current?.currentTime;
    if (time) resume.current = time;
  }, []);
  // An access refusal ends even the initial buffering, without waiting for the
  // metadata timeout or for a browser error that might never come.
  useEffect(() => {
    return stream?.onRefusal((reason) => {
      if (loaded) rememberPosition();
      setFailed(reason);
    });
  }, [loaded, stream, rememberPosition]);
  // WebKit can stall mid-seek without an error event. Keep the position
  // and the person's choice to play or pause across the single fallback.
  const fallback = useCallback(() => {
    if (!stream || replacing()) return;
    fallbackFrom.current = stream.url;
    wasPlaying.current = video.current?.paused === false;
    rememberPosition();
    setLoaded(false);
    setWaiting(false);
    readWhole();
  }, [stream, replacing, readWhole, rememberPosition]);
  useEffect(() => {
    if (failed) return;
    return stream?.onUnavailable((reason) => {
      // A replacement during playback is a different movie. Keep the
      // existing retry path when the player can report that interruption.
      if (reason === "changed" && loaded && !isWebKitPlayer()) return;
      fallback();
    });
  }, [failed, loaded, stream, fallback]);
  useEffect(() => {
    if (!media.url || failed || (loaded && !waiting)) return;
    const quick = stream && isWebKitPlayer();
    const timer = setTimeout(
      () => {
        const refusal = stream?.refusal();
        if (refusal) return setFailed(refusal);
        if (quick) return fallback();
        if (loaded) rememberPosition();
        // A file that is here says at once whether it plays; one that is on its way may not.
        setMetadataTimedOut(!streamed);
        setFailed(streamed ? "unreachable" : "decode");
      },
      quick ? VIDEO_START_MS : streamed ? 45_000 : 15_000,
    );
    return () => clearTimeout(timer);
  }, [media.url, loaded, waiting, failed, stream, streamed, fallback, rememberPosition]);
  // Only leaving it stops a video: one that was started before its length was known plays on.
  useEffect(() => {
    if (!media.url || failed) return;
    const node = video.current;
    return () => node?.pause();
  }, [media.url, failed]);
  const play = useCallback(
    (node: HTMLVideoElement) => {
      void node.play()?.catch((error: unknown) => {
        // A blocked automatic start still leaves a usable Play control.
        if (
          video.current !== node ||
          replacing() ||
          !(error instanceof DOMException) ||
          error.name !== "NotSupportedError"
        )
          return;
        const refusal = stream?.refusal();
        if (refusal) setFailed(refusal);
        else if (stream?.broken()) fallback();
        else setFailed("decode");
      });
    },
    [stream, fallback, replacing],
  );
  // A slideshow that starts on a video already on the screen starts the video too.
  useEffect(() => {
    const node = video.current;
    if (node && autoPlay && media.url) play(node);
  }, [autoPlay, media.url, play]);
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
          <UnplayableMedia
            app="Photos"
            kind="video"
            original={{
              name: fileName(photo),
              active: session.active,
              ...(media.blob && media.url
                ? { blob: media.blob, url: media.url, downloadAs: photo.name }
                : {
                    read: (signal: AbortSignal) =>
                      createPodScopedFetch(source.storageUrl, { fetch: source.fetch })(
                        photo.contentUrl,
                        { signal, cache: "no-store" },
                      ),
                  }),
            }}
          >
            {metadataTimedOut && (
              <Button
                variant="outline"
                onClick={() => {
                  setFailed(undefined);
                  setMetadataTimedOut(false);
                  setWaiting(false);
                  setLoaded(false);
                }}
              >
                Retry
              </Button>
            )}
          </UnplayableMedia>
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
              setWaiting(false);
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
              onPlay={() => setWaiting(true)}
              onWaiting={() => setWaiting(true)}
              onPlaying={() => setWaiting(false)}
              onCanPlay={() => setWaiting(false)}
              onPause={() => setWaiting(false)}
              onLoadedData={(event) => {
                // Some browsers play just the sound of an unsupported video.
                const node = event.currentTarget;
                if (!replacing() && !node.videoWidth && !node.videoHeight) setFailed("decode");
              }}
              onLoadedMetadata={(event) => {
                if (replacing()) return;
                setLoaded(true);
                if (resume.current) event.currentTarget.currentTime = resume.current;
                resume.current = 0;
                if (wasPlaying.current && !autoPlay) play(event.currentTarget);
                wasPlaying.current = false;
              }}
              onError={(event) => {
                const refusal = media.stream?.refusal();
                if (refusal) return setFailed(refusal);
                if (replacing()) return;
                const code = event.currentTarget.error?.code;
                if (streamed && loaded) rememberPosition();
                // A format error during a short WebKit probe can mean the
                // worker was bypassed. Once it got playback bytes the browser
                // can reject the codec without us downloading a whole movie.
                const codec = code === 3 || code === 4;
                if (
                  stream &&
                  isWebKitPlayer() &&
                  (stream.broken() || (!loaded && (!codec || !stream.suppliedStart())))
                )
                  return fallback();
                if (media.stream?.broken()) return loaded ? setFailed("unreachable") : fallback();
                setFailed(codec ? "decode" : "unreachable");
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
