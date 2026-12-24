// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button, EmptyState, LoadingSkeleton } from "@jeswr/suite-ui";
import { FileCode2, Footprints, LockKeyhole } from "lucide-react";
import Link from "next/link";
import { useRef, useState } from "react";
import { encodeRef } from "@/lib/refs";
import { ExportFileError, exportChunks } from "../lib/browser/apple-export";
import { fingerprint } from "../lib/browser/chunks";
import { undoAppleWorkouts } from "../lib/data/apple-workouts";
import { type ImportProgress, importHealth, PartialImportError } from "../lib/data/import";
import { hasWorkout, importGpx, PartialGpxImportError, previewGpx } from "../lib/data/workouts";
import { diaryDay } from "../lib/diary-time";
import { climbText, dateText, distanceText } from "../lib/format";
import type { WorkoutSummary } from "../lib/model";
import { useHealth } from "../state/health-context";
import { CsvImport } from "./csv-import";
import { ImportOutcome, WorkoutOutcome } from "./import-outcome";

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
          <p className="hlt-muted">Add readings and routes from files on your device.</p>
        </div>
      </header>
      <div className="hlt-import-grid">
        <AppleImport />
        <GpxImport />
        <CsvImport />
      </div>
      <p className="hlt-bottom-note">
        <LockKeyhole size={16} aria-hidden="true" />
        Files are processed on this device. Only the readings and workouts are saved from Apple
        Health, and the readings from spreadsheets; the files themselves stay on your device. GPX
        route files are saved privately with your workouts.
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
function AppleImport() {
  const { store, session, mutate } = useHealth();
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<ImportProgress | null>(null);
  const [progress, setProgress] = useState<ImportProgress | null>(null);
  const [phase, setPhase] = useState<
    "idle" | "previewing" | "preview" | "importing" | "done" | "error"
  >("idle");
  const [error, setError] = useState("");
  const [withWorkouts, setWithWorkouts] = useState(true);
  // From every try with this file: one that finishes an import that stopped is undone with it.
  const [saved, setSaved] = useState<readonly WorkoutSummary[]>([]);
  const [undo, setUndo] = useState<"no" | "undoing" | "failed" | { kept: number }>("no");
  const generation = useRef(0);
  const busy = phase === "previewing" || phase === "importing" || undo === "undoing";
  const choose = async (next: File | undefined) => {
    if (!next) return;
    const request = ++generation.current;
    setFile(next);
    setPreview(null);
    setProgress(null);
    setError("");
    setWithWorkouts(true);
    if (next !== file) setSaved([]);
    setUndo("no");
    if (!/\.(?:xml|zip)$/i.test(next.name)) {
      setError("Choose your Apple Health export, usually named export.zip or export.xml.");
      setPhase("error");
      return;
    }
    setPhase("previewing");
    try {
      const result = await importHealth(store, session.webId, exportChunks(next), {
        preview: true,
        fingerprint,
      });
      if (generation.current === request) {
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
  const chosen = [
    ...(preview?.samplesRead || !(withWorkouts && workouts?.read)
      ? [plural(preview?.samplesRead ?? 0, "measurement")]
      : []),
    ...(withWorkouts && workouts?.read ? [plural(workouts.read, "workout")] : []),
  ].join(" and ");
  const undoWorkouts = async () => {
    setUndo("undoing");
    try {
      setUndo({ kept: await mutate(() => undoAppleWorkouts(store, saved)) });
      setSaved([]);
    } catch {
      setUndo("failed");
    }
  };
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
          ? `Apple Health preview complete. ${chosen} ready to import.`
          : ""}
      </p>
      {phase === "idle" && (
        <EmptyState
          title="Preview before saving"
          body="Choose your export to review the measurements, workouts and dates."
        />
      )}
      {phase === "previewing" && (
        <LoadingSkeleton label="Reading Apple Health export for preview" count={2} />
      )}
      {preview && (
        <div className="hlt-import-preview">
          <h3>{phase === "done" ? "Import complete" : "Preview"}</h3>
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
          {workouts && workouts.start !== null && (
            <>
              <p className="hlt-import-total">{plural(workouts.read, "workout")}</p>
              <p className="hlt-muted hlt-small">
                {datesText({ start: workouts.start, end: workouts.end })}
              </p>
              <p className="hlt-muted hlt-small">
                Health saves what each workout was, when it started, how long it took and how far
                you went. Routes aren't imported.
              </p>
              {phase === "preview" && (
                <label className="hlt-check">
                  <input
                    type="checkbox"
                    checked={withWorkouts}
                    onChange={(event) => setWithWorkouts(event.target.checked)}
                  />
                  Import the workouts too
                </label>
              )}
            </>
          )}
          {!!workouts?.unreadable && (
            <p className="hlt-muted hlt-small">
              {plural(workouts.unreadable, "workout")} left out because{" "}
              {workouts.unreadable === 1 ? "its" : "their"} time can't be read.
            </p>
          )}
        </div>
      )}
      {progress && (
        <div role="status">
          <p>
            {progress.samplesRead} read · {progress.samplesWritten} saved
          </p>
          {phase !== "importing" && (
            <>
              <ImportOutcome
                known={progress.samplesKnown}
                leftOut={progress.samplesLeftOut}
                tooMany={progress.samplesTooMany}
              />
              {withWorkouts && <WorkoutOutcome workouts={progress.workouts} />}
            </>
          )}
        </div>
      )}
      {phase === "importing" && <p role="status">Importing {chosen}. Keep this page open…</p>}
      {error && (
        <div role="alert">
          <p>{error}</p>
          {phase === "error" && file && /\.(?:xml|zip)$/i.test(file.name) && (
            <Button size="sm" variant="outline" onClick={() => void choose(file)}>
              Retry preview
            </Button>
          )}
        </div>
      )}
      {phase === "preview" && (
        <Button
          disabled={!preview?.samplesRead && !(withWorkouts && workouts?.read)}
          onClick={async () => {
            if (!file) return;
            setPhase("importing");
            setError("");
            try {
              const result = await mutate(
                () =>
                  importHealth(store, session.webId, exportChunks(file), {
                    preview: false,
                    workouts: withWorkouts,
                    fingerprint,
                    onProgress: setProgress,
                  }),
                "Health import complete",
              );
              setProgress(result);
              setSaved((before) => [...before, ...result.workouts.saved]);
              setPhase("done");
            } catch (cause) {
              if (cause instanceof PartialImportError) {
                const stopped = cause.progress;
                setProgress(stopped);
                setSaved((before) => [...before, ...stopped.workouts.saved]);
                setError(cause.message);
              } else
                setError(
                  "Couldn't import this file. Check your storage connection and private access, then try again.",
                );
              setPhase("error");
            }
          }}
        >
          Import {chosen}
        </Button>
      )}
      {saved.length > 0 && (phase === "done" || phase === "error") && (
        <Button variant="outline" disabled={undo === "undoing"} onClick={() => void undoWorkouts()}>
          {undo === "undoing" ? "Undoing…" : "Undo the workouts"}
        </Button>
      )}
      {undo === "failed" && (
        <p role="alert">Undo didn't finish. Check your connection and try again.</p>
      )}
      {typeof undo === "object" && (
        <p role="status">
          The workouts from this import are gone again.
          {undo.kept > 0 &&
            ` ${plural(undo.kept, "workout")} that you changed or deleted since stayed as ${undo.kept === 1 ? "it is" : "they are"}.`}
        </p>
      )}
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
