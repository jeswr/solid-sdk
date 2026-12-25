// AUTHORED-BY Claude Opus 5.6
"use client";
import { IconButton } from "@jeswr/suite-ui";
import { CircleArrowDown, CircleCheck, Square } from "lucide-react";
import { useEffect } from "react";
import { listSongs } from "../lib/collections";
import type { MusicTrack } from "../lib/data/library";
import { useDownloads } from "../state/downloads-context";
import { useMusic } from "../state/music-context";

/** Asks for the songs that have joined a downloaded playlist or album since. */
export function useDownloadsKeepUp(): void {
  const { snapshot, storage, saving, error } = useMusic();
  const { keepUp } = useDownloads();
  // Only a library that was read in full, with no change still on its way, says what is in a list.
  const complete = snapshot && !saving && !error && !snapshot.offline && !snapshot.failures?.length;
  useEffect(() => {
    if (complete) keepUp((list) => listSongs(snapshot, storage, list).flatMap(fileOf));
  }, [complete, snapshot, storage, keepUp]);
}
const fileOf = ({ contentUrl }: MusicTrack) => contentUrl ?? [];
const files = (tracks: readonly MusicTrack[]) => [...new Set(tracks.flatMap(fileOf))];
/**
 * Keeps every song of an album or playlist on this device, says how far it is, and undoes it.
 * Songs that join the list later follow by themselves.
 */
export function DownloadButton({
  id,
  name,
  tracks,
}: {
  id: string;
  name: string;
  tracks: readonly MusicTrack[];
}) {
  const { kept, waiting, download, remove } = useDownloads();
  const urls = files(tracks);
  if (!urls.length) return null;
  const done = urls.filter((url) => kept.has(url)).length;
  const coming = urls.filter((url) => waiting.has(url));
  if (coming.length)
    return (
      <span className="mus-downloading">
        <IconButton
          label={`Stop downloading ${name}`}
          variant="ghost"
          onClick={() => remove(coming, id)}
        >
          <Square size={16} aria-hidden="true" fill="currentColor" />
        </IconButton>
        <span className="mus-muted" role="status">
          <span>Downloading </span>
          {done + 1} of {done + coming.length}
        </span>
      </span>
    );
  const all = done === urls.length;
  return (
    <IconButton
      variant="ghost"
      label={all ? `Remove the download of ${name}` : `Download ${name}`}
      onClick={() => (all ? remove(urls, id) : download(urls, id))}
    >
      {all ? (
        <CircleCheck size={20} aria-hidden="true" className="mus-downloaded" />
      ) : (
        <CircleArrowDown size={20} aria-hidden="true" />
      )}
    </IconButton>
  );
}
/** Says that a song is on this device, or on its way. */
export function DownloadMark({ track }: { track: MusicTrack }) {
  const { kept, waiting } = useDownloads();
  const url = track.contentUrl;
  if (!url || !(kept.has(url) || waiting.has(url))) return null;
  const label = kept.has(url) ? "Downloaded" : "Downloading";
  return (
    <span role="img" aria-label={label} title={label} className="mus-mark">
      <CircleArrowDown size={14} aria-hidden="true" data-kept={kept.has(url) || undefined} />
    </span>
  );
}
/** What a song's menu offers for it. */
export function useSongDownload({ contentUrl }: MusicTrack) {
  const { kept, waiting, download, remove } = useDownloads();
  if (!contentUrl) return undefined;
  if (kept.has(contentUrl)) return { label: "Remove download", act: () => remove([contentUrl]) };
  if (waiting.has(contentUrl))
    return { label: "Stop downloading", act: () => remove([contentUrl]) };
  return { label: "Download", act: () => download([contentUrl]) };
}
