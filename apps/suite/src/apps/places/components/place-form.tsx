// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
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
import { useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useDiscardQuestion } from "@/components/discard-question";
import { warnBeforeLeaving } from "@/shell/lib/leave-warning";
import { currentPosition } from "../lib/locate";
import { type AddressMatch, lookup, matchTitle } from "../lib/lookup";
import type { Position } from "../lib/map";
import { formatPosition, isPositionText, nearestPlaces, parsePosition } from "../lib/position";
import { CategoryIcon, CategorySelect, placeMarker } from "./common";
import { PlaceMap } from "./place-map";

type Fields = Pick<PlaceData, "name" | "category"> & {
  address: string;
  notes: string;
  position: Position | undefined;
};
const message = (error: unknown) =>
  error instanceof Error ? error.message : "Something went wrong. Try again.";
const shortened = (text: string) => (text.length > 60 ? `${text.slice(0, 60)}…` : text);
/** How near, in metres, a place with the same name is taken to be the same place. */
const SAME_PLACE = 75;
const NO_LISTS: readonly string[] = [];
const known = (snapshot: PlacesSnapshot, name: string, position: Position) =>
  nearestPlaces(snapshot.places, position, SAME_PLACE).find(
    ({ place }) => place.data.name.toLowerCase() === name.trim().toLowerCase(),
  )?.place;

