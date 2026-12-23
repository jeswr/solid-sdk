// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6 (local days and times)
"use client";
import { Button, EmptyState, IconButton } from "@jeswr/suite-ui";
import { Music2, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { SOLID_SUITE_AGENT } from "../lib/data/playback";
import { SCROBBLE_AGENTS } from "../lib/data/scrobbles";
import type { Playback } from "../lib/model";
import { useMusic } from "../state/music-context";
import { TrackName } from "./track-list";

/** Where a play came from, when that was not here. */
const SOURCES: Record<string, string> = {
  "https://open.spotify.com/": "Spotify",
  [SCROBBLE_AGENTS.lastfm]: "Last.fm",
  [SCROBBLE_AGENTS.listenbrainz]: "ListenBrainz",
};
const playSource = (agent: string | undefined) =>
  agent && agent !== SOLID_SUITE_AGENT ? SOURCES[agent] : undefined;
const HISTORY_PAGE = 300;

/** The person's own calendar day, not the day in Greenwich. */
const dayKey = (date: Date) => `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
function dayName(date: Date, now: Date): string {
  if (dayKey(date) === dayKey(now)) return "Today";
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (dayKey(date) === dayKey(yesterday)) return "Yesterday";
  return date.toLocaleDateString("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    ...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
  });
}

export function HistoryView() {
  const music = useMusic();
  const snapshot = music.snapshot;
  // Imported history can hold tens of thousands of plays; render them in pages.
  const [shown, setShown] = useState(HISTORY_PAGE);
  const [olderDismissed, setOlderDismissed] = useState(false);
  const olderButton = useRef<HTMLButtonElement>(null);
  // "Show more" moves focus to the first newly shown play, since the button can disappear.
  const focusFrom = useRef<number | null>(null);
  const timeline = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (focusFrom.current === null) return;
    timeline.current
      ?.querySelector<HTMLElement>(`[data-play-index="${focusFrom.current}"]`)
      ?.focus();
    focusFrom.current = null;
  });
  if (!snapshot) return null;
  const now = new Date();
  const groups = new Map<string, Playback[]>();
  const order = new Map<string, number>();
  for (const play of snapshot.history.slice(0, shown)) {
    order.set(play.iri, order.size);
    const key = dayKey(play.startTime);
    const group = groups.get(key);
    if (group) group.push(play);
    else groups.set(key, [play]);
  }
  const tracks = new Map(snapshot.library.tracks.map((track) => [track.id, track]));
  return (
    <>
      {groups.size ? (
        <div className="mus-timeline" ref={timeline}>
          {[...groups].map(([key, plays]) => (
            <section key={key}>
              <h2>{dayName((plays[0] as Playback).startTime, now)}</h2>
              <ul>
                {plays.map((play) => {
                  const track = tracks.get(play.trackIri);
                  const source = playSource(play.agent);
                  return (
                    <li key={play.iri} data-play-index={order.get(play.iri)} tabIndex={-1}>
                      <time className="mus-number" dateTime={play.startTime.toISOString()}>
                        {play.startTime.toLocaleTimeString("en-GB", {
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </time>
                      {track ? (
                        <TrackName track={track} />
                      ) : play.title ? (
                        <span className="mus-track-name">
                          <strong>{play.title}</strong>
                          {play.artist && <span className="mus-muted">{play.artist}</span>}
                        </span>
                      ) : (
                        <span className="mus-muted">Unavailable song</span>
                      )}
                      {source && <span className="mus-muted mus-source">{source}</span>}
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
      ) : (
        <EmptyState
          title="No listening history yet"
          body="Songs you play appear here by day. You can also bring in your history from Last.fm or ListenBrainz."
          icon={<Music2 size={24} aria-hidden="true" />}
          primaryAction={
            <Button asChild>
              <Link href="/music/import">Import history</Link>
            </Button>
          }
        />
      )}
      {snapshot.history.length > shown && (
        <div className="mus-load-older">
          <Button
            variant="outline"
            onClick={() => {
              focusFrom.current = shown;
              setShown((value) => value + HISTORY_PAGE);
            }}
          >
            Show more plays
          </Button>
          <p className="mus-muted">
            Showing {shown.toLocaleString("en")} of {snapshot.history.length.toLocaleString("en")}{" "}
            plays
          </p>
        </div>
      )}
      {music.olderError && !olderDismissed && (
        <div className="mus-read-notice" role="alert">
          <p>Couldn’t read older listening history. Your loaded plays are still available.</p>
          <Button
            variant="outline"
            onClick={() => void music.older().then(() => olderButton.current?.focus())}
          >
            Retry
          </Button>
          <IconButton
            label="Dismiss older history notice"
            variant="ghost"
            onClick={() => {
              setOlderDismissed(true);
              olderButton.current?.focus();
            }}
          >
            <X size={18} aria-hidden="true" />
          </IconButton>
        </div>
      )}
      {music.olderLoading && (
        <p role="status" aria-label="Loading older history">
          Loading older history…
        </p>
      )}
      <div className="mus-load-older">
        <Button
          ref={olderButton}
          variant="outline"
          disabled={music.olderLoading}
          onClick={() => {
            setOlderDismissed(false);
            void music.older();
          }}
        >
          {music.olderLoading ? "Loading older history…" : "Load older history"}
        </Button>
      </div>
    </>
  );
}
