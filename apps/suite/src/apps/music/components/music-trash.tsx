// AUTHORED-BY Codex GPT-6
"use client";
import { Button, EmptyState, LoadingSkeleton } from "@jeswr/suite-ui";
import { Disc3, ListMusic, Music2, Sparkles, Trash2 } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppHeading } from "@/shell/app-frame";
import { songs } from "../lib/words";
import { useMusic } from "../state/music-context";
import type { TrashItem } from "../state/trash/item";
import { KEEP_MS, trashProblem } from "../state/trash/storage";

const icons = { album: Disc3, songs: Music2, playlist: ListMusic, smart: Sparkles };
function about(item: TrashItem) {
  if (item.kind === "songs") return item.count === 1 ? "Song" : songs(item.count);
  if (item.kind === "smart") return "Smart playlist";
  return `${item.kind === "album" ? "Album" : "Playlist"} · ${songs(item.count)}`;
}

export function MusicTrash() {
  const { readTrash, restore, snapshot, status, saving, refresh: readLibrary } = useMusic();
  const [items, setItems] = useState<TrashItem[]>();
  const [busy, setBusy] = useState<string>();
  const [message, setMessage] = useState("");
  const [problem, setProblem] = useState("");
  const controls = useRef<HTMLUListElement>(null);
  const header = useRef<HTMLElement>(null);
  const generation = useRef(0);
  const nextFocus = useRef<number>(undefined);
  const refresh = useCallback(async () => {
    const request = ++generation.current;
    try {
      const result = await readTrash();
      if (request !== generation.current) return;
      setItems(result.items);
      setProblem(result.incomplete ? "Some items in Trash couldn’t be checked." : "");
    } catch (error) {
      if (request === generation.current) setProblem(trashProblem(error));
    }
  }, [readTrash]);
  useEffect(() => {
    if (saving || busy) return;
    const load = () => void refresh();
    load();
    window.addEventListener("focus", load);
    window.addEventListener("online", load);
    return () => {
      generation.current++;
      window.removeEventListener("focus", load);
      window.removeEventListener("online", load);
    };
  }, [refresh, busy, saving]);
  useEffect(() => {
    const index = nextFocus.current;
    if (index === undefined || busy) return;
    nextFocus.current = undefined;
    const rows = controls.current?.querySelectorAll("button");
    (rows?.[Math.min(index, rows.length - 1)] ?? header.current?.querySelector("h1"))?.focus();
  }, [busy]);
  const disabled = Boolean(busy || saving || !snapshot || snapshot.offline);
  const putBack = async (item: TrashItem, index: number) => {
    if (disabled) return;
    setMessage("");
    setBusy(item.id);
    try {
      if (await restore(item)) {
        setItems((current) => current?.filter((row) => row.id !== item.id));
        setMessage(`Restored “${item.name}”.`);
      }
    } finally {
      nextFocus.current = index;
      setBusy(undefined);
    }
  };
  return (
    <>
      <header ref={header} className="mus-page-header">
        <div>
          <AppHeading tabIndex={-1}>Trash</AppHeading>
          <p className="mus-muted">
            Deleted songs, albums and playlists stay here for 30 days. Restoring them doesn’t
            restart sharing.
          </p>
        </div>
      </header>
      {problem && (
        <div className="mus-read-notice" role="alert">
          <p>{problem}</p>
          <Button variant="outline" onClick={() => void refresh()} disabled={Boolean(busy)}>
            Try again
          </Button>
        </div>
      )}
      {((status === "error" && !snapshot) || snapshot?.offline) && (
        <div className="mus-read-notice" role="alert">
          <p>
            {snapshot?.offline
              ? "Connect to the internet to restore music."
              : "Music couldn’t open your library. Open it again to restore music."}
          </p>
          <Button variant="outline" onClick={() => void readLibrary()} disabled={Boolean(busy)}>
            Reload library
          </Button>
        </div>
      )}
      {message && <p className="mus-muted">{message}</p>}
      {!items && !problem && <LoadingSkeleton label="Checking Trash" preset="table" />}
      {items?.length === 0 && !problem && (
        <EmptyState
          title="Trash is empty"
          body="When you delete music, you can put it back here."
          icon={<Trash2 size={24} aria-hidden="true" />}
          primaryAction={
            <Button asChild>
              <Link href="/music/tracks">Browse songs</Link>
            </Button>
          }
        />
      )}
      {items && items.length > 0 && (
        <ul ref={controls} aria-label="Deleted music" className="mus-trash-list">
          {items.map((item, index) => {
            const Icon = icons[item.kind];
            const expires = new Date(item.at + KEEP_MS);
            return (
              <li key={item.id}>
                <Icon aria-hidden="true" size={21} />
                <div>
                  <strong>{item.name}</strong>
                  <p className="mus-muted" id={`deleted-${item.id}`}>
                    {about(item)} · Deleted{" "}
                    <time dateTime={new Date(item.at).toISOString()}>
                      {new Date(item.at).toLocaleDateString(undefined, {
                        month: "short",
                        day: "numeric",
                      })}
                    </time>
                  </p>
                  <p className="mus-muted">
                    Restore by{" "}
                    <time dateTime={expires.toISOString()}>
                      {expires.toLocaleString(undefined, {
                        month: "short",
                        day: "numeric",
                        hour: "numeric",
                        minute: "2-digit",
                      })}
                    </time>
                  </p>
                </div>
                <Button
                  variant="outline"
                  aria-disabled={disabled}
                  aria-label={`Restore ${item.name}`}
                  aria-describedby={`deleted-${item.id}`}
                  onClick={() => void putBack(item, index)}
                >
                  {busy === item.id ? "Restoring…" : "Restore"}
                </Button>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
