// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
"use client";
import { Button, EmptyState, LoadingSkeleton, toast } from "@jeswr/suite-ui";
import { FileCode2, Footprints, LockKeyhole } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { encodeRef } from "@/lib/refs";
import { type AppleExport, ExportFileError, openAppleExport } from "../lib/browser/apple-export";
import { fingerprint } from "../lib/browser/chunks";
import { type SavedWorkout, undoAppleWorkouts, type WorkoutFill } from "../lib/data/apple-workouts";
import {
  type ImportProgress,
  type ImportResult,
  importHealth,
  PartialImportError,
} from "../lib/data/import";
import { hasWorkout, importGpx, PartialGpxImportError, previewGpx } from "../lib/data/workouts";
import { diaryDay } from "../lib/diary-time";
import { climbText, dateText, distanceText } from "../lib/format";
import { useHealth } from "../state/health-context";
import { CsvImport } from "./csv-import";
import { FhirImport } from "./fhir-import";
import { ImportOutcome, WorkoutOutcome } from "./import-outcome";
import { ImportProgressBar, Outcome, useFileProgress } from "./import-progress";

const LABELS: Record<string, string> = {
  steps: "Steps",
  heartRate: "Heart rate",
  weight: "Weight",
  sleep: "Sleep",
  systolic: "Systolic blood pressure",
  diastolic: "Diastolic blood pressure",
  glucose: "Blood glucose",
  temperature: "Body temperature",
  oxygen: "Blood oxygen",
  height: "Height",
};
export function ImportView() {
  return (
    <div className="hlt-page">
      <header className="hlt-page-header">
        <div>
          <h1>Import</h1>
          <p className="hlt-muted">Add readings, records and workouts from files on your device.</p>
        </div>
      </header>
      <div className="hlt-import-grid">
        <AppleImport />
        <GpxImport />
        <CsvImport />
        <FhirImport />
      </div>
      <p className="hlt-bottom-note">
        <LockKeyhole size={16} aria-hidden="true" />
        Files are read on this device. Only the items you import go to your private Health folder.
        GPX route files are saved with your workouts.
      </p>
    </div>
  );
}
const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? "" : "s"}`;
const datesText = ({ start, end }: { start: string; end: string | null }) =>
  `${dateText(diaryDay(new Date(start)))} to ${dateText(diaryDay(new Date(end ?? start)))}`;
/** The page can't say more about a failure than what the file itself is to blame for. */
const previewError = (cause: unknown) => {
  const reason = cause instanceof PartialImportError ? cause.cause : cause;
  return reason instanceof ExportFileError
    ? reason.message
    : "Couldn't preview this file. No data was saved. Check that it is a complete Apple Health export.";
};
/** Each pick makes a new File, also of the same one. */
const sameFile = (a: File, b: File) =>
  a.name === b.name && a.size === b.size && a.lastModified === b.lastModified;
/** Both lists by address: a second try can save what the answer to the first was lost for. */
const together = <T extends { iri: string }>(before: readonly T[], more: readonly T[]) => {
  const byIri = new Map(before.map((item) => [item.iri, item]));
  for (const item of more) byIri.set(item.iri, { ...byIri.get(item.iri), ...item });
  return [...byIri.values()];
};
/** Count just the first file of each workout. No route needs opening for this preview. */
function routePlan(preview: ImportResult | null, archive: AppleExport | null) {
  let count = 0,
    size = 0,
    missing = 0,
    extra = 0;
  for (const { routes } of preview?.found ?? []) {
    if (!routes.length) continue;
    extra += routes.length - 1;
    const entry = archive?.routes?.get(routes[0] as string);
    if (entry) {
      count++;
      size += entry.size;
    } else missing++;
  }
  const amount =
    size < 1000
      ? plural(size, "byte")
      : size < 1_000_000
        ? `${Math.ceil(size / 1000).toLocaleString()} KB`
        : `${(size / 1_000_000).toLocaleString(undefined, { maximumFractionDigits: 1 })} MB`;
  return { count, amount, missing, extra };
}
const cancelledText = ({ samplesWritten, workouts: { written, updated } }: ImportProgress) => {
  const saved = [
    ...(samplesWritten ? [plural(samplesWritten, "measurement")] : []),
    ...(written ? [plural(written, "workout")] : []),
    ...(updated ? [plural(updated, "workout update")] : []),
  ].join(" and ");
  if (!saved) return "Import cancelled. Nothing was saved.";
  const one = samplesWritten + written + updated === 1;
  return `Import cancelled. ${saved} ${one ? "was" : "were"} saved and ${one ? "is" : "are"} kept. You can import the file again to add the rest: nothing is saved twice.`;
};
const removedText = (removed: number | undefined) => {
  if (removed === undefined) return "Removed the workouts from this import.";
  return removed ? `Removed ${plural(removed, "workout")}.` : "No workouts removed.";
};
const undoneText = ({ removed, kept, updates }: Undone) =>
  `${updates ? "Undid the workout changes from this import." : removedText(removed)}${
    kept
      ? ` ${kept} that you changed or deleted since ${kept === 1 ? "was left as it is" : "were left as they are"}.`
      : ""
  }`;
interface Undone {
  /** Undefined when an answer was lost, so that nobody knows how many had been saved. */
  removed: number | undefined;
  kept: number;
  updates: boolean;
}
function AppleImport() {
  const { store, session, mutate } = useHealth();
  const [file, setFile] = useState<File | null>(null);
  const [archive, setArchive] = useState<AppleExport | null>(null);
  const [preview, setPreview] = useState<ImportResult | null>(null);
  const [progress, setProgress] = useState<ImportProgress | null>(null);
  const [phase, setPhase] = useState<
    "idle" | "previewing" | "preview" | "importing" | "cancelled" | "done" | "error"
  >("idle");
  const [error, setError] = useState("");
  const [cancelled, setCancelled] = useState("");
  const [cancelling, setCancelling] = useState(false);
  const stop = useRef<AbortController>(null);
  const reading = useFileProgress();
  const [withReadings, setWithReadings] = useState(true);
  const [withWorkouts, setWithWorkouts] = useState(true);
  const [withRoutes, setWithRoutes] = useState(false);
  const tracks = useMemo(() => routePlan(preview, archive), [preview, archive]);
  // From every try with this file: one that finishes an import that stopped is undone with it.
  const [saved, setSaved] = useState<readonly SavedWorkout[]>([]);
  const [filled, setFilled] = useState<readonly WorkoutFill[]>([]);
  // Whether some of them may never have been saved.
  const [unsure, setUnsure] = useState(false);
  const [undo, setUndo] = useState<"no" | "undoing" | "failed" | Undone>("no");
  const generation = useRef(0);
  useEffect(
    () => () => {
      // Let a route already sent finish linking, but don't start another batch
      // after the person has left Import or changed accounts.
      generation.current++;
      stop.current?.abort();
    },
    [],
  );
  const busy = phase === "previewing" || phase === "importing" || undo === "undoing";
  /** The file's text, and what cancels reading it. */
  const open = (total?: number, routeCount?: number) => {
    const controller = new AbortController();
    stop.current = controller;
    setCancelling(false);
    setCancelled("");
    setError("");
    reading.start({
      bytes: 0,
      size: 0,
      ...(total ? { total } : {}),
      ...(routeCount ? { routeCount } : {}),
    });
    return {
      onRead: (bytes: number, size: number) => reading.update({ bytes, size }),
      signal: controller.signal,
    };
  };
  const choose = async (next: File | undefined) => {
    if (!next) return;
    const request = ++generation.current;
    setFile(next);
    setArchive(null);
    setWithRoutes(false);
    setPreview(null);
    setProgress(null);
    setError("");
    setCancelled("");
    setWithReadings(true);
    setWithWorkouts(true);
    if (phase === "done" || !file || !sameFile(next, file)) {
      setSaved([]);
      setFilled([]);
      setUnsure(false);
    }
    setUndo("no");
    if (!/\.(?:xml|zip)$/i.test(next.name)) {
      setError("Choose your Apple Health export, usually named export.zip or export.xml.");
      setPhase("error");
      return;
    }
    setPhase("previewing");
    try {
      const { onRead, signal } = open();
      const picked = await openAppleExport(next);
      const result = await importHealth(store, session.webId, picked.chunks(onRead), {
        preview: true,
        fingerprint,
        signal,
      });
      if (generation.current !== request) return;
      if (result.cancelled) {
        setCancelled("Preview cancelled. Nothing was saved.");
        setPhase("cancelled");
      } else {
        setArchive(picked);
        setPreview(result);
        setPhase("preview");
      }
    } catch (cause) {
      if (generation.current === request) {
        setError(previewError(cause));
        setPhase("error");
      }
    }
  };
  const workouts = preview?.workouts;
  const both = !!preview?.samplesRead && !!workouts?.read;
  const routes = withRoutes && withWorkouts ? archive?.routes : undefined;
  const selected = new Intl.ListFormat("en-GB").format([
    ...(preview?.samplesRead && withReadings ? [plural(preview.samplesRead, "measurement")] : []),
    ...(workouts?.read && withWorkouts ? [plural(workouts.read, "workout")] : []),
    ...(routes ? [plural(tracks.count, "route")] : []),
  ]);
  const save = async () => {
    if (!file || !preview || !archive) return;
    const request = generation.current;
    setPhase("importing");
    setProgress(null);
    setUndo("no");
    const { onRead, signal } = open(
      withReadings ? preview.samplesRead : 0,
      routes ? tracks.count + tracks.missing : 0,
    );
    try {
      const result = await mutate(
        () =>
          importHealth(store, session.webId, archive.chunks(onRead), {
            preview: false,
            measurements: withReadings && preview.samplesRead > 0,
            workouts: withWorkouts,
            ...(routes
              ? { routes, onRoutes: (routesDone: number) => reading.update({ routesDone }) }
              : {}),
            found: preview.found,
            fingerprint,
            signal,
            onProgress: ({ samplesWritten, samplesKnown, samplesLeftOut, samplesTooMany }) =>
              reading.update({
                done: samplesWritten + samplesKnown + samplesLeftOut + samplesTooMany,
              }),
          }),
        undefined,
        true,
      );
      if (request !== generation.current) return;
      setProgress(result);
      setSaved((before) => together(before, result.workouts.saved));
      setFilled((before) => together(before, result.workouts.filled));
      if (result.cancelled) {
        setCancelled(cancelledText(result));
        setPhase("cancelled");
      } else {
        toast.success("Health import complete");
        setPhase("done");
      }
    } catch (cause) {
      if (request !== generation.current) return;
      if (cause instanceof PartialImportError) {
        const stopped = cause.progress;
        setProgress(stopped);
        setSaved((before) => together(before, stopped.workouts.saved));
        setFilled((before) => together(before, stopped.workouts.filled));
        if (stopped.workouts.saved.length > stopped.workouts.written) setUnsure(true);
        const unfinished =
          routes &&
          [...stopped.workouts.saved, ...stopped.workouts.filled].some((item) => item.routeDigest);
        setError(
          cause.message +
            (unfinished
              ? " Route files may already be in your pod. Retry with routes selected or undo the workouts to remove them."
              : ""),
        );
      } else
        setError(
          "Couldn't import this file. Check your storage connection and private access, then try again.",
        );
      setPhase("error");
    }
  };
  const undoWorkouts = async () => {
    setUndo("undoing");
    try {
      const kept = await mutate(() => undoAppleWorkouts(store, saved, filled));
      setUndo({
        removed: unsure ? undefined : saved.length - kept,
        kept,
        updates: filled.length > 0,
      });
      setSaved([]);
      setFilled([]);
      setUnsure(false);
      // They say how many workouts were saved, which is no longer so.
      setError("");
      setCancelled("");
    } catch {
      setUndo("failed");
    }
  };
  const cancel = () => {
    setCancelling(true);
    stop.current?.abort();
  };
  const undone = typeof undo === "object" ? undo : null;
  // Once it is done, what was left unticked is no part of it.
  const shown = (chosen: boolean) => chosen || phase !== "done";
  const ready = !!preview && (phase === "preview" || phase === "cancelled");
  const sentRoutes =
    saved.some((item) => item.routeDigest) || filled.some((item) => item.routeDigest);
  return (
    <section className="hlt-panel hlt-import-card">
      <div className="hlt-import-icon">
        <FileCode2 size={24} aria-hidden="true" />
      </div>
      <h2>Apple Health</h2>
      <p className="hlt-muted">
        Import your workouts, steps, heart rate, sleep, weight, height, blood pressure, blood
        glucose, blood oxygen and body temperature from export.zip, or from the export.xml in it.
      </p>
      <label htmlFor="hlt-apple-file" className="hlt-file-label">
        Choose or drop your Apple Health export
      </label>
      <input
        id="hlt-apple-file"
        type="file"
        accept=".xml,.zip,text/xml,application/xml,application/zip"
        disabled={busy}
        // Chosen again, the same file is a new import: a browser reports only a different one.
        onClick={(event) => {
          event.currentTarget.value = "";
        }}
        onChange={(event) => void choose(event.target.files?.[0])}
      />
      <p role="status" aria-label="Apple Health preview status" aria-atomic="true">
        {phase === "preview" && preview
          ? both && !selected
            ? "Choose measurements, workouts or both to import."
            : `Apple Health preview complete. ${selected || "0 measurements"} ready to import.`
          : ""}
      </p>
      {phase === "idle" && (
        <EmptyState
          title="Preview before saving"
          body="Choose your export to review the measurements, workouts and dates."
        />
      )}
      {phase === "previewing" && (
        <>
          <LoadingSkeleton label="Reading Apple Health export for preview" count={2} />
          <ImportProgressBar
            label="Reading your Apple Health export"
            progress={reading.shown}
            cancelling={cancelling}
            onCancel={cancel}
          />
        </>
      )}
      {preview && (
        <div className="hlt-import-preview">
          <h3>{phase === "done" ? "Import complete" : "Preview"}</h3>
          {shown(withReadings) && (
            <>
              <p className="hlt-import-total">{plural(preview.samplesRead, "measurement")}</p>
              <p className="hlt-muted hlt-small">
                {preview.start
                  ? datesText({ start: preview.start, end: preview.end })
                  : "No supported measurements found"}
              </p>
              <dl>
                {Object.entries(preview.counts).map(([kind, count]) => (
                  <div key={kind}>
                    <dt>{LABELS[kind] ?? kind}</dt>
                    <dd>{count}</dd>
                  </div>
                ))}
              </dl>
            </>
          )}
          {shown(withWorkouts) && workouts && workouts.start !== null && (
            <>
              <p className="hlt-import-total">{plural(workouts.read, "workout")}</p>
              <p className="hlt-muted hlt-small">
                {datesText({ start: workouts.start, end: workouts.end })}
              </p>
              <p className="hlt-muted hlt-small">
                Health saves what each workout was, when it started, how long it took, how far you
                went and the calories you burned.
              </p>
            </>
          )}
          {shown(withWorkouts) && !!workouts?.unreadable && (
            <p className="hlt-muted hlt-small">
              {plural(workouts.unreadable, "workout")} left out because{" "}
              {workouts.unreadable === 1 ? "its" : "their"} time can't be read.
            </p>
          )}
          {both && ready && (
            <>
              <label className="hlt-check">
                <input
                  type="checkbox"
                  checked={withReadings}
                  onChange={(event) => setWithReadings(event.target.checked)}
                />
                Import the measurements
              </label>
              <label className="hlt-check">
                <input
                  type="checkbox"
                  checked={withWorkouts}
                  onChange={(event) => {
                    setWithWorkouts(event.target.checked);
                    setWithRoutes(false);
                  }}
                />
                Import the workouts
              </label>
            </>
          )}
          {ready &&
            withWorkouts &&
            tracks.count + tracks.missing > 0 &&
            (!archive?.routes ? (
              <p>
                <span>Routes aren't imported.</span> Choose export.zip to include the route files.
              </p>
            ) : (
              <>
                {tracks.count > 0 && (
                  <>
                    <label className="hlt-check">
                      <input
                        type="checkbox"
                        checked={withRoutes}
                        aria-describedby="hlt-apple-route-warning"
                        onChange={(event) => setWithRoutes(event.target.checked)}
                      />
                      Import the routes
                    </label>
                    <p id="hlt-apple-route-warning" className="hlt-small">
                      <strong>
                        {plural(tracks.count, "route")} · {tracks.amount}
                      </strong>
                      <br />A route can show where you live. The GPX files will be saved in your
                      private Health folder.
                    </p>
                  </>
                )}
                {tracks.missing > 0 && (
                  <p>{plural(tracks.missing, "route file")} missing from this ZIP.</p>
                )}
                {tracks.extra > 0 && (
                  <p>
                    Only the first route for each workout can be attached.{" "}
                    {plural(tracks.extra, "extra route")} left out.
                  </p>
                )}
              </>
            ))}
        </div>
      )}
      {error && <Outcome role="alert">{error}</Outcome>}
      {progress && phase !== "importing" && phase !== "cancelled" && (
        <Outcome>
          {(progress.samplesRead > 0 || !withWorkouts) && (
            <p>
              {progress.samplesRead} read · {progress.samplesWritten} saved
            </p>
          )}
          <ImportOutcome
            known={progress.samplesKnown}
            leftOut={progress.samplesLeftOut}
            tooMany={progress.tooManyOf}
          />
          {withWorkouts && !undone && <WorkoutOutcome workouts={progress.workouts} />}
        </Outcome>
      )}
      {phase === "importing" && (
        <>
          <p role="status">Importing {selected}. Keep this page open…</p>
          <ImportProgressBar
            label="Importing from Apple Health"
            progress={reading.shown}
            cancelling={cancelling}
            onCancel={cancel}
          />
        </>
      )}
      {cancelled && <Outcome>{cancelled}</Outcome>}
      {ready && (
        <Button disabled={!selected || undo === "undoing"} onClick={() => void save()}>
          {both && !selected ? "Import" : `Import ${selected || "0 measurements"}`}
        </Button>
      )}
      {(phase === "error" || (phase === "cancelled" && !preview)) &&
        file &&
        /\.(?:xml|zip)$/i.test(file.name) && (
          <Button
            size="sm"
            variant="outline"
            disabled={undo === "undoing"}
            onClick={() => void choose(file)}
          >
            Retry preview
          </Button>
        )}
      {sentRoutes && !withRoutes && (ready || phase === "done") && (
        <p>
          An earlier attempt may have saved route files. Choose “Undo the workouts” to remove its
          changes too.
        </p>
      )}
      {saved.length + filled.length > 0 &&
        (ready || phase === "done" || phase === "error" || phase === "cancelled") && (
          <Button
            variant="outline"
            disabled={undo === "undoing"}
            onClick={() => void undoWorkouts()}
          >
            {undo === "undoing" ? "Undoing…" : "Undo the workouts"}
          </Button>
        )}
      {undo === "failed" && (
        <p role="alert">
          Undo didn't finish. {sentRoutes && "Some route files or links may remain. "}Check your
          connection and try again.
        </p>
      )}
      {undone && <Outcome>{undoneText(undone)}</Outcome>}
      {phase === "done" && <Link href="/health">View your summary</Link>}
    </section>
  );
}
interface GpxPreview {
  file: File;
  xml: string;
  route: ReturnType<typeof previewGpx>;
  id: string;
}
/** The same file is the same workout each time, so importing it again adds nothing. */
async function workoutId({ id, xml }: GpxPreview, chosen: readonly GpxPreview[]) {
  const twins = chosen.slice(
    0,
    chosen.findIndex((item) => item.id === id),
  );
  const before = twins.filter((item) => item.xml === xml).length;
  return `gpx-${await fingerprint(xml)}${before ? `-${before + 1}` : ""}`;
}
function GpxImport() {
  const { store, mutate } = useHealth();
  const [previews, setPreviews] = useState<GpxPreview[]>([]);
  const [phase, setPhase] = useState<
    "idle" | "previewing" | "preview" | "importing" | "done" | "error"
  >("idle");
  const [error, setError] = useState("");
  const [done, setDone] = useState<{ id: string; iri: string; name: string; known: boolean }[]>([]);
  const [pendingRoute, setPendingRoute] = useState<string | null>(null);
  const busy = phase === "previewing" || phase === "importing";
  const retryable = phase === "error" && previews.length > 0;
  const known = done.filter((item) => item.known).length;
  return (
    <section className="hlt-panel hlt-import-card">
      <div className="hlt-import-icon">
        <Footprints size={24} aria-hidden="true" />
      </div>
      <h2>GPX workouts</h2>
      <p className="hlt-muted">
        Bring in recorded routes, distances and elevation. Choose one or more .gpx files.
      </p>
      <label htmlFor="hlt-gpx-files" className="hlt-file-label">
        Choose or drop GPX files
      </label>
      <input
        id="hlt-gpx-files"
        type="file"
        accept=".gpx,application/gpx+xml"
        multiple
        disabled={busy || retryable}
        onClick={(event) => {
          event.currentTarget.value = "";
        }}
        onChange={async (event) => {
          const files = Array.from(event.target.files ?? []);
          setError("");
          setDone([]);
          setPreviews([]);
          setPendingRoute(null);
          if (!files.length) {
            setPhase("idle");
            return;
          }
          setPhase("previewing");
          try {
            const result: GpxPreview[] = [];
            for (const file of files) {
              if (!/\.gpx$/i.test(file.name)) throw new Error("Choose files ending in .gpx.");
              const xml = await file.text();
              result.push({ file, xml, route: previewGpx(xml), id: crypto.randomUUID() });
            }
            setPreviews(result);
            setPhase("preview");
          } catch {
            setError(
              "Couldn't preview the route. Choose valid GPX files with recorded track points. No workouts were saved.",
            );
            setPhase("error");
          }
        }}
      />
      <p role="status" aria-label="GPX preview status" aria-atomic="true">
        {phase === "preview"
          ? `GPX preview complete. ${previews.length} ${previews.length === 1 ? "workout" : "workouts"} ready to import.`
          : ""}
      </p>
      {phase === "idle" && (
        <EmptyState
          title="Your routes, without map tracking"
          body="Preview the track before saving it to your pod."
        />
      )}
      {phase === "previewing" && <LoadingSkeleton count={2} label="Previewing GPX routes" />}
      {!!previews.length && (
        <div className="hlt-import-preview">
          <h3>{phase === "done" ? "Import complete" : "Preview"}</h3>
          <ul>
            {previews.map((item) => (
              <li key={item.id}>
                <strong>{item.file.name}</strong>
                <p className="hlt-muted">
                  {item.route.points.length} points · {distanceText(item.route.distance, 2)} ·{" "}
                  {climbText(item.route.elevationGain)} elevation gain
                </p>
              </li>
            ))}
          </ul>
        </div>
      )}
      {(phase === "preview" || retryable) && (
        <Button
          onClick={async () => {
            setPhase("importing");
            setError("");
            const completed = [...done];
            let current: GpxPreview | undefined;
            let route = pendingRoute;
            try {
              for (const item of previews) {
                if (completed.some((saved) => saved.id === item.id)) continue;
                current = item;
                const id = await workoutId(item, previews);
                // One left unfinished a moment ago is finished, not known from before.
                const known = pendingRoute !== item.id && (await hasWorkout(store, id));
                if (!known)
                  await mutate(() => importGpx(store, id, item.xml), `Imported ${item.file.name}`);
                completed.push({
                  id: item.id,
                  iri: `${store.base}workouts/${id}/index.ttl#it`,
                  name: item.file.name,
                  known,
                });
                route = null;
                setPendingRoute(null);
                setDone([...completed]);
              }
              setPhase("done");
            } catch (cause) {
              if (cause instanceof PartialGpxImportError) route = current?.id ?? null;
              setPendingRoute(route ?? null);
              setError(
                `Import stopped. ${completed.length} of ${previews.length} workouts complete. ${route ? "1 additional route is saved; its workout entry is pending. " : ""}Saved resources are kept. Check your storage connection and private access, then retry to finish the remaining workouts.`,
              );
              setPhase("error");
            }
          }}
        >
          {retryable
            ? "Retry remaining workouts"
            : `Import ${previews.length} ${previews.length === 1 ? "workout" : "workouts"}`}
        </Button>
      )}
      {phase === "importing" && (
        <p role="status">
          {done.length} of {previews.length} workouts saved. Keep this page open…
        </p>
      )}
      {error && (
        <div role="alert">
          <p>{error}</p>
          {!retryable && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setPhase("idle");
                setError("");
              }}
            >
              Choose another file
            </Button>
          )}
        </div>
      )}
      {!!done.length && (
        <ul aria-label="Imported workouts">
          {done.map((item) => (
            <li key={item.iri}>
              <Link href={`/health/w/${encodeRef(item.iri)}`}>Open {item.name}</Link>
            </li>
          ))}
        </ul>
      )}
      {phase === "done" && (
        <p role="status">
          {`${done.length - known} workouts imported.`}
          {known > 0 && ` ${known} ${known === 1 ? "was" : "were"} already in Health.`}
        </p>
      )}
    </section>
  );
}
