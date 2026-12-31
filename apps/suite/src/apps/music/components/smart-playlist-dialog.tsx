// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  IconButton,
  Input,
  Label,
} from "@jeswr/suite-ui";
import { Plus, X } from "lucide-react";
import { useId, useState } from "react";
import {
  conditionComplete,
  type SavedSmartPlaylist,
  SMART_FIELDS,
  SMART_ORDERS,
  SMART_TESTS,
  type SmartCondition,
  type SmartField,
  smartTracks,
} from "../lib/smart/saved";
import { songs } from "../lib/words";
import { useMusic } from "../state/music-context";
import { type ControlledDialog, returnTo } from "./track-dialogs";
import { useUnsaved } from "./unsaved";

type Draft = SmartCondition & { key: number };
const FIRST: SmartCondition = { field: "genre", test: "is", value: "" };
const LIMITS = [25, 50, 100];
const FIELD_NAMES = Object.fromEntries(
  Object.entries(SMART_FIELDS).map(([field, { label }]) => [field, label]),
) as Record<SmartField, string>;

function Choice<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: Readonly<Record<NoInfer<T>, string>>;
  onChange: (value: NoInfer<T>) => void;
}) {
  return (
    <select
      aria-label={label}
      className="mus-select"
      value={value}
      onChange={(event) => onChange(event.target.value as T)}
    >
      {Object.entries<string>(options).map(([id, name]) => (
        <option key={id} value={id}>
          {name}
        </option>
      ))}
    </select>
  );
}

