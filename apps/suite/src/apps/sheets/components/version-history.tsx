// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Input,
  toast,
} from "@jeswr/suite-ui";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { PrivateContainerError } from "@/lib/private-container-error";
import { useDisplayNames } from "@/lib/profile/use-display-names";
import { useDateFormat } from "@/lib/use-date-format";
import type { SheetEngine, Snapshot } from "../lib/contract";
import { loadEngine } from "../lib/engine";
import type { SheetVersion, VersionHistory } from "../lib/versions";
import { type ChangedCell, changedCells, describeChanges } from "../lib/versions/compare";
import { ChartWorkspace } from "./chart-workspace";
import { VersionChanges } from "./version-changes";
import "./version-history.css";

/** A separate read-only engine has no change listeners or save connection. */
export function VersionPreview({
  snapshot,
  changes,
}: {
  snapshot: Snapshot;
  /** The cells that differ now, to outline them. */
  changes?: readonly ChangedCell[] | undefined;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [error, setError] = useState(false);
  const [engine, setEngine] = useState<SheetEngine>();
  useEffect(() => {
    let live = true;
    let dispose: (() => void) | undefined;
    setError(false);
    void (async () => {
      const mount = await loadEngine();
      if (!live || !host.current) return;
      const engine = await mount(host.current, {
        snapshot,
        readOnly: true,
        dark: document.documentElement.classList.contains("dark"),
        compact: true,
      });
      if (!live) {
        engine.dispose();
        return;
      }
      setEngine(engine);
      dispose = () => {
        setEngine(undefined);
        engine.dispose();
      };
    })().catch(() => {
      if (live) setError(true);
    });
    return () => {
      live = false;
      dispose?.();
    };
  }, [snapshot]);
  return (
    <section aria-label="Version preview" className="sht-version-preview">
      {error && <p role="alert">Couldn't preview this version.</p>}
      {engine && changes && <VersionChanges engine={engine} changes={changes} />}
      <div ref={host} className="sht-version-grid" />
      {/* It draws the charts over the cells, and asking for it lets a finger scroll them. */}
      {engine && <ChartWorkspace engine={engine} snapshot={snapshot} readOnly open={false} />}
    </section>
  );
}

export function SheetVersionHistory({
  history,
  readOnly,
  namingCurrent = false,
  prepare,
  restore,
  copy,
  close,
  current,
}: {
  history: VersionHistory;
  readOnly: boolean;
  namingCurrent?: boolean;
  prepare: () => Promise<void>;
  restore: (snapshot: Snapshot) => Promise<void>;
  copy: (snapshot: Snapshot) => Promise<void>;
  close: () => void;
  /** The spreadsheet as it is now, to say how a version differs from it. */
  current?: () => Snapshot | undefined;
}) {
  const [versions, setVersions] = useState<SheetVersion[]>([]);
  const [selected, setSelected] = useState<SheetVersion>();
  const [preview, setPreview] = useState<Snapshot>();
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [naming, setNaming] = useState(namingCurrent);
  const [name, setName] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const sequence = useRef(0);
  const live = useRef(true);
  const permission = useRef(readOnly);
  permission.current = readOnly;
  const nameId = useId();
  const nameField = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (naming) nameField.current?.focus();
  }, [naming]);
  const currentRef = useRef(current);
  currentRef.current = current;
  const nameOf = useDisplayNames(versions.flatMap(({ author }) => author ?? []));
  const { formatDay, formatTime } = useDateFormat();
  const dayOf = (at: Date) => {
    const midnight = new Date().setHours(0, 0, 0, 0);
    const days = Math.round((midnight - new Date(at).setHours(0, 0, 0, 0)) / 86_400_000);
    return days === 0 ? "Today" : days === 1 ? "Yesterday" : formatDay(at);
  };
  /** Newest first, under the day they were saved. */
  const days = new Map<string, SheetVersion[]>();
  for (const version of versions) {
    const day = dayOf(new Date(version.created));
    days.set(day, [...(days.get(day) ?? []), version]);
  }
  const changes = useMemo(() => {
    const now = preview && currentRef.current?.();
    return now && changedCells(preview, now);
  }, [preview]);
  const titleOf = ({ name, created }: SheetVersion) => {
    const at = new Date(created);
    return name ?? `${dayOf(at)}, ${formatTime(at)}`;
  };
  const chooseRef = useRef<(version: SheetVersion) => Promise<void>>(async () => {});
  useEffect(() => {
    let active = true;
    live.current = true;
    const untouched = sequence.current;
    void history.list().then(
      (entries) => {
        if (active) {
          setVersions(entries);
          setLoading(false);
          // Something to look at straight away: the newest is what most people come for.
          // Not over a name that someone began to type while the list was on its way.
          if (entries[0] && !namingCurrent && sequence.current === untouched)
            void chooseRef.current(entries[0]);
        }
      },
      () => {
        if (active) {
          setError("Couldn't load version history. Close and try again.");
          setLoading(false);
        }
      },
    );
    return () => {
      active = false;
      live.current = false;
      sequence.current++;
    };
  }, [history, namingCurrent]);
  const choose = async (version: SheetVersion) => {
    const request = ++sequence.current;
    setSelected(version);
    setPreview(undefined);
    setConfirm(false);
    setConfirmDelete(false);
    setNaming(false);
    setError(undefined);
    setLoading(true);
    try {
      const snapshot = await history.load(version.url);
      if (live.current && request === sequence.current) setPreview(snapshot);
    } catch {
      if (live.current && request === sequence.current) setError("Couldn't load this version.");
    } finally {
      if (live.current && request === sequence.current) setLoading(false);
    }
  };
  chooseRef.current = choose;
  const run = async (work: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    try {
      await work();
    } catch (error) {
      if (!live.current) return;
      // Version history wider than the workbook (pr564 F4) explains itself; matched by name so
      // this dialog does not load the access checker.
      setError(
        error instanceof PrivateContainerError ||
          (error instanceof Error && error.name === "VersionAccessError")
          ? error.message
          : "Couldn't complete this action. Your version is still available.",
      );
    } finally {
      if (live.current) setBusy(false);
    }
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <DialogContent
        className="sht-history-dialog"
        onInteractOutside={(event) => event.preventDefault()}
        onOpenAutoFocus={(event) => {
          if (!nameField.current) return;
          event.preventDefault();
          nameField.current.focus();
        }}
      >
        <DialogTitle>Version history</DialogTitle>
        <DialogDescription>
          See how this spreadsheet looked before, and go back to it if you want.
        </DialogDescription>
        {error && <p role="alert">{error}</p>}
        <div className="sht-history-layout">
          <div className="sht-version-side">
            <Button
              variant="outline"
              disabled={readOnly || busy}
              onClick={() => {
                if (permission.current) return;
                setSelected(undefined);
                setPreview(undefined);
                sequence.current++;
                setLoading(false);
                setName("");
                setNaming(true);
                setConfirm(false);
              }}
            >
              Name current version
            </Button>
            {!loading && !error && versions.length === 0 && (
              <p>No earlier versions yet. One is kept now and then while you edit.</p>
            )}
            <section aria-label="Spreadsheet versions" className="sht-version-list">
              {[...days].map(([day, saved]) => (
                <div key={day}>
                  <h3>{day}</h3>
                  <ul>
                    {saved.map((version) => {
                      const time = (
                        <time dateTime={version.created}>
                          {formatTime(new Date(version.created))}
                        </time>
                      );
                      return (
                        <li key={version.url}>
                          <button
                            type="button"
                            disabled={busy}
                            aria-current={selected?.url === version.url ? "true" : undefined}
                            onClick={() => void choose(version)}
                          >
                            <strong>{version.name ?? time}</strong>
                            {version.name && time}
                            <small>
                              {version.author ? nameOf(version.author) : "Unknown author"}
                            </small>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ))}
            </section>
          </div>
          <div className="sht-version-main">
            {selected && (
              <div>
                <h3>{titleOf(selected)}</h3>
                {changes && <p>{describeChanges(changes)}</p>}
              </div>
            )}
            {selected && (
              <div className="sht-version-actions">
                <Button
                  disabled={readOnly || busy || !preview}
                  onClick={() => {
                    if (permission.current) return;
                    setConfirm(true);
                    setConfirmDelete(false);
                  }}
                >
                  Restore this version
                </Button>
                <Button
                  variant="outline"
                  disabled={readOnly || busy}
                  onClick={() => {
                    if (permission.current) return;
                    setName(selected.name ?? "");
                    setNaming(true);
                    setConfirm(false);
                    setConfirmDelete(false);
                  }}
                >
                  Name this version
                </Button>
                <Button
                  variant="outline"
                  disabled={busy || !preview}
                  onClick={() =>
                    void run(async () => {
                      if (preview) await copy(preview);
                    })
                  }
                >
                  Make a copy
                </Button>
                {history.remove && (
                  <Button
                    variant="outline"
                    disabled={readOnly || busy}
                    onClick={() => {
                      if (permission.current) return;
                      setConfirmDelete(true);
                      setConfirm(false);
                      setNaming(false);
                    }}
                  >
                    Delete this version
                  </Button>
                )}
              </div>
            )}
            {confirmDelete && selected && !readOnly && (
              <fieldset aria-label="Confirm delete">
                <p>Delete this version? It can't be restored afterwards.</p>
                <Button
                  disabled={busy}
                  onClick={() => {
                    if (permission.current) return;
                    void run(async () => {
                      await history.remove?.(selected);
                      // The version is gone: drop it before re-listing, so a failed refresh
                      // never shows it again or says it is still available.
                      sequence.current++;
                      setVersions((current) =>
                        current.filter((entry) => entry.url !== selected.url),
                      );
                      setSelected(undefined);
                      setPreview(undefined);
                      setConfirmDelete(false);
                      const entries = await history.list().catch(() => undefined);
                      if (!live.current) return;
                      if (entries) setVersions(entries);
                      else
                        setError(
                          "Version deleted, but the list couldn't refresh. Close and reopen version history.",
                        );
                    });
                  }}
                >
                  Delete
                </Button>
                <Button variant="outline" disabled={busy} onClick={() => setConfirmDelete(false)}>
                  Cancel
                </Button>
              </fieldset>
            )}
            {naming && !readOnly && (
              <form
                className="sht-version-name"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (permission.current || !name.trim()) return;
                  void run(async () => {
                    if (selected) await history.name(selected, name.trim());
                    else {
                      await prepare();
                      if (permission.current) return;
                      await history.capture(name.trim());
                      if (namingCurrent && live.current) {
                        toast.success(`Saved this version as ${name.trim()}.`);
                        close();
                        return;
                      }
                    }
                    const entries = await history.list();
                    if (!live.current) return;
                    setVersions(entries);
                    setSelected((current) => entries.find((entry) => entry.url === current?.url));
                    setNaming(false);
                  });
                }}
              >
                <label htmlFor={nameId}>Version name</label>
                <Input
                  ref={nameField}
                  id={nameId}
                  value={name}
                  maxLength={200}
                  onChange={(event) => setName(event.target.value)}
                />
                <div className="sht-version-actions">
                  <Button type="submit" disabled={busy || !name.trim()}>
                    Save name
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={busy}
                    onClick={() => (namingCurrent && !selected ? close() : setNaming(false))}
                  >
                    Cancel
                  </Button>
                </div>
              </form>
            )}
            {confirm && !readOnly && (
              <fieldset aria-label="Confirm restore">
                <p>
                  Restore this version? Your current content will be saved in version history first.
                </p>
                <Button
                  disabled={busy}
                  onClick={() => {
                    if (permission.current || !preview) return;
                    void run(async () => {
                      await restore(preview);
                      toast.success(
                        selected ? `Restored “${titleOf(selected)}”` : "Restored this version",
                      );
                      if (live.current) close();
                    });
                  }}
                >
                  Restore
                </Button>
                <Button variant="outline" disabled={busy} onClick={() => setConfirm(false)}>
                  Cancel
                </Button>
              </fieldset>
            )}
            {loading && (
              <div className="sht-skeleton" role="status" aria-label="Loading versions">
                <span />
                <span />
                <span />
              </div>
            )}
            {preview && <VersionPreview snapshot={preview} changes={changes} />}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