/** What OpenStreetMap found, one to choose. */
function Matches({
  matches,
  snapshot,
  use,
}: {
  matches: readonly AddressMatch[];
  snapshot: PlacesSnapshot;
  use: (match: AddressMatch) => void;
}) {
  return (
    <div>
      <p role="status" className="pl-hint">
        {matches.length === 0
          ? "Nothing found. Try fewer words, such as the street and town."
          : "Choose the right one. Results © OpenStreetMap contributors."}
      </p>
      {matches.length > 0 && (
        <ul className="pl-matches" aria-label="Results">
          {matches.map((match) => (
            <li key={`${match.latitude},${match.longitude},${match.address}`}>
              <Button type="button" variant="ghost" onClick={() => use(match)}>
                <CategoryIcon category={match.category} />
                <span className="pl-match">
                  <strong>{matchTitle(match)}</strong>
                  <span>{match.address}</span>
                </span>
                {known(snapshot, matchTitle(match), match) && (
                  <span className="pl-muted">In your places</span>
                )}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

type NewPlace = PlacePatch & Pick<PlaceData, "name" | "category" | "latitude" | "longitude">;
/** What a new place's form held, as a record without empty fields. */
export const placeFrom = (
  { address, notes, lists, ...data }: NewPlace,
  saved: boolean,
): PlaceData => ({
  name: data.name,
  category: data.category,
  latitude: data.latitude,
  longitude: data.longitude,
  saved,
  ...(address ? { address } : {}),
  ...(notes ? { notes } : {}),
  ...(lists?.length ? { lists } : {}),
});
/** What is known of a new place already. */
export interface PlaceStart {
  position?: Position | undefined;
  name?: string | undefined;
  /** Words to search for. They are sent only when the person presses Search. */
  query?: string | undefined;
  notes?: string | undefined;
  /** The lists it goes into. */
  lists?: readonly string[] | undefined;
}

interface PlaceFormProps extends PlaceStart {
  webId: string;
  snapshot: PlacesSnapshot;
  /** The place being changed; absent for a new one. */
  place?: PlaceData | undefined;
  /** Open a place that turns out to be there already. */
  openPlace?: ((url: string) => void) | undefined;
  offline: boolean;
  /** A standalone new place can wait on this device. A visit needs a saved address. */
  canWait?: boolean;
  submitLabel: string;
  submit: (data: NewPlace) => Promise<void>;
  cancel: () => void;
  /** Told whether closing the form would lose something. Must not change between renders. */
  onUnsaved: (unsaved: boolean) => void;
}
/**
 * The fields of a new or existing place. A new place starts with a search that fills them in; they
 * show once there is a position, or when the person sets one in another way. `submit` receives
 * only what is filled in.
 */
export function PlaceForm({
  webId,
  snapshot,
  place,
  position: initial,
  name: initialName = "",
  query: sought = "",
  notes: initialNotes = "",
  lists = NO_LISTS,
  openPlace,
  offline,
  canWait = false,
  submitLabel,
  submit,
  cancel,
  onUnsaved,
}: PlaceFormProps) {
  const id = useId();
  const save = useRef<HTMLButtonElement>(null);
  const ways = useRef<HTMLDivElement>(null);
  // A native shell can't identify the app to these services, or ask for the location, yet.
  const web = !isNativeApp();
  const [fields, setFields] = useState<Fields>({
    name: place?.name ?? (initialName || (web ? "" : sought)),
    category: place?.category ?? "other",
    address: place?.address ?? "",
    notes: place?.notes ?? initialNotes,
    position: place ? { latitude: place.latitude, longitude: place.longitude } : initial,
  });
  const adding = !place;
  const [words, setWords] = useState(sought);
  const [picking, setPicking] = useState(false);
  const [pasted, setPasted] = useState("");
  /** The other ways to set the position are in view. */
  const [others, setOthers] = useState(adding && !web);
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
  /** The last result or link used. What it filled in gives way to the next; typed words stay. */
  const filled = useRef<Partial<Fields>>({});
  const change = (next: Partial<Fields>) => setFields((before) => ({ ...before, ...next }));
  const { name, category, address, notes, position } = fields;
  const setPosition = (next: Position) => {
    change({ position: next });
    setProblem("");
  };
  const fill = (next: Partial<Fields>) => {
    const last = filled.current;
    filled.current = next;
    setFields((before) => ({
      ...before,
      ...next,
      name: !before.name.trim() || before.name === last.name ? (next.name ?? "") : before.name,
      category:
        next.category && (before.category === "other" || before.category === last.category)
          ? next.category
          : before.category,
      address: next.address ?? (before.address === (last.address ?? "") ? "" : before.address),
    }));
    setMatches(null);
    setProblem("");
  };
  const markers = useMemo(() => {
    const rest = place ? [] : snapshot.places.map(placeMarker);
    return position
      ? [
          ...rest,
          {
            id: "new",
            name: name.trim() || "New place",
            ...position,
            icon: <CategoryIcon category={category} size={16} />,
          },
        ]
      : rest;
  }, [snapshot.places, place, position, name, category]);
  const run = async (kind: "locating" | "searching", work: () => Promise<void>) => {
    setBusy(kind);
    setProblem("");
    setMatches(null);
    try {
      await work();
    } catch (error) {
      setProblem(message(error));
      // Whatever went wrong, the place can still be added by hand.
      if (adding) setOthers(true);
    } finally {
      setBusy(null);
    }
  };
  const use = (match: AddressMatch) =>
    fill({
      position: { latitude: match.latitude, longitude: match.longitude },
      name: matchTitle(match),
      address: match.address,
      category: match.category,
    });
  const find = (text: string) =>
    void run("searching", async () => {
      try {
        const found = await lookup.search(text);
        const [only, ...rest] = found;
        if (only && !rest.length) use(only);
        else setMatches(found);
      } catch (error) {
        // The words are most likely what the place is called.
        if (adding && !name.trim()) fill({ name: text });
        throw error;
      }
    });
  /** Links and coordinates are read here and never sent. Returns whether the text was one. */
  /** The position came from the words in the search field, so it goes when they are others. */
  const fromWords = useRef<Position>(undefined);
  const forget = () => {
    const read = fromWords.current;
    if (read) setFields((now) => (now.position === read ? { ...now, position: undefined } : now));
    fromWords.current = undefined;
  };
  const readPosition = (text: string, complain: boolean) => {
    // A space at the end changes nothing.
    if (!complain && fromWords.current && text.trim() === words.trim()) return true;
    // "24 7" may yet become the name of a gym, so two bare numbers wait for Enter or Search.
    if (!isPositionText(text) || (!complain && /^\s*[+-]?\d+\s+[+-]?\d+\s*$/.test(text))) {
      forget();
      return false;
    }
    const parsed = parsePosition(text);
    if ("position" in parsed) {
      fromWords.current = parsed.position;
      fill({ position: parsed.position, ...(parsed.name ? { name: parsed.name } : {}) });
    } else {
      forget();
      if (complain) setProblem(parsed.problem);
    }
    return true;
  };
  const search = () => {
    const text = words.trim();
    if (busy || readPosition(text, true)) return;
    if (!text) setProblem("Type the name of a place, or an address.");
    else if (!offline) find(text);
  };
  const query = address.trim() || name.trim();
  const ready = !adding || others || !!position;
  const twin = adding && position ? known(snapshot, name, position) : undefined;
  const findAddress = web && position && !address.trim() && (
    <>
      <div className="pl-actions">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={offline || !!busy}
          aria-describedby={`${id}-reverse`}
          onClick={() =>
            void run("searching", async () => {
              const found = await lookup.at(position);
              if (!found) throw new Error("OpenStreetMap has no address for this position.");
              // The person chose the position, so only the words are taken.
              change({ address: found.address });
            })
          }
        >
          Find the address of this position
        </Button>
      </div>
      <p id={`${id}-reverse`} className="pl-hint">
        Sends this position to OpenStreetMap’s search, and nothing else.
      </p>
    </>
  );
  const where = (
    <fieldset className="pl-field">
      <legend className={position || others ? undefined : "sr-only"}>Position</legend>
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
      {position ? (
        <p className="pl-hint">{formatPosition(position)}</p>
      ) : (
        others && <p className="pl-hint">Not set yet</p>
      )}
      {others ? (
        <>
          <div className="pl-actions" ref={ways}>
            {web && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={!!busy}
                onClick={() =>
                  void run("locating", async () => setPosition(await currentPosition()))
                }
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
            onChange={(event) => {
              setPasted(event.target.value);
              const parsed = parsePosition(event.target.value);
              if ("position" in parsed) setPosition(parsed.position);
            }}
            onBlur={() => {
              const parsed = parsePosition(pasted);
              if (pasted.trim() && "problem" in parsed) setProblem(parsed.problem);
            }}
          />
        </>
      ) : (
        <div>
          <Button
            type="button"
            variant="link"
            size="sm"
            className="pl-quiet"
            onClick={() => {
              setOthers(true);
              // What was typed to find it is most likely what it is called.
              const typed = words.trim();
              if (typed && !name.trim() && !isPositionText(typed)) change({ name: typed });
              // This button goes; the first of the other ways takes its place.
              setTimeout(() => ways.current?.querySelector("button")?.focus());
            }}
          >
            Set the position another way
          </Button>
        </div>
      )}
    </fieldset>
  );
  const alert = problem && (
    <p role="alert" className="pl-problem">
      {problem}
    </p>
  );
  return (
    <form
      className="pl-form"
      onSubmit={async (event) => {
        event.preventDefault();
        // A dialog's form is inside the page's tree; its submission is its own.
        event.stopPropagation();
        if (busy || (offline && !canWait)) return;
        if (!name.trim()) return setProblem("Give the place a name.");
        if (!position)
          return setProblem(
            web && adding
              ? "Choose where this place is: search for it, or use one of the other ways."
              : "Choose where this place is: pick it on the map, or paste its coordinates.",
          );
        setBusy("saving");
        await submit({
          name: name.trim(),
          category,
          address: address.trim() || undefined,
          notes: notes.trim() || undefined,
          latitude: position.latitude,
          longitude: position.longitude,
          ...(lists.length ? { lists: [...lists] } : {}),
        });
        setBusy(null);
      }}
    >
      {adding && web && (
        <div className="pl-field">
          <Label htmlFor={`${id}-search`}>Search for a place or address</Label>
          <div className="pl-search">
            <Input
              id={`${id}-search`}
              type="search"
              enterKeyHint="search"
              value={words}
              maxLength={4096}
              autoComplete="off"
              aria-describedby={`${id}-lookup`}
              onChange={(event) => {
                setWords(event.target.value);
                setProblem("");
                readPosition(event.target.value, false);
              }}
              onKeyDown={(event) => {
                if (event.key !== "Enter") return;
                // Not the form's own answer to Enter, which is to save.
                event.preventDefault();
                search();
              }}
            />
            <Button
              type="button"
              disabled={!!busy || (offline && !isPositionText(words))}
              onClick={search}
            >
              <Search size={16} aria-hidden="true" />
              {busy === "searching" ? "Searching…" : "Search"}
            </Button>
          </div>
          <p id={`${id}-lookup`} className="pl-hint">
            {offline
              ? "You’re offline, so there is no search. You can set the position another way."
              : isPositionText(words)
                ? "Read on this device. It isn’t sent anywhere."
                : `Sends ${words.trim() ? `“${shortened(words.trim())}”` : "what you search for"} to OpenStreetMap’s search, and nothing else.`}
          </p>
          {!ready && alert}
          {matches && (
            <Matches
              matches={matches}
              snapshot={snapshot}
              use={(match) => {
                use(match);
                // The person has decided, so what is left is to save.
                setTimeout(() => save.current?.focus({ preventScroll: true }));
              }}
            />
          )}
        </div>
      )}
      {adding && where}
      {ready && (
        <>
          <div className="pl-field">
            <Label htmlFor={`${id}-name`}>Name</Label>
            <Input
              id={`${id}-name`}
              value={name}
              required
              maxLength={256}
              autoComplete="off"
              onChange={(event) => change({ name: event.target.value })}
            />
            {twin && (
              <p role="status" className="pl-hint">
                You already have “{twin.data.name}” here.{" "}
                {openPlace && (
                  <Button
                    type="button"
                    variant="link"
                    size="sm"
                    className="pl-quiet"
                    onClick={() => openPlace(twin.url)}
                  >
                    Open it
                  </Button>
                )}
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
            {!adding && web && !!address.trim() && (
              <>
                <div className="pl-actions">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={offline || !!busy}
                    aria-describedby={`${id}-address-lookup`}
                    onClick={() => find(query)}
                  >
                    <Search size={16} aria-hidden="true" />
                    {busy === "searching" ? "Looking…" : "Look up address"}
                  </Button>
                </div>
                <p id={`${id}-address-lookup`} className="pl-hint">
                  Sends “{shortened(query)}” to OpenStreetMap’s search, and nothing else. The place
                  moves to what you choose.
                </p>
              </>
            )}
            {!adding && matches && <Matches matches={matches} snapshot={snapshot} use={use} />}
            {findAddress}
          </div>
          {!adding && where}
          <div className="pl-field">
            <Label htmlFor={`${id}-notes`}>Notes</Label>
            <Textarea
              id={`${id}-notes`}
              data-notes=""
              value={notes}
              rows={2}
              maxLength={10000}
              onChange={(event) => change({ notes: event.target.value })}
            />
          </div>
          {lists.length > 0 && (
            <p className="pl-hint">
              It goes into your {lists.length === 1 ? "list" : "lists"}{" "}
              {lists.map((list) => `“${list}”`).join(", ")}.
            </p>
          )}
          {alert}
        </>
      )}
      <div className="pl-form-end">
        <Button type="button" variant="outline" onClick={cancel}>
          Cancel
        </Button>
        {ready && (
          <Button ref={save} type="submit" disabled={(offline && !canWait) || !!busy}>
            {busy === "saving"
              ? "Saving…"
              : offline && canWait
                ? "Save on this device"
                : submitLabel}
          </Button>
        )}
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
