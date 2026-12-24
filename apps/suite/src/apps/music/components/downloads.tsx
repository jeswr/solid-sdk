// AUTHORED-BY Claude Opus 5.6
"use client";
import { IconButton } from "@jeswr/suite-ui";
import { CircleArrowDown, CircleCheck, Square } from "lucide-react";
import type { MusicTrack } from "../lib/data/library";
import { useDownloads } from "../state/downloads-context";

const files = (tracks: readonly MusicTrack[]) => [
  ...new Set(tracks.flatMap(({ contentUrl }) => contentUrl ?? [])),
];
/** Keeps every song of an album or playlist on this device, says how far it is, and undoes it. */
export function DownloadButton({ name, tracks }: { name: string; tracks: readonly MusicTrack[] }) {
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
          onClick={() => remove(coming)}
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
      onClick={() => (all ? remove(urls) : download(urls))}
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
