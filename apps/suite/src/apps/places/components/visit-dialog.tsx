// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  localDay,
  type PlaceData,
  type PlacesSnapshot,
  placeVisitIndex,
  type RecordValue,
  type VisitData,
} from "@jeswr/solid-places";
import { isNativeApp } from "@jeswr/suite-native";
import {
  Button,
  Checkbox,
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  Textarea,
} from "@jeswr/suite-ui";
import { LocateFixed } from "lucide-react";
import { useEffect, useId, useMemo, useState } from "react";
import { useDiscardQuestion } from "@/components/discard-question";
import { warnBeforeLeaving } from "@/shell/lib/leave-warning";
import { addDays, clock, dayDate, distance, instantAt } from "../lib/format";
import { currentPosition } from "../lib/locate";
import type { Position } from "../lib/map";
import { type Nearby, nearestPlaces } from "../lib/position";
import type { PlacesController } from "../state/controller";
import { CategoryIcon, DayPicker, useSubjects } from "./common";
import { AddPlaceDialog, placeFrom } from "./place-form";

/** How far away "here" can be, when the device is sure of its own position. */
const NEAR = 250;
/** Match names and addresses, not the record addresses that identify the choices. */
const matches = (_url: string, search: string, words: string[] = []) =>
  words.join(" ").toLowerCase().includes(search.trim().toLowerCase()) ? 1 : 0;
interface Times {
  startDay: string;
  start: string;
  endDay: string;
  end: string;
  /** The person has arrived and not said when they left. */
  open: boolean;
}
function timesOf(visit: VisitData | undefined, now: Date): Times {
  const start = visit?.startTime ?? new Date(+now - 3_600_000);
  const end = visit?.endTime ?? now;
  return {
    startDay: localDay(start),
    start: clock(start),
    endDay: localDay(end),
    end: clock(end),
    open: !!visit && +visit.startTime === +visit.endTime,
  };
}
/** A first guess at the leaving time: now for a visit today, otherwise an hour after it began. */
function leaving({ startDay, start }: Times): Pick<Times, "endDay" | "end"> {
  const now = new Date();
  const from = instantAt(startDay, start);
  const end = from && localDay(now) !== startDay ? new Date(+from + 3_600_000) : now;
  return { endDay: localDay(end), end: clock(end) };
}

