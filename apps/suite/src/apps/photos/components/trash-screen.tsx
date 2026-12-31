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
  const [versions, setVersions] = useState<ReadonlyMap<string, string | null>>(new Map());
  const [review, setReview] = useState<ReadonlyMap<string, string>>();
  const [changed, setChanged] = useState(false);
  const confirm = (
    kind: "empty" | "purge",
    targets: readonly { url: string; etag: string | null }[],
    files?: ReadonlyMap<string, string>,
  ) => {
    setChanged(false);
    setVersions(new Map(targets.map(({ url, etag }) => [url, etag])));
    setReview(files);
    setConfirmation(kind);
  };
  const chosen = state.trash.filter((item) => selected.has(item.url) && !item.reviewFiles);
  const unfinished = state.trash.filter((item) => item.status === "needs-recovery").length;
  // Someone who has just tried to get a photo back doesn't mean it when emptying the trash.
  const wanted = state.trash.filter(
    ({ url, record }) => record.state !== "purging" && state.unrestored.has(url),
  );
  const emptied = state.trash.filter(
    ({ url, status, record, reviewFiles }) =>
      !reviewFiles && status !== "needs-recovery" && record.state !== "restoring" && !state.unrestored.has(url),
  );
  const resumable = chosen.filter((item) => item.status === "needs-recovery").map((x) => x.url);
  const complete = chosen.filter((item) => item.status !== "needs-recovery");
  const restorable = complete.filter(({ record }) => record.state !== "purging");
  const deletable = complete.filter(({ record }) => record.state !== "restoring");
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
              confirm("empty", emptied);
            }}
          >
            Empty trash
          </Button>
        )}
      </header>
      {changed && (
        <p className="pho-warning" role="alert">
          Trash changed. Check the photos and choose again.
        </p>
      )}
      {state.trash.some((item) => item.reviewFiles) && (
        <p className="pho-warning" role="status">
          An earlier deletion stopped before Photos recorded the file versions. Empty trash keeps
          these photos. Review the remaining files one photo at a time.
        </p>
      )}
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
            ...(restorable.length
              ? [
                  {
                    id: "restore",
                    label: "Restore",
                    icon: <RotateCcw size={18} />,
                    onSelect: () =>
                      void state.restore(restorable.map((item) => item.url)).then(thenClear),
                  },
                ]
              : []),
            ...(deletable.length
              ? [
                  {
                    id: "purge",
                    label: "Delete forever",
                    icon: <Trash2 size={18} />,
                    onSelect: () => confirm("purge", deletable),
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
            {state.trash.map(({ url, etag, photo, status, record, reviewFiles }) => (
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
                      disabled={!!reviewFiles}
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
                      {record.state !== "purging" && (
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => void state.restore([url])}
                        >
                          Restore
                        </Button>
                      )}
                      {record.state !== "restoring" && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => confirm("purge", [{ url, etag }], reviewFiles)}
                        >
                          {reviewFiles ? "Review files" : "Delete forever"}
                        </Button>
                      )}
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
        title={review ? "Delete the remaining files?" : confirmation === "empty" ? "Empty trash?" : "Delete forever?"}
        description={
          review
            ? `These files may have changed since the first deletion. Delete ${[...review.keys()].map((file) => file.split("/").slice(-2).join("/")).join(" and ")} forever? This can't be undone.`
            : confirmation === "empty" && emptied.length < state.trash.length
            ? "Photos that need review or recovery, or that you tried to restore, are kept. Everything else is deleted, and can't be recovered."
            : "The original files are deleted too, and can't be recovered."
        }
        action={confirmation === "empty" ? "Empty trash" : "Delete forever"}
        onConfirm={async () => {
          const current = new Map(state.trash.map((item) => [item.url, item]));
          for (const [url, version] of versions) {
            const item = current.get(url);
            if (
              !item ||
              item.etag !== version ||
              item.status === "needs-recovery" ||
              item.record.state === "restoring" ||
              (!review && item.reviewFiles) ||
              (confirmation === "empty" && state.unrestored.has(url))
            ) {
              clear();
              setChanged(true);
              setConfirmation(null);
              return false;
            }
          }
          const targets = [...versions.keys()];
          const ok = review ? await state.purge(targets, review) : await state.purge(targets);
          thenClear(ok);
          return ok;
        }}
      />
    </div>
  );
}
