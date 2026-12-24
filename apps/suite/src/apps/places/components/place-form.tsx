// AUTHORED-BY Claude Opus 5.6
"use client";
import type { PlaceData, PlacePatch, PlacesSnapshot } from "@jeswr/solid-places";
import { isNativeApp } from "@jeswr/suite-native";
import {
  Button,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  Textarea,
} from "@jeswr/suite-ui";
import { LocateFixed, MapPinned, Search } from "lucide-react";
import { useId, useLayoutEffect, useMemo, useState } from "react";
import { useDiscardQuestion } from "@/components/discard-question";
import { warnBeforeLeaving } from "@/shell/lib/leave-warning";
import { currentPosition } from "../lib/locate";
import { type AddressMatch, lookup } from "../lib/lookup";
import type { Position } from "../lib/map";
import { formatPosition, parsePosition } from "../lib/position";
import { CategoryIcon, CategorySelect, placeMarker } from "./common";
import { PlaceMap } from "./place-map";

type Fields = Pick<PlaceData, "name" | "category"> & {
  address: string;
  notes: string;
  position: Position | undefined;
};
const message = (error: unknown) =>
  error instanceof Error ? error.message : "Something went wrong. Try again.";

type NewPlace = PlacePatch & Pick<PlaceData, "name" | "category" | "latitude" | "longitude">;
/** What a new place's form held, as a record without empty fields. */
export const placeFrom = ({ address, notes, ...data }: NewPlace, saved: boolean): PlaceData => ({
  name: data.name,
  category: data.category,
  latitude: data.latitude,
  longitude: data.longitude,
  saved,
  ...(address ? { address } : {}),
  ...(notes ? { notes } : {}),
});

