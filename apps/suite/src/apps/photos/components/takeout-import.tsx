// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
"use client";
import { Button } from "@jeswr/suite-ui";
import { FolderInput, Images, LockKeyhole } from "lucide-react";
import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import { AppHeading } from "@/shell/app-frame";
import { planTakeout, type TakeoutPlan } from "../lib/data/takeout";
import type { TakeoutImportResult } from "../lib/data/takeout-import";
import { REMOVE_LOCATION_HELP } from "../lib/model/location-copy";
import { usePhotos } from "../state/photos-context";

const count = (value: number, noun: string, plural = `${noun}s`) =>
  `${value.toLocaleString("en")} ${value === 1 ? noun : plural}`;

type Phase =
  | { name: "idle" }
  | { name: "reading" }
  | { name: "preview"; plan: TakeoutPlan }
  | { name: "saving"; plan: TakeoutPlan; done: number; total: number; albums?: boolean }
  | ({ name: "done"; strip: boolean } & TakeoutImportResult);

export function TakeoutImport() {
  const photos = usePhotos();
  const inputId = useId();
  const errorId = useId();
  const stripId = useId();
  const [phase, setPhase] = useState<Phase>({ name: "idle" });
  const [error, setError] = useState<{ text: string; attempt: number }>();
  const [strip, setStrip] = useState(true);
  useEffect(() => {
    try {
      setStrip(localStorage.getItem("photos-remove-location") !== "false");
    } catch {
      /* Storage may be disabled. */
    }
  }, []);
  const changeStrip = (value: boolean) => {
    setStrip(value);
    try {
      localStorage.setItem("photos-remove-location", String(value));
    } catch {
      /* Storage may be disabled; the choice still applies to this import. */
    }
  };
  // Each step's first element takes focus, so keyboard users keep their place.
  const focusTarget = useRef<HTMLElement | null>(null);
  const moved = useRef(false);
  useEffect(() => {
    if (!moved.current) return;
    moved.current = false;
    focusTarget.current?.focus();
  });
  const target = (element: HTMLElement | null) => {
    focusTarget.current = element;
  };
  const go = (next: Phase) => {
    moved.current = true;
    setPhase(next);
  };
  const fail = (text: string) =>
    setError((current) => ({ text, attempt: (current?.attempt ?? 0) + 1 }));

  async function choose(list: FileList | null) {
    const files = Array.from(list ?? []);
    if (!files.length) return;
    setError(undefined);
    go({ name: "reading" });
    try {
      const plan = await planTakeout(
        files.map((file) => ({ path: file.webkitRelativePath || file.name, file })),
        { timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone },
      );
      if (!plan.items.length) {
        go({ name: "idle" });
        fail(
          plan.trashed
            ? "That folder only has deleted items from Google Photos' bin, which aren't imported."
            : "No photos or videos were found in that folder. Choose the Google Photos folder from your Takeout download.",
        );
        return;
      }
      go({ name: "preview", plan });
    } catch {
      go({ name: "idle" });
      fail("Couldn't read that folder. Try choosing it again.");
    }
  }

  // Frees the copies kept for a retry the user moves on from, or leaves behind.
  const pendingRetry = useRef<TakeoutPlan | undefined>(undefined);
  const { discardTakeout } = photos;
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      discardTakeout(pendingRetry.current?.items ?? []);
    };
  }, [discardTakeout]);
  const startOver = () => {
    discardTakeout(pendingRetry.current?.items ?? []);
    pendingRetry.current = undefined;
    go({ name: "idle" });
  };

  /** A retry keeps the location choice its photos were first prepared with. */
  async function save(plan: TakeoutPlan, removeLocation = strip) {
    setError(undefined);
    pendingRetry.current = undefined;
    go({ name: "saving", plan, done: 0, total: plan.items.length });
    const result = await photos.importTakeout(plan, removeLocation, {
      onProgress: (done, total) => setPhase({ name: "saving", plan, done, total }),
      onAlbums: () =>
        setPhase({
          name: "saving",
          plan,
          done: plan.items.length,
          total: plan.items.length,
          albums: true,
        }),
    });
    // Nobody can retry once the page is gone, so free what a retry would need.
    if (!mounted.current) {
      discardTakeout(result.retry?.items ?? []);
      return;
    }
    pendingRetry.current = result.retry;
    go({ name: "done", strip: removeLocation, ...result });
  }

  return (
    <div className="pho-page pho-takeout">
      <header className="pho-page-header">
        <div className="pho-header-text">
          <AppHeading>Import from Google Takeout</AppHeading>
          <p>Bring your Google Photos library into your pod, with dates, places and albums.</p>
        </div>
      </header>
      <section className="pho-takeout-card" aria-labelledby="pho-takeout-title">
        <span className="pho-takeout-icon">
          <FolderInput size={24} aria-hidden="true" />
        </span>
        <h2 id="pho-takeout-title">Google Photos folder</h2>
        <ol className="pho-takeout-steps">
          <li>
            Download Google Photos from{" "}
            <a href="https://takeout.google.com/" target="_blank" rel="noreferrer">
              Google Takeout
            </a>{" "}
            and unzip it.
          </li>
          <li>
            Choose the <strong>Google Photos</strong> folder inside it. Dates, places and captions
            come from the files next to each photo or video, and album folders become albums.
          </li>
        </ol>
        <div className="pho-takeout-option">
          <input
            id={stripId}
            type="checkbox"
            checked={strip}
            disabled={phase.name === "saving" || (phase.name === "done" && !!phase.retry)}
            aria-describedby={`${stripId}-help`}
            onChange={(event) => changeStrip(event.target.checked)}
          />
          <label htmlFor={stripId}>Remove location from imported photos and videos</label>
          <p id={`${stripId}-help`}>{REMOVE_LOCATION_HELP}</p>
        </div>
        {phase.name === "idle" && (
          <div className="pho-takeout-pick">
            <label htmlFor={inputId}>Choose folder</label>
            <input
              ref={target}
              id={inputId}
              type="file"
              multiple
              {...{ webkitdirectory: "" }}
              aria-describedby={error ? errorId : undefined}
              onChange={(event) => {
                const files = event.target.files;
                void choose(files).finally(() => {
                  event.target.value = "";
                });
              }}
            />
          </div>
        )}
        {phase.name === "reading" && (
          <p ref={target} tabIndex={-1} className="pho-takeout-panel">
            Reading your Takeout folder…
          </p>
        )}
        {phase.name === "preview" && (
          <div className="pho-takeout-panel">
            <h3 ref={target} tabIndex={-1}>
              Ready to import
            </h3>
            <dl>
              <div>
                <dt>Photos and videos</dt>
                <dd>{phase.plan.items.length.toLocaleString("en")}</dd>
              </div>
              <div>
                <dt>With dates, places or captions from Takeout</dt>
                <dd>{phase.plan.withDetails.toLocaleString("en")}</dd>
              </div>
              <div>
                <dt>Albums</dt>
                <dd>{phase.plan.albums.length.toLocaleString("en")}</dd>
              </div>
            </dl>
            {phase.plan.albums.length > 0 && (
              <p>
                Photos adds to private albums with the same name. If an album is shared or its
                access can't be checked, Photos makes a separate album.
              </p>
            )}
            {(phase.plan.videos > 0 ||
              phase.plan.duplicates > 0 ||
              phase.plan.unsupported > 0 ||
              phase.plan.trashed > 0) && (
              <ul className="pho-takeout-notes">
                {phase.plan.duplicates > 0 && (
                  <li>
                    {count(phase.plan.duplicates, "copy", "copies")} of items that are also in an
                    album will be imported once.
                  </li>
                )}
                {phase.plan.videos > 0 && (
                  <li>{count(phase.plan.videos, "video")} included in this import.</li>
                )}
                {phase.plan.trashed > 0 && (
                  <li>
                    {count(phase.plan.trashed, "deleted item")} from the Google Photos bin will be
                    left out.
                  </li>
                )}
                {phase.plan.unsupported > 0 && (
                  <li>{count(phase.plan.unsupported, "other file")} will be left out.</li>
                )}
              </ul>
            )}
          </div>
        )}
        {phase.name === "saving" && (
          <div className="pho-takeout-panel">
            <p ref={target} tabIndex={-1}>
              Importing {count(phase.plan.items.length, "item")}. Keep this page open until it
              finishes.
            </p>
            {phase.albums && <p>Adding items to albums…</p>}
            <progress aria-label="Import progress" max={phase.total || 1} value={phase.done} />
            <p className="pho-takeout-count">
              {phase.done.toLocaleString("en")} of {phase.total.toLocaleString("en")}
            </p>
          </div>
        )}
        {phase.name === "done" && (
          <div className="pho-takeout-panel">
            <h3 ref={target} tabIndex={-1}>
              Import finished
            </h3>
            <p>
              Imported {count(phase.saved, "item")}
              {phase.albums ? ` into ${count(phase.albums, "album")}` : ""}.
              {phase.stopped ? " The import stopped because your pod isn't saving items." : ""}
              {phase.retry
                ? ` ${count(phase.retry.items.length, "item")} didn't import. Retrying adds them to their albums too.`
                : ""}
              {phase.failedAlbums
                ? ` ${count(phase.failedAlbums, "album")} couldn't be saved; the items are in your library.`
                : ""}
            </p>
            {phase.unreadable.length > 0 && (
              <details className="pho-takeout-unreadable">
                <summary>
                  {`${count(phase.unreadable.length, "item")} couldn't be imported`}
                </summary>
                <ul>
                  {phase.unreadable.slice(0, 50).map((photo) => (
                    <li key={photo.key}>
                      {photo.name}: {photo.reason}
                    </li>
                  ))}
                </ul>
                {phase.unreadable.length > 50 && (
                  <p>And {count(phase.unreadable.length - 50, "more item")}.</p>
                )}
              </details>
            )}
          </div>
        )}
        {error && (
          <p key={error.attempt} id={errorId} role="alert" className="pho-takeout-error">
            {error.text}
          </p>
        )}
        {(phase.name === "preview" || phase.name === "done") && (
          <div className="pho-takeout-actions">
            {phase.name === "preview" ? (
              <>
                <Button onClick={() => void save(phase.plan)}>
                  Import {count(phase.plan.items.length, "item")}
                </Button>
                <Button variant="outline" onClick={() => go({ name: "idle" })}>
                  Choose a different folder
                </Button>
              </>
            ) : (
              <>
                {phase.retry && (
                  <Button onClick={() => phase.retry && void save(phase.retry, phase.strip)}>
                    Retry {count(phase.retry.items.length, "item")}
                  </Button>
                )}
                <Button asChild variant={phase.retry ? "outline" : "default"}>
                  <Link href="/photos">
                    <Images size={16} aria-hidden="true" />
                    View photos and videos
                  </Link>
                </Button>
                <Button variant="outline" onClick={startOver}>
                  Import another folder
                </Button>
              </>
            )}
          </div>
        )}
        <p className="pho-takeout-note">
          <LockKeyhole size={16} aria-hidden="true" />
          Files are read on this device and saved only to your pod.
        </p>
      </section>
    </div>
  );
}