/** Add a visit, or correct one. */
export function VisitDialog({
  webId,
  snapshot,
  controller,
  visit,
  place: initial,
  offline,
  close,
  saved,
}: {
  webId: string;
  snapshot: PlacesSnapshot;
  controller: PlacesController;
  visit?: RecordValue<VisitData> | undefined;
  place?: RecordValue<PlaceData> | undefined;
  offline: boolean;
  close: () => void;
  saved: (visit: RecordValue<VisitData>) => void;
}) {
  const id = useId();
  const [now] = useState(() => new Date());
  const arriving: Times = {
    startDay: localDay(now),
    start: clock(now),
    endDay: localDay(now),
    end: clock(now),
    open: true,
  };
  const subjects = useSubjects(snapshot);
  const [place, setPlace] = useState(visit ? subjects.get(visit.data.place) : initial);
  const [times, setTimes] = useState<Times>(() => timesOf(visit?.data, now));
  /** What is typed to find a place, which names a new one when nothing has that name. */
  const [query, setQuery] = useState("");
  /** The new place form stands over this one, which keeps everything in it. */
  const [adding, setAdding] = useState<{ name?: string; position?: Position } | null>(null);
  const [notes, setNotes] = useState(visit?.data.notes ?? "");
  const [opened] = useState({ place, times, notes });
  const dirty = place !== opened.place || times !== opened.times || notes !== opened.notes;
  useEffect(() => {
    if (dirty) return warnBeforeLeaving();
  }, [dirty]);
  const discard = useDiscardQuestion(
    dirty,
    visit ? "Discard your changes?" : "Discard this visit?",
    close,
  );
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState<"locating" | "saving" | null>(null);
  const [nearby, setNearby] = useState<{ at: Position; places: Nearby[] } | null>(null);
  const change = (next: Partial<Times>) => setTimes((before) => ({ ...before, ...next }));
  // Most recently visited first: those are the likely ones.
  const choices = useMemo(() => {
    const visits = placeVisitIndex(snapshot);
    const last = new Map(
      [...subjects].map(([subject, item]) => [item.url, +(visits.get(subject)?.last ?? 0)]),
    );
    return [...snapshot.places].sort(
      (a, b) =>
        (last.get(b.url) as number) - (last.get(a.url) as number) ||
        a.data.name.localeCompare(b.data.name),
    );
  }, [snapshot, subjects]);
  const locate = async () => {
    setBusy("locating");
    setProblem("");
    try {
      const at = await currentPosition();
      const found = nearestPlaces(snapshot.places, at, Math.max(NEAR, at.accuracy)).slice(0, 4);
      setNearby({ at, places: found });
      if (found[0]) setPlace(found[0].place);
      setTimes(arriving);
    } catch (error) {
      setProblem((error as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const submit = async () => {
    const start = instantAt(times.startDay, times.start);
    const end = times.open ? start : instantAt(times.endDay, times.end);
    if (!place) return setProblem("Choose the place you visited.");
    if (!start || !end) return setProblem("Fill in both times.");
    if (end < start)
      return setProblem("The visit ends before it starts. Check the dates and times.");
    if (+start > Date.now()) return setProblem("The visit starts in the future.");
    setProblem("");
    setBusy("saving");
    const data = { startTime: start, endTime: end, notes: notes.trim() || undefined };
    const result = visit
      ? // The person has now said it themselves, so the export's guess no longer applies.
        await controller.saveVisit(visit, { ...data, confidence: undefined })
      : await controller.addVisit(place.url, {
          startTime: start,
          endTime: end,
          source: nearby ? "check-in" : "manual",
          ...(data.notes ? { notes: data.notes } : {}),
        });
    setBusy(null);
    if (result) saved(result);
  };
  return (
    <Dialog open onOpenChange={(open) => !open && discard.close()}>
      <DialogContent className="pl-dialog" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{visit ? "Edit visit" : "New visit"}</DialogTitle>
        </DialogHeader>
        <form
          className="pl-form"
          onSubmit={(event) => {
            event.preventDefault();
            event.stopPropagation();
            void submit();
          }}
        >
          {!visit && !isNativeApp() && (
            <div className="pl-actions">
              <Button
                type="button"
                variant="outline"
                disabled={!!busy}
                onClick={() => void locate()}
              >
                <LocateFixed size={16} aria-hidden="true" />
                {busy === "locating" ? "Finding you…" : "I’m here now"}
              </Button>
            </div>
          )}
          {nearby && (
            <div className="pl-field" role="status">
              {nearby.places.length ? (
                <>
                  <p className="pl-hint">Your places near here</p>
                  <ul className="pl-matches">
                    {nearby.places.map(({ place: item, metres }) => (
                      <li key={item.url}>
                        <Button
                          type="button"
                          variant={item.url === place?.url ? "secondary" : "ghost"}
                          aria-pressed={item.url === place?.url}
                          onClick={() => setPlace(item)}
                        >
                          <CategoryIcon category={item.data.category} />
                          {item.data.name}
                          <span className="pl-muted">{distance(metres)} away</span>
                        </Button>
                      </li>
                    ))}
                  </ul>
                </>
              ) : (
                <p className="pl-hint">None of your places is near here yet.</p>
              )}
              <div className="pl-actions">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setAdding({ position: nearby.at })}
                >
                  Add where I am as a new place
                </Button>
              </div>
            </div>
          )}
          <div className="pl-field">
            <span className="pl-label" id={`${id}-place`}>
              Place
            </span>
            {place ? (
              <div className="pl-chosen">
                <CategoryIcon category={place.data.category} />
                <strong>{place.data.name}</strong>
                {!visit && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    aria-label="Change place"
                    onClick={() => {
                      setPlace(undefined);
                      setNearby(null);
                    }}
                  >
                    Change
                  </Button>
                )}
              </div>
            ) : (
              <>
                {choices.length > 0 && (
                  <Command className="pl-choose" label="Choose a place" filter={matches}>
                    <CommandInput
                      placeholder="Search your places"
                      value={query}
                      onValueChange={setQuery}
                      maxLength={256}
                    />
                    <CommandList>
                      <CommandEmpty>No place with that name.</CommandEmpty>
                      {choices.map((item) => (
                        <CommandItem
                          key={item.url}
                          value={item.url}
                          keywords={[item.data.name, item.data.address ?? ""]}
                          onSelect={() => setPlace(item)}
                        >
                          <CategoryIcon category={item.data.category} />
                          {item.data.name}
                        </CommandItem>
                      ))}
                    </CommandList>
                  </Command>
                )}
                <div className="pl-actions">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setAdding({ name: query.trim() })}
                  >
                    {choices.length ? "It’s a new place" : "Add the place you visited"}
                  </Button>
                </div>
              </>
            )}
          </div>
          <fieldset className="pl-field">
            <legend>Arrived</legend>
            <div className="pl-when">
              <DayPicker
                label="Arrival day"
                day={times.startDay}
                change={(day) => {
                  // Keep the visit as long as it was.
                  const days = Math.round((+dayDate(day) - +dayDate(times.startDay)) / 86_400_000);
                  change({ startDay: day, endDay: addDays(times.endDay, days) });
                }}
              />
              <Input
                type="time"
                aria-label="Arrival time"
                required
                value={times.start}
                onChange={(event) => change({ start: event.target.value })}
              />
            </div>
          </fieldset>
          <fieldset className="pl-field">
            <legend>Left</legend>
            {!times.open && (
              <div className="pl-when">
                <DayPicker
                  label="Leaving day"
                  day={times.endDay}
                  change={(day) => change({ endDay: day })}
                />
                <Input
                  type="time"
                  aria-label="Leaving time"
                  required
                  value={times.end}
                  onChange={(event) => change({ end: event.target.value })}
                />
              </div>
            )}
            <div className="pl-check">
              <Checkbox
                id={`${id}-open`}
                checked={times.open}
                onCheckedChange={(checked) =>
                  change(checked === true ? { open: true } : { open: false, ...leaving(times) })
                }
              />
              <Label htmlFor={`${id}-open`}>Add the leaving time later</Label>
            </div>
          </fieldset>
          <div className="pl-field">
            <Label htmlFor={`${id}-notes`}>Notes</Label>
            <Textarea
              id={`${id}-notes`}
              value={notes}
              rows={2}
              maxLength={10000}
              onChange={(event) => setNotes(event.target.value)}
            />
          </div>
          {problem && (
            <p role="alert" className="pl-problem">
              {problem}
            </p>
          )}
          <div className="pl-form-end">
            <Button type="button" variant="outline" onClick={discard.close}>
              Cancel
            </Button>
            <Button type="submit" disabled={offline || !!busy}>
              {busy === "saving" ? "Saving…" : "Save visit"}
            </Button>
          </div>
        </form>
        {discard.question}
        {adding && (
          <AddPlaceDialog
            {...adding}
            webId={webId}
            snapshot={snapshot}
            offline={offline}
            close={() => setAdding(null)}
            submit={async (data) => {
              const added = await controller.addPlace(placeFrom(data, false));
              if (!added) return;
              setPlace(added);
              setProblem("");
              setAdding(null);
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