/** Make or change a playlist that fills itself. */
export function SmartPlaylistDialog({
  playlist,
  onSaved,
  open,
  onOpenChange,
  returnFocus,
}: ControlledDialog & { playlist?: SavedSmartPlaylist; onSaved?: (id: string) => void }) {
  const music = useMusic();
  const id = useId();
  const [name, setName] = useState(playlist?.name ?? "");
  const [match, setMatch] = useState<SavedSmartPlaylist["match"]>(playlist?.match ?? "all");
  const [order, setOrder] = useState<SavedSmartPlaylist["order"]>(playlist?.order ?? "title");
  const [limit, setLimit] = useState(playlist?.limit);
  const [conditions, setConditions] = useState<Draft[]>(() =>
    (playlist?.conditions ?? [FIRST]).map((condition, key) => ({ ...condition, key })),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [dirty, setDirty] = useState(false);
  const { close, question } = useUnsaved(open && dirty, () => onOpenChange(false));
  const { snapshot } = music;
  const draft = {
    match,
    order,
    conditions: conditions.map(({ field, test, value }) => ({ field, test, value })),
    ...(limit === undefined ? {} : { limit }),
  } as const;
  const ready = draft.conditions.filter(conditionComplete);
  const found =
    snapshot && ready.length
      ? smartTracks(snapshot.library, snapshot.history, draft).length
      : undefined;
  const change = (key: number, next: Partial<SmartCondition>) =>
    setConditions((all) =>
      all.map((condition) => (condition.key === key ? { ...condition, ...next } : condition)),
    );
  const suggestions = (field: SmartField) => {
    const values = snapshot?.library.tracks.map((track) =>
      field === "artist" ? track.artist : field === "album" ? track.albumTitle : track.genre,
    );
    return [...new Set(values)].filter((value): value is string => Boolean(value)).sort();
  };
  return (
    <Dialog open={open} backLayer onOpenChange={(next) => !next && !busy && close()}>
      <DialogContent className="mus-dialog" onCloseAutoFocus={returnTo(returnFocus)}>
        <DialogHeader>
          <DialogTitle>{playlist ? "Edit smart playlist" : "New smart playlist"}</DialogTitle>
          <DialogDescription>
            It always holds the songs that fit, as your library and listening change.
          </DialogDescription>
        </DialogHeader>
        <form
          className="mus-form"
          onChange={() => setDirty(true)}
          onSubmit={async (event) => {
            event.preventDefault();
            if (busy) return;
            if (!name.trim()) return setError("Enter a name.");
            if (!ready.length || ready.length < conditions.length)
              return setError("Finish each condition, or remove it.");
            setBusy(true);
            const key = playlist?.id ?? crypto.randomUUID();
            const saved = await music.saveSmart({ id: key, name: name.trim(), ...draft });
            setBusy(false);
            if (!saved) return setError("Couldn’t save this playlist. Try again.");
            onOpenChange(false);
            onSaved?.(key);
          }}
        >
          <fieldset disabled={busy} style={{ display: "contents" }}>
            <Label htmlFor={`${id}-name`}>Name</Label>
            <Input
              id={`${id}-name`}
              value={name}
              maxLength={200}
              autoComplete="off"
              aria-describedby={error ? `${id}-error` : undefined}
              onChange={(event) => setName(event.target.value)}
            />
            <fieldset className="mus-conditions">
              <legend>
                Songs that fit{" "}
                <Choice
                  label="How many conditions must fit"
                  value={match}
                  options={{ all: "all", any: "any" }}
                  onChange={setMatch}
                />{" "}
                of these
              </legend>
              {conditions.map((condition, index) => {
                const { kind } = SMART_FIELDS[condition.field];
                const place = `condition ${index + 1}`;
                return (
                  <div key={condition.key} className="mus-condition">
                    <Choice
                      label={`Subject of ${place}`}
                      value={condition.field}
                      options={FIELD_NAMES}
                      onChange={(field: SmartField) => {
                        const next = SMART_FIELDS[field].kind;
                        change(condition.key, {
                          field,
                          ...(next === kind
                            ? {}
                            : { test: Object.keys(SMART_TESTS[next])[0] as string, value: "" }),
                        });
                      }}
                    />
                    <Choice
                      label={`Test of ${place}`}
                      value={condition.test}
                      options={SMART_TESTS[kind] as Record<string, string>}
                      onChange={(test: string) => change(condition.key, { test })}
                    />
                    {kind !== "none" && (
                      <span className="mus-condition-value">
                        <Input
                          aria-label={`Value of ${place}`}
                          value={condition.value}
                          {...(kind === "text"
                            ? { list: `${id}-${condition.key}`, maxLength: 200 }
                            : { inputMode: "numeric" as const, maxLength: 4 })}
                          onChange={(event) => change(condition.key, { value: event.target.value })}
                        />
                        {kind === "days" && "days"}
                        {kind === "text" && (
                          <datalist id={`${id}-${condition.key}`}>
                            {suggestions(condition.field).map((value) => (
                              <option key={value} value={value} />
                            ))}
                          </datalist>
                        )}
                      </span>
                    )}
                    <IconButton
                      type="button"
                      label={`Remove ${place}`}
                      variant="ghost"
                      disabled={conditions.length === 1}
                      onClick={() => {
                        setDirty(true);
                        setConditions((all) => all.filter(({ key }) => key !== condition.key));
                      }}
                    >
                      <X size={16} aria-hidden="true" />
                    </IconButton>
                  </div>
                );
              })}
              <Button
                type="button"
                variant="ghost"
                disabled={conditions.length >= 10}
                onClick={() => {
                  setDirty(true);
                  setConditions((all) => [
                    ...all,
                    { ...FIRST, key: Math.max(...all.map(({ key }) => key)) + 1 },
                  ]);
                }}
              >
                <Plus size={16} aria-hidden="true" />
                Add condition
              </Button>
            </fieldset>
            <div className="mus-condition mus-order">
              <span aria-hidden="true">Order</span>
              <Choice label="Order" value={order} options={SMART_ORDERS} onChange={setOrder} />
              <span aria-hidden="true">Length</span>
              <Choice
                label="Length"
                value={limit ? ` ${limit}` : ""}
                options={{
                  "": "All songs",
                  // A leading space keeps number-like keys in this order, after "All songs".
                  ...Object.fromEntries(LIMITS.map((value) => [` ${value}`, `First ${value}`])),
                }}
                onChange={(value) => setLimit(Number(value) || undefined)}
              />
            </div>
          </fieldset>
          <p role="status" className="mus-muted">
            {found === undefined ? "" : found ? `${songs(found)} fit now.` : "No songs fit yet."}
          </p>
          {error && (
            <p role="alert" id={`${id}-error`}>
              {error}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={close}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? "Saving…" : playlist ? "Save" : "Create playlist"}
            </Button>
          </DialogFooter>
        </form>
        {question}
      </DialogContent>
    </Dialog>
  );
}
