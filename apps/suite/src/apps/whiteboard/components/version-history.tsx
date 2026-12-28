// AUTHORED-BY Claude Opus 5.6
"use client";
import { type Scene, sceneToSvg } from "@jeswr/excalidraw-scene";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Input,
} from "@jeswr/suite-ui";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { DocumentVersionPanel } from "@/components/document-version-panel";
import { dateLocale } from "@/lib/dates";
import { useDisplayNames } from "@/lib/profile/use-display-names";
import { withoutComments } from "../lib/comments";
import { type BoardVersion, MAX_VERSION_NAME } from "../lib/versions";

/** What the editor needs of the versions of the board it has open. */
export interface BoardHistory {
  list: () => Promise<BoardVersion[]>;
  load: (version: BoardVersion) => Promise<Scene>;
  keep: (scene: Scene, name?: string) => Promise<BoardVersion>;
}
function Picture({ scene, label }: { scene: Scene; label: string }) {
  const src = useMemo(
    () =>
      `data:image/svg+xml;charset=utf-8,${encodeURIComponent(sceneToSvg(withoutComments(scene), { background: true }))}`,
    [scene],
  );
  // biome-ignore lint/performance/noImgElement: a local generated picture needs no image optimiser.
  return <img className="wb-version-picture" alt={label} src={src} draggable={false} />;
}
export function VersionHistory({
  history,
  current,
  readOnly,
  onRestore,
  onClose,
}: {
  history: BoardHistory;
  current: Scene;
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
  const [error, setError] = useState<string>();
  /** The board as it is at this moment: others may draw on it while this is open. */
  const live = useRef(current);
  live.current = current;
  const displayName = useDisplayNames((versions ?? []).map(({ creator }) => creator));
  const reload = useCallback(
    () =>
      history.list().then(setVersions, () => {
        setVersions((known) => known ?? []);
        setError("Couldn't load the versions of this board. Check your connection and try again.");
      }),
    [history],
  );
  useEffect(() => void reload(), [reload]);
  const version = versions?.find(({ url }) => url === selected);
  useEffect(() => {
    if (!version) return;
    let live = true;
    setError(undefined);
    history.load(version).then(
      (scene) => live && setLoaded({ url: version.url, scene }),
      () => live && setError("Couldn't open this version. Try again, or choose another one."),
    );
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
      .catch(() => setError(failed))
      .finally(() => setBusy(false));
  };
  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="wb-versions" aria-labelledby={headingId} showCloseButton={false}>
        <DialogDescription className="sr-only">
          Look at earlier versions of this board. Restoring one keeps the board as it is now.
        </DialogDescription>
        <DocumentVersionPanel
          className="wb-versions-panel"
          headingId={headingId}
          heading={<DialogTitle id={headingId}>Version history</DialogTitle>}
          close={onClose}
          closeLabel="Close version history"
          listLabel="Board versions"
          loading={!versions}
          error={error}
          selectedId={version?.url}
          choose={setSelected}
          entries={(versions ?? []).map(({ url, created, name, creator }) => ({
            id: url,
            created,
            label: name,
            author: creator && displayName(creator),
            authorId: creator,
          }))}
          emptyMessage="No earlier versions yet. One is kept when the board starts to change while you have it open, and every ten minutes while that goes on."
          preview={
            <section className="wb-version-preview" aria-label="The board in this version">
              {scene ? (
                <Picture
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
                      await history.keep(live.current, name);
                      setName("");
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
                    let kept: Scene | undefined;
                    for (let tries = 0; kept !== live.current && tries < 3; tries++) {
                      kept = live.current;
                      await history.keep(kept);
                    }
                    onRestore(scene);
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
