// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
"use client";
import { isColour, type Scene, sceneToSvg } from "@jeswr/excalidraw-scene";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  IconButton,
  Input,
} from "@jeswr/suite-ui";
import { Image as ImageIcon, List, Maximize, ZoomIn } from "lucide-react";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { DocumentVersionPanel } from "@/components/document-version-panel";
import { dateLocale } from "@/lib/dates";
import { useDisplayNames } from "@/lib/profile/use-display-names";
import { withoutComments } from "../lib/comments";
import { WHITE } from "../lib/palette";
import { type BoardVersion, MAX_VERSION_NAME } from "../lib/versions";
import { ShapeNames } from "./scene-layer";

/** What the editor needs of the versions of the board it has open. */
export interface BoardHistory {
  list: () => Promise<BoardVersion[]>;
  load: (version: BoardVersion) => Promise<Scene>;
  keep: (scene: Scene, name?: string) => Promise<BoardVersion>;
}
function Picture({ scene, label }: { scene: Scene; label: string }) {
  const [list, setList] = useState(false);
  const [zoom, setZoom] = useState<{ width: number; height: number }>();
  const picture = useRef<HTMLImageElement>(null);
  const preview = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (zoom) preview.current?.focus();
  }, [zoom]);
  const enlarge = () => {
    const image = picture.current;
    if (!image || zoom) return setZoom(undefined);
    const width = image.naturalWidth || 1;
    const height = image.naturalHeight || 1;
    const fit = Math.min(image.clientWidth / width, image.clientHeight / height);
    const scale = Math.max(fit * 2, Math.min(1, fit * 4));
    setZoom({ width: width * scale, height: height * scale });
  };
  const src = useMemo(
    () =>
      `data:image/svg+xml;charset=utf-8,${encodeURIComponent(sceneToSvg(withoutComments(scene), { background: true }))}`,
    [scene],
  );
  const backgroundColor = isColour(scene.appState.viewBackgroundColor)
    ? scene.appState.viewBackgroundColor
    : WHITE;
  return (
    <div className="wb-version-detail">
      <div className="wb-version-tools">
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            setZoom(undefined);
            setList(!list);
          }}
        >
          {list ? (
            <ImageIcon size={16} aria-hidden="true" />
          ) : (
            <List size={16} aria-hidden="true" />
          )}
          {list ? "View as drawing" : "View as list"}
        </Button>
        {!list && (
          <IconButton
            variant="ghost"
            label={zoom ? "Fit preview" : "Zoom in on preview"}
            onClick={enlarge}
          >
            {zoom ? (
              <Maximize size={18} aria-hidden="true" />
            ) : (
              <ZoomIn size={18} aria-hidden="true" />
            )}
          </IconButton>
        )}
      </div>
      {list ? (
        // biome-ignore lint/a11y/noNoninteractiveTabindex: let the keyboard scroll a long list without moving the dialog.
        <section className="wb-version-picture" aria-label={label} tabIndex={0}>
          <ShapeNames scene={scene} label="Shapes in this version" />
        </section>
      ) : (
        <section
          ref={preview}
          className="wb-version-picture"
          aria-label={zoom ? "Enlarged drawing" : undefined}
          tabIndex={zoom ? 0 : undefined}
          style={{ backgroundColor }}
        >
          {/* biome-ignore lint/performance/noImgElement: a local generated picture needs no image optimiser. */}
          <img ref={picture} alt={label} src={src} style={zoom} draggable={false} />
        </section>
      )}
    </div>
  );
}
export function VersionHistory({
  history,
  current,
  latest,
  readOnly,
  onRestore,
  onClose,
}: {
  history: BoardHistory;
  current: Scene;
  /** Includes any changes received just before React paints the new drawing. */
  latest?: () => Scene;
  readOnly: boolean;
  onRestore: (scene: Scene) => void;
  onClose: () => void;
}) {
  const headingId = useId();
  const [versions, setVersions] = useState<BoardVersion[]>();
  const [selected, setSelected] = useState<string>();
  const [loaded, setLoaded] = useState<{ url: string; scene: Scene }>();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ message: string; retry?: () => void }>();
  /** The board as it is at this moment: others may draw on it while this is open. */
  const live = useRef(current);
  live.current = current;
  const drawing = () => latest?.() ?? live.current;
  // A backup can finish after leaving the dialog. It no longer authorises a restore.
  const restoring = useRef<AbortController | null>(null);
  useEffect(() => {
    if (readOnly) restoring.current?.abort();
    return () => restoring.current?.abort();
  }, [readOnly]);
  const close = () => {
    restoring.current?.abort();
    onClose();
  };
  const displayName = useDisplayNames((versions ?? []).map(({ creator }) => creator));
  const reload = useCallback(
    function list(): Promise<void> {
      setError(undefined);
      return history.list().then(setVersions, () => {
        setVersions((known) => known ?? []);
        setError({
          message: "Couldn't load the versions of this board. Check your connection.",
          retry: () => {
            setVersions(undefined);
            void list();
          },
        });
      });
    },
    [history],
  );
  useEffect(() => void reload(), [reload]);
  const version = versions?.find(({ url }) => url === selected);
  useEffect(() => {
    if (!version) return;
    let live = true;
    const open = () => {
      setError(undefined);
      history.load(version).then(
        (scene) => live && setLoaded({ url: version.url, scene }),
        () =>
          live &&
          setError({
            message: "Couldn't open this version. Try again or choose another one.",
            retry: open,
          }),
      );
    };
    open();
    return () => {
      live = false;
    };
  }, [version, history]);
  const scene = version ? (loaded?.url === version.url ? loaded.scene : undefined) : current;
  const act = (work: () => Promise<void>, failed: string) => {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    void work()
      .catch(() => setError({ message: failed }))
      .finally(() => setBusy(false));
  };
  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent className="wb-versions" aria-labelledby={headingId} showCloseButton={false}>
        <DialogDescription className="sr-only">
          Look at earlier versions of this board. Restoring one keeps the board as it is now.
        </DialogDescription>
        <DocumentVersionPanel
          className="wb-versions-panel"
          headingId={headingId}
          heading={<DialogTitle id={headingId}>Version history</DialogTitle>}
          close={close}
          closeLabel="Close version history"
          listLabel="Board versions"
          loading={!versions}
          error={error?.message}
          selectedId={version?.url}
          choose={(id) => {
            if (id === selected) return;
            restoring.current?.abort();
            setError(undefined);
            setLoaded(undefined);
            setSelected(id);
          }}
          entries={(versions ?? []).map(({ url, created, name, creator, fromEditor }) => ({
            id: url,
            created,
            label: name,
            author: fromEditor ? "Saved by an editor" : creator && displayName(creator),
            authorId: creator,
          }))}
          emptyMessage={
            error ? "" : "No earlier versions yet. You can name the current drawing to keep it."
          }
          preview={
            <section className="wb-version-preview" aria-label="The board in this version">
              {error?.retry && (
                <Button variant="outline" onClick={error.retry}>
                  Try again
                </Button>
              )}
              {scene ? (
                <Picture
                  key={version?.url ?? "current"}
                  scene={scene}
                  label={
                    version
                      ? `The board on ${new Date(version.created).toLocaleString(dateLocale())}`
                      : "The board now"
                  }
                />
              ) : (
                !error && <p role="status">Opening this version…</p>
              )}
              {!version && !readOnly && (
                <form
                  className="wb-version-name"
                  onSubmit={(event) => {
                    event.preventDefault();
                    if (!name.trim()) return;
                    act(async () => {
                      await history.keep(drawing(), name);
                      setName((now) => (now === name ? "" : now));
                      await reload();
                    }, "Couldn't keep this version. Try again when you're connected.");
                  }}
                >
                  <Input
                    aria-label="Name for this version"
                    placeholder="Name this version to keep it"
                    value={name}
                    maxLength={MAX_VERSION_NAME}
                    onChange={(event) => setName(event.target.value)}
                  />
                  <Button type="submit" variant="outline" disabled={busy || !name.trim()}>
                    Keep
                  </Button>
                </form>
              )}
            </section>
          }
          restoreAction={
            !readOnly && (
              <Button
                disabled={busy || !scene}
                onClick={() =>
                  scene &&
                  act(async () => {
                    // What came in while a copy was being kept is kept as well.
                    const request = new AbortController();
                    restoring.current = request;
                    for (let tries = 0; tries < 3; tries++) {
                      const kept = drawing();
                      await history.keep(kept);
                      if (request.signal.aborted) return;
                      if (kept === drawing()) return onRestore(scene);
                    }
                    setError({
                      message:
                        "The board is still changing. Nothing was restored. Try again when drawing pauses.",
                    });
                  }, "Couldn't keep the board as it is now, so nothing was restored. Try again when you're connected.")
                }
              >
                {busy ? "Restoring…" : "Restore this version"}
              </Button>
            )
          }
        />
      </DialogContent>
    </Dialog>
  );
}
