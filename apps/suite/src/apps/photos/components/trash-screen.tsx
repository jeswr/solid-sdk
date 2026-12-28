// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
"use client";
import { Badge, Button, EmptyState } from "@jeswr/suite-ui";
import { RotateCcw, Trash2 } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { AppHeading } from "@/shell/app-frame";
import { usePhotos } from "../state/photos-context";
import { ConfirmDialog } from "./album-dialogs";
import { LibraryState } from "./library-state";
import { PhotoImage } from "./photo-image";
import { SelectionBar, useSelection } from "./selection";
import { VideoBadge } from "./video-badge";

export function TrashScreen() {
  const state = usePhotos();
  const { selected, setSelected, clear } = useSelection("trash");
  const [confirmation, setConfirmation] = useState<"empty" | "purge" | null>(null);
  const [purgeUrls, setPurgeUrls] = useState<string[]>([]);
  const chosen = state.trash.filter((item) => selected.has(item.url));
  const unfinished = state.trash.filter((item) => item.status === "needs-recovery").length;
  // Someone who has just tried to get a photo back doesn't mean it when emptying the trash.
  const wanted = state.trash.filter(({ url }) => state.unrestored.has(url));
  const emptied = state.trash.filter(
    ({ url, status }) => status !== "needs-recovery" && !state.unrestored.has(url),
  );
  const resumable = chosen.filter((item) => item.status === "needs-recovery").map((x) => x.url);
  const complete = chosen.filter((item) => item.status !== "needs-recovery").map((x) => x.url);
  const thenClear = (ok: boolean) => {
    if (ok) clear();
  };
  const toggle = (url: string) => {
    const next = new Set(selected);
    if (!next.delete(url)) next.add(url);
    setSelected(next);
  };
  return (
    <div className="pho-page">
      <header className="pho-page-header">
        <div className="pho-header-text">
          <AppHeading>Trash</AppHeading>
          <p>Photos stay here until you delete them forever.</p>
        </div>
        {state.trash.length > 0 && (
          <Button
            variant="outline"
            disabled={!emptied.length}
            onClick={() => {
              // Only what is listed now: not a photo that is just being restored.
              setPurgeUrls(emptied.map((x) => x.url));
              setConfirmation("empty");
            }}
          >
            Empty trash
          </Button>
        )}
      </header>
      {unfinished > 0 && (
        <div className="pho-warning" role="status">
          {unfinished === 1
            ? "1 photo is only partly deleted, and is still in your library."
            : `${unfinished} photos are only partly deleted, and are still in your library.`}{" "}
          Resume before you restore it or delete it forever.
        </div>
      )}
      {wanted.length > 0 && (
        <div className="pho-warning" role="status">
          {wanted.length === 1
            ? "1 photo couldn't be restored. Emptying the trash keeps it."
            : `${wanted.length} photos couldn't be restored. Emptying the trash keeps them.`}{" "}
          <Button
            variant="ghost"
            size="sm"
            onClick={() => void state.restore(wanted.map(({ url }) => url))}
          >
            Try again
          </Button>
        </div>
      )}
      {chosen.length > 0 && (
        <SelectionBar
          count={chosen.length}
          onClear={clear}
          actions={[
            ...(resumable.length
              ? [
                  {
                    id: "resume",
                    label: "Resume",
                    icon: <RotateCcw size={18} />,
                    onSelect: () => void state.resume(resumable).then(thenClear),
                  },
                ]
              : []),
            ...(complete.length
              ? [
                  {
                    id: "restore",
                    label: "Restore",
                    icon: <RotateCcw size={18} />,
                    onSelect: () => void state.restore(complete).then(thenClear),
                  },
                  {
                    id: "purge",
                    label: "Delete forever",
                    icon: <Trash2 size={18} />,
                    onSelect: () => {
                      setPurgeUrls(complete);
                      setConfirmation("purge");
                    },
                  },
                ]
              : []),
          ]}
        />
      )}
      <LibraryState>
        {!state.trash.length ? (
          <EmptyState
            icon={<Trash2 size={24} />}
            title="Trash is empty"
            body="Photos and videos that you delete appear here."
            primaryAction={
              <Button asChild>
                <Link href="/photos">Go to Photos</Link>
              </Button>
            }
          />
        ) : (
          <ul className="pho-trash">
            {state.trash.map(({ url, photo, status }) => (
              <li key={url} className="pho-trash-card" data-selected={selected.has(url)}>
                <label className="pho-trash-image">
                  <PhotoImage
                    url={
                      photo.thumbnailUrl ?? (photo.kind === "video" ? undefined : photo.contentUrl)
                    }
                    name={photo.name}
                  />
                  <VideoBadge photo={photo} />
                  <span className="pho-select">
                    <input
                      type="checkbox"
                      data-photo-ref={url}
                      aria-label={`Select ${photo.name}`}
                      checked={selected.has(url)}
                      onChange={() => toggle(url)}
                    />
                  </span>
                </label>
                <div className="pho-card-body">
                  <p className="pho-card-name">{photo.name}</p>
                  {status === "needs-recovery" ? (
                    <>
                      <Badge>Partly deleted</Badge>
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => void state.resume([url])}
                      >
                        Resume
                      </Button>
                    </>
                  ) : (
                    <>
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => void state.restore([url])}
                      >
                        Restore
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          setPurgeUrls([url]);
                          setConfirmation("purge");
                        }}
                      >
                        Delete forever
                      </Button>
                    </>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </LibraryState>
      <ConfirmDialog
        open={confirmation !== null}
        onClose={() => setConfirmation(null)}
        title={confirmation === "empty" ? "Empty trash?" : "Delete forever?"}
        description={
          confirmation === "empty" && emptied.length < state.trash.length
            ? "Photos that are only partly deleted, or that you tried to restore, are kept. Everything else is deleted, and can't be recovered."
            : "The original files are deleted too, and can't be recovered."
        }
        action={confirmation === "empty" ? "Empty trash" : "Delete forever"}
        onConfirm={async () => {
          const ok = await state.purge(purgeUrls);
          thenClear(ok);
          return ok;
        }}
      />
    </div>
  );
}