interface PlaceFormProps {
  webId: string;
  snapshot: PlacesSnapshot;
  /** The place being changed; absent for a new one. */
  place?: PlaceData | undefined;
  position?: Position | undefined;
  /** What is known of a new place already. */
  name?: string | undefined;
  notes?: string | undefined;
  offline: boolean;
  submitLabel: string;
  submit: (data: NewPlace) => Promise<void>;
  cancel: () => void;
  /** Told whether closing the form would lose something. Must not change between renders. */
  onUnsaved: (unsaved: boolean) => void;
}
/** The fields of a new or existing place. `submit` receives only what is filled in. */
export function PlaceForm({
  webId,
  snapshot,
  place,
  position: initial,
  name: initialName = "",
  notes: initialNotes = "",
  offline,
  submitLabel,
  submit,
  cancel,
  onUnsaved,
}: PlaceFormProps) {
  const id = useId();
  const [fields, setFields] = useState<Fields>({
    name: place?.name ?? initialName,
    category: place?.category ?? "other",
    address: place?.address ?? "",
    notes: place?.notes ?? initialNotes,
    position: place ? { latitude: place.latitude, longitude: place.longitude } : initial,
  });
  const [picking, setPicking] = useState(false);
  const [pasted, setPasted] = useState("");
  // Every change makes another object.
  const [opened] = useState(fields);
  const dirty = fields !== opened || !!pasted;
  // Before the next key press: an effect comes too late for a quick Escape, which loses the text.
  useLayoutEffect(() => {
    if (!dirty) return;
    onUnsaved(true);
    const release = warnBeforeLeaving();
    return () => {
      release();
      onUnsaved(false);
    };
  }, [dirty, onUnsaved]);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState<"locating" | "searching" | "saving" | null>(null);
  const [matches, setMatches] = useState<AddressMatch[] | null>(null);
  // A native shell can't identify the app to these services, or ask for the location, yet.
  const web = !isNativeApp();
  const change = (next: Partial<Fields>) => setFields((before) => ({ ...before, ...next }));
  const { name, category, address, notes, position } = fields;
  const setPosition = (next: Position) => {
    change({ position: next });
    setProblem("");
  };
  /** The link itself is never opened; only what it says is used. */
  const paste = (text: string) => {
    setPasted(text);
    const parsed = parsePosition(text);
    if (!("position" in parsed)) return;
    setPosition(parsed.position);
    const { name: called } = parsed;
    if (called) setFields((before) => (before.name.trim() ? before : { ...before, name: called }));
  };
  const markers = useMemo(() => {
    const others = place ? [] : snapshot.places.map(placeMarker);
    return position
      ? [
          ...others,
          {
            id: "new",
            name: name.trim() || "New place",
            ...position,
            icon: <CategoryIcon category={category} size={16} />,
          },
        ]
      : others;
  }, [snapshot.places, place, position, name, category]);
  const run = async (kind: "locating" | "searching", work: () => Promise<void>) => {
    setBusy(kind);
    setProblem("");
    setMatches(null);
    try {
      await work();
    } catch (error) {
      setProblem(message(error));
    } finally {
      setBusy(null);
    }
  };
  const use = (match: AddressMatch) => {
    setFields((before) => ({
      ...before,
      position: { latitude: match.latitude, longitude: match.longitude },
      address: match.address,
      name: before.name.trim() ? before.name : match.name,
      category: before.category === "other" ? match.category : before.category,
    }));
    setMatches(null);
  };
  const query = address.trim() || name.trim();
  return (
    <form
      className="pl-form"
      onSubmit={async (event) => {
        event.preventDefault();
        // A dialog's form is inside the page's tree; its submission is its own.
        event.stopPropagation();
        if (!position) {
          setProblem(
            "Choose where this place is: look up its address, or use one of the options below it.",
          );
          return;
        }
        setBusy("saving");
        await submit({
          name: name.trim(),
          category,
          address: address.trim() || undefined,
          notes: notes.trim() || undefined,
          latitude: position.latitude,
          longitude: position.longitude,
        });
        setBusy(null);
      }}
    >
      <div className="pl-field">
        <Label htmlFor={`${id}-name`}>Name</Label>
        <Input
          id={`${id}-name`}
          value={name}
          required
          maxLength={256}
          autoComplete="off"
          aria-describedby={place ? undefined : `${id}-quick`}
          onChange={(event) => change({ name: event.target.value })}
          // Anyone adding a place pastes its link in the first field they see.
          onPaste={(event) => {
            const text = event.clipboardData.getData("text");
            if (!/https?:\/\/|^\s*geo:/i.test(text)) return;
            event.preventDefault();
            paste(text);
            const parsed = parsePosition(text);
            if ("problem" in parsed) setProblem(parsed.problem);
          }}
        />
        {!place && (
          <p id={`${id}-quick`} className="pl-hint">
            Type a name, or paste a map link here.
          </p>
        )}
      </div>
      <div className="pl-field">
        <Label htmlFor={`${id}-category`}>Category</Label>
        <CategorySelect
          id={`${id}-category`}
          value={category}
          change={(next) => change({ category: next })}
        />
      </div>
      <div className="pl-field">
        <Label htmlFor={`${id}-address`}>Address</Label>
        <Textarea
          id={`${id}-address`}
          value={address}
          maxLength={1000}
          rows={2}
          onChange={(event) => change({ address: event.target.value })}
        />
        {web && (
          <>
            <div className="pl-actions">
              {(query || !position) && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={offline || !!busy || !query}
                  aria-describedby={`${id}-lookup`}
                  onClick={() =>
                    void run("searching", async () => {
                      const found = await lookup.search(query);
                      const [only, ...others] = found;
                      if (only && !others.length) use(only);
                      else setMatches(found);
                    })
                  }
                >
                  <Search size={16} aria-hidden="true" />
                  {busy === "searching" ? "Looking…" : "Look up address"}
                </Button>
              )}
              {position && !address.trim() && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={offline || !!busy}
                  aria-describedby={`${id}-lookup`}
                  onClick={() =>
                    void run("searching", async () => {
                      const found = await lookup.at(position);
                      if (!found)
                        throw new Error("OpenStreetMap has no address for this position.");
                      // The person chose the position, so only the words are taken.
                      change({ address: found.address });
                    })
                  }
                >
                  Find the address of this position
                </Button>
              )}
            </div>
            <p id={`${id}-lookup`} className="pl-hint">
              Sends{" "}
              {query && !(position && !address.trim())
                ? `“${query.length > 60 ? `${query.slice(0, 60)}…` : query}”`
                : "what you look up"}{" "}
              to OpenStreetMap’s search, and nothing else.
            </p>
          </>
        )}
        {matches && (
          <div role="status">
            {matches.length === 0 ? (
              <p className="pl-hint">
                Nothing found. Try a shorter address, such as the street and town.
              </p>
            ) : (
              <>
                <p className="pl-hint">
                  Choose the right one. Results © OpenStreetMap contributors.
                </p>
                <ul className="pl-matches">
                  {matches.map((match) => (
                    <li key={`${match.latitude},${match.longitude},${match.address}`}>
                      <Button type="button" variant="ghost" onClick={() => use(match)}>
                        {match.address}
                      </Button>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        )}
      </div>
      <fieldset className="pl-field">
        <legend>Position</legend>
        <p className={position ? undefined : "pl-hint"}>
          {position ? formatPosition(position) : "Not set yet"}
        </p>
        <div className="pl-actions">
          {web && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!!busy}
              onClick={() => void run("locating", async () => setPosition(await currentPosition()))}
            >
              <LocateFixed size={16} aria-hidden="true" />
              {busy === "locating" ? "Finding you…" : "Use my location"}
            </Button>
          )}
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-pressed={picking}
            onClick={() => setPicking((value) => !value)}
          >
            <MapPinned size={16} aria-hidden="true" />
            {picking ? "Done picking" : "Pick on the map"}
          </Button>
        </div>
        <Label htmlFor={`${id}-paste`}>Or paste coordinates or a map link</Label>
        <Input
          id={`${id}-paste`}
          value={pasted}
          placeholder="51.0543, 3.7205"
          autoComplete="off"
          onChange={(event) => paste(event.target.value)}
          onBlur={() => {
            const parsed = parsePosition(pasted);
            if (pasted.trim() && "problem" in parsed) setProblem(parsed.problem);
          }}
        />
        {problem && (
          <p role="alert" className="pl-problem">
            {problem}
          </p>
        )}
        {picking && (
          <p className="pl-hint">
            Click the map where the place is, or move the map and use its middle.
          </p>
        )}
        {(picking || position) && (
          <PlaceMap
            webId={webId}
            label={picking ? "Pick a position" : "Chosen position"}
            markers={picking ? markers : markers.filter(({ id: marker }) => marker === "new")}
            selected={position && "new"}
            onPick={picking ? setPosition : undefined}
            embedded
          />
        )}
      </fieldset>
      <div className="pl-field">
        <Label htmlFor={`${id}-notes`}>Notes</Label>
        <Textarea
          id={`${id}-notes`}
          value={notes}
          rows={2}
          maxLength={10000}
          aria-describedby={`${id}-tags`}
          onChange={(event) => change({ notes: event.target.value })}
        />
        <p id={`${id}-tags`} className="pl-hint">
          A word that starts with #, such as #holiday, is a tag you can filter by.
        </p>
      </div>
      <div className="pl-form-end">
        <Button type="button" variant="outline" onClick={cancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={offline || !!busy || !name.trim()}>
          {busy === "saving" ? "Saving…" : submitLabel}
        </Button>
      </div>
    </form>
  );
}
export function AddPlaceDialog({
  close,
  ...form
}: Omit<PlaceFormProps, "cancel" | "onUnsaved" | "place" | "submitLabel"> & { close: () => void }) {
  const [unsaved, setUnsaved] = useState(false);
  const discard = useDiscardQuestion(unsaved, "Discard this place?", close);
  return (
    <Dialog open onOpenChange={(open) => !open && discard.close()}>
      <DialogContent className="pl-dialog" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>New place</DialogTitle>
        </DialogHeader>
        <PlaceForm
          {...form}
          submitLabel="Save place"
          cancel={discard.close}
          onUnsaved={setUnsaved}
        />
        {discard.question}
      </DialogContent>
    </Dialog>
  );
}
