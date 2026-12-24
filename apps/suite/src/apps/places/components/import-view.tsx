// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
"use client";
import { localDay } from "@jeswr/solid-places";
import { Button, EmptyState, Input, Label, toast } from "@jeswr/suite-ui";
import { useSyncExternalStore } from "react";
import { plural } from "../lib/format";
import type { PlacesController } from "../state/controller";
export function ImportView({
  controller,
  offline,
  showDay,
  showMap,
}: {
  controller: PlacesController;
  offline: boolean;
  showDay: (day: string) => void;
  showMap: () => void;
}) {
  const state = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot,
    controller.getSnapshot,
  );
  const { preview, stage, progress, error, filename } = state.import;
  const importPreview = async () => {
    if (!preview || offline) return;
    try {
      await controller.importTimeline(preview);
      toast.success("Import complete.");
    } catch {
      /* The controller retains the resumable failure notice across views. */
    }
  };
  const busy = stage === "reading" || stage === "saving";
  const lastDay = preview?.visits.reduce(
    (latest, { data }) => (localDay(data.startTime) > latest ? localDay(data.startTime) : latest),
    "",
  );
  return (
    <section aria-label="Import places and history">
      <div className="pl-import">
        <h2>From Google Maps</h2>
        <ol>
          <li>
            <strong>Android:</strong> open Settings, then Location, Location services, Timeline.{" "}
            <strong>iPhone:</strong> open Google Maps, tap your picture, then Your Timeline, the
            three dots, and Location and privacy settings.
          </li>
          <li>Choose “Export Timeline data” and save the file.</li>
          <li>Choose that file here.</li>
        </ol>
        <div className="pl-field">
          <Label htmlFor="pl-import-file">File to import</Label>
          <Input
            id="pl-import-file"
            type="file"
            accept=".json,.geojson,.gpx,.kml"
            disabled={busy}
            aria-describedby="pl-import-files"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void controller.readFile(file);
              event.target.value = "";
            }}
          />
          <p id="pl-import-files" className="pl-hint">
            You see what is in the file before anything is saved. It is read in your browser and
            sent nowhere else.
          </p>
        </div>
      </div>
      <div role="status" aria-live="polite" className="pl-import-status">
        {stage === "reading"
          ? `Reading ${filename}…`
          : stage === "saving"
            ? `Saving ${progress.done} of ${progress.total} records…`
            : stage === "done"
              ? "Import complete."
              : ""}
      </div>
      {stage === "done" && (
        <div className="pl-actions">
          {lastDay && (
            <Button variant="outline" onClick={() => showDay(lastDay)}>
              Open the timeline
            </Button>
          )}
          <Button variant="outline" onClick={showMap}>
            See them on the map
          </Button>
        </div>
      )}
      {busy && (
        <Button variant="outline" onClick={() => controller.cancelImport()}>
          Cancel {stage === "reading" ? "reading" : "import"}
        </Button>
      )}
      {stage === "saving" && (
        <progress
          aria-label="Import progress"
          max={Math.max(1, progress.total)}
          value={progress.done}
        />
      )}
      {error && (
        <p role="alert" className="pl-notice">
          {error}
        </p>
      )}
      {preview && (
        <div className="pl-preview">
          <h2>{filename}</h2>
          <p>
            {plural(preview.places.length, "place")}, {plural(preview.visits.length, "visit")} and{" "}
            {plural(preview.journeys.length, "journey")}.
          </p>
          <p className="pl-muted">
            {preview.skipped > 0 && `${plural(preview.skipped, "record")} could not be used. `}
            {preview.traces > 0 && `${plural(preview.traces, "raw location trace")} left out. `}
            Anything you imported before is kept as it is, with your names and notes.
          </p>
          {preview.places.length + preview.visits.length + preview.journeys.length === 0 ? (
            <EmptyState
              title="Nothing to import in this file"
              body="It has no places, visits or journeys that Places can read. Try another file."
            />
          ) : (
            <Button
              disabled={offline || busy || stage === "done"}
              onClick={() => void importPreview()}
            >
              {stage === "done" ? "Imported" : "Import"}
            </Button>
          )}
        </div>
      )}
      {offline && (
        <p className="pl-muted">You can look at a file offline. Reconnect to import it.</p>
      )}
      {/* Below what a chosen file holds, whose Import button is then in view on a phone. */}
      <div className="pl-import">
        <h2>Files that work</h2>
        <ul>
          <li>Google Timeline: Timeline.json, location-history.json, or a month from Takeout</li>
          <li>Saved places: Google Takeout’s Saved Places.json, or any GeoJSON or KML file</li>
          <li>GPX waypoints and recorded tracks</li>
        </ul>
        <p className="pl-hint">
          Extract a zip file first. Up to 32 MB and 50,000 records in each file.
        </p>
      </div>
    </section>
  );
}
