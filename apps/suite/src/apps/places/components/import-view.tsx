// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
"use client";
import { localDay, type PlacesSnapshot, type UnplacedPlace } from "@jeswr/solid-places";
import { Button, EmptyState, Input, Label, toast } from "@jeswr/suite-ui";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { plural } from "../lib/format";
import { inList, listNames, MAX_EACH } from "../lib/lists";
import type { PlacesController } from "../state/controller";

/** A list this long is found one by one, so more would only slow the page. */
const SHOWN = 200;
export function ImportView({
  controller,
  offline,
  showDay,
  showMap,
  places,
  find,
  addToLists,
}: {
  controller: PlacesController;
  offline: boolean;
  showDay: (day: string) => void;
  showMap: () => void;
  places: PlacesSnapshot["places"];
  /** Open the new place form for one that the file gives no position for. */
  find: (place: UnplacedPlace) => void;
  /** Put a place that is saved already in the lists the file has it in. */
  addToLists: (url: string, lists: readonly string[]) => void;
}) {
  const state = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot,
    controller.getSnapshot,
  );
  const { preview, stage, progress, error, filename } = state.import;
  const [joined, setJoined] = useState("");
  const left = useRef(false);
  useEffect(() => {
    left.current = false;
    return () => {
      left.current = true;
    };
  }, []);
  // A phone shows the instructions first, with what was found in the file below them.
  const [first] = useState(preview);
  const found = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (preview && preview !== first) found.current?.scrollIntoView({ block: "nearest" });
  }, [preview, first]);
  const importPreview = async () => {
    if (!preview || offline) return;
    try {
      await controller.importTimeline(preview);
      // This view says so itself.
      if (left.current) toast.success("Import complete.");
    } catch {
      /* The controller retains the resumable failure notice across views. */
    }
  };
  const busy = stage === "reading" || stage === "saving";
  const known = useMemo(() => Map.groupBy(places, ({ data }) => data.name.toLowerCase()), [places]);
  const unplaced = preview?.unplaced ?? [];
  const records = preview
    ? preview.places.length + preview.visits.length + preview.journeys.length
    : 0;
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
            accept=".json,.geojson,.gpx,.kml,.csv"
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
        <div ref={found} className="pl-preview">
          <h2>{filename}</h2>
          <p>
            {[
              plural(preview.places.length, "place"),
              ...(preview.visits.length ? [plural(preview.visits.length, "visit")] : []),
              ...(preview.journeys.length ? [plural(preview.journeys.length, "journey")] : []),
            ].join(", ")}
            {unplaced.length > 0 && " with a position"}
          </p>
          <p className="pl-muted">
            {preview.skipped > 0 && `${plural(preview.skipped, "record")} could not be used. `}
            {preview.traces > 0 && `${plural(preview.traces, "raw location trace")} left out. `}
            Anything you imported before keeps your names and notes
            {preview.places.some(({ data }) => data.lists?.length) &&
              ", and joins the lists in this file"}
            .
          </p>
          {records === 0 && unplaced.length ? null : records === 0 ? (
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
          {unplaced.length > 0 && (
            <>
              <h3>{plural(unplaced.length, "place")} without a position</h3>
              <p className="pl-muted">
                Google leaves most positions out of its lists. Find a place to look it up, or to
                paste its link, and save it with its notes.
              </p>
              <p role="status" className="sr-only">
                {joined && `${joined} is in the list now.`}
              </p>
              <ul className="pl-unplaced" aria-label="Places without a position">
                {unplaced.slice(0, SHOWN).map((place) => {
                  const same = known.get(place.name.toLowerCase()) ?? [];
                  const missing = same.map(({ data }) =>
                    (place.lists ?? []).filter((list) => !inList(data, list)),
                  );
                  // It may be another place with that name, so it can still be found.
                  const saved = missing.some((lists) => !lists.length);
                  // With several of one name, only the person knows which one is meant.
                  const only = same.length === 1 ? same[0] : undefined;
                  const full = !!only && listNames(only.data).length >= MAX_EACH;
                  return (
                    <li key={`${place.name}\n${place.url}`} tabIndex={-1}>
                      <span>{place.name}</span>
                      <span className="pl-actions">
                        {saved && <span className="pl-muted">Saved</span>}
                        {only && !full && !!missing[0]?.length && (
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={offline}
                            aria-label={`Add to list ${missing[0].join(" and ")}: ${place.name}`}
                            onClick={(event) => {
                              // The button goes once the place is in the list.
                              setJoined(place.name);
                              event.currentTarget.closest("li")?.focus();
                              addToLists(only.url, missing[0] as string[]);
                            }}
                          >
                            Add to list
                          </Button>
                        )}
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={offline}
                          aria-label={`Find ${place.name}`}
                          onClick={() => find(place)}
                        >
                          Find
                        </Button>
                      </span>
                    </li>
                  );
                })}
              </ul>
              {unplaced.length > SHOWN && (
                <p className="pl-muted">
                  The first {SHOWN} are shown. Choose the file again after saving these.
                </p>
              )}
            </>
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
          <li>Your own lists: the .csv files in Google Takeout’s Saved folder</li>
          <li>GPX waypoints and recorded tracks</li>
        </ul>
        <p className="pl-hint">
          Extract a zip file first. Up to 32 MB and 50,000 records in each file.
        </p>
      </div>
    </section>
  );
}
