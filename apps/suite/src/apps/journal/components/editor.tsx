// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  dayKey,
  type JournalEntry,
  MOODS,
  type Mood,
  validateEntry,
  validatePhoto,
  wordCount,
} from "@jeswr/solid-journal";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  IconButton,
  Input,
  SafeMarkdown,
  Textarea,
} from "@jeswr/suite-ui";
import { CalendarClock, CloudSun, ImagePlus, Lightbulb, MapPin, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { TagField } from "@/apps/bookmarks/components/tag-field";
import type { JournalDraft } from "../lib/drafts";
import { dayName, entryPlaces, entryTags, promptFor, timeOfDay } from "../lib/entries";
import { useJournal } from "../state/journal-context";
import { MoodIcon, moodName } from "./mood";
import { Photo } from "./photo";

interface Fields {
  title: string;
  text: string;
  /** The `datetime-local` value, in the person's own time zone. */
  date: string;
  mood: Mood | undefined;
  tags: string[];
  location: string;
  weather: string;
  images: string[];
}
function dateInput(date: Date) {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 16);
}
function fieldsOf(value: Partial<JournalEntry> | JournalDraft | undefined, date: Date): Fields {
  return {
    title: value?.title ?? "",
    text: value?.text ?? "",
    date: dateInput(date),
    mood: value?.mood,
    tags: [...(value?.tags ?? [])],
    location: value?.location ?? "",
    weather: value?.weather ?? "",
    images: [...(value?.images ?? [])],
  };
}
const photoKey = (file: File) => `${file.name}-${file.lastModified}-${file.size}`;

export function Editor({
  id,
  entry,
  draft,
  day,
  stale = false,
  open,
  close,
  returnFocus,
}: {
  /** The draft this editor keeps while it is unsaved. */
  id: string;
  entry?: JournalEntry | undefined;
  draft?: JournalDraft | undefined;
  /** Start a new entry on this day rather than now. */
  day?: string | undefined;
  /** The entry changed elsewhere since the draft: only the draft still has these words. */
  stale?: boolean | undefined;
  open: boolean;
  close: (saved?: boolean) => void;
  returnFocus: () => void;
}) {
  const { controller, drafts, entries } = useJournal();
  const [opening] = useState(() =>
    fieldsOf(entry, entry?.created ?? (day ? new Date(`${day}T12:00`) : new Date())),
  );
  const [fields, setFields] = useState(() =>
    draft ? fieldsOf(draft, new Date(draft.created)) : opening,
  );
  const [photos, setPhotos] = useState<File[]>([]);
  const [preview, setPreview] = useState(false);
  const [dating, setDating] = useState(false);
  const [error, setError] = useState("");
  const [kept, setKept] = useState(draft ? true : undefined);
  const [prompt, setPrompt] = useState<number>();
  const [suggestions] = useState(() => ({
    tags: entryTags(entries).map(([tag]) => tag),
    places: entryPlaces(entries).slice(0, 20),
  }));
  const words = useRef<HTMLTextAreaElement>(null);
  const files = useRef<HTMLInputElement>(null);
  const latest = useRef({ fields, photos });
  latest.current = { fields, photos };

  /** Every change is stored before the next one, so no way of leaving can lose words. */
  const change = (patch: Partial<Fields>) => {
    const next = { ...latest.current.fields, ...patch };
    latest.current.fields = next;
    setFields(next);
    setError("");
    // An entry's own date and time are to the second; only a changed one counts.
    const empty =
      !entry &&
      !next.mood &&
      !next.tags.length &&
      ![next.title, next.text, next.location, next.weather].some((text) => text.trim());
    if (empty || (!stale && JSON.stringify(next) === JSON.stringify(opening))) {
      drafts.remove(id);
      setKept(undefined);
      return;
    }
    const { date, mood, ...rest } = next;
    const created = date === opening.date && entry ? entry.created : new Date(date);
    const editing = entry?.etag ? { url: entry.url, etag: entry.etag } : undefined;
    setKept(
      drafts.put({
        ...rest,
        id,
        created: (Number.isFinite(created.getTime()) ? created : new Date()).toISOString(),
        updated: Date.now(),
        ...(mood ? { mood } : {}),
        ...(editing ? { entry: editing } : {}),
      }),
    );
  };
  useEffect(() => {
    if (!photos.length) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    addEventListener("beforeunload", warn);
    return () => removeEventListener("beforeunload", warn);
  }, [photos.length]);
  const addPhotos = (chosen: File[]) => {
    try {
      for (const file of chosen) validatePhoto(file);
    } catch {
      setError("Choose JPG, PNG, WebP or GIF photos up to 10 MB each.");
      return;
    }
    setError("");
    setPhotos((current) => [
      ...new Map([...current, ...chosen].map((file) => [photoKey(file), file])).values(),
    ]);
  };
  const save = () => {
    // A tag still being typed is added when its field loses focus.
    flushSync(() => (document.activeElement as HTMLElement | null)?.blur());
    const { fields, photos } = latest.current;
    try {
      const { date, mood, ...rest } = fields;
      const data = validateEntry({
        ...rest,
        created: date === opening.date && entry ? entry.created : new Date(date),
        modified: new Date(),
        ...(mood ? { mood } : {}),
      });
      // The draft stays in this browser until the pod has the entry.
      drafts.send(id);
      controller.save(data, entry, photos, () => drafts.remove(id));
      close(true);
    } catch {
      setError("Write some words and choose a valid date before saving.");
    }
  };
  const when = new Date(fields.date);
  const validDate = Number.isFinite(when.getTime());
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const today = dayKey(new Date(), zone);
  const promptText = prompt === undefined ? "" : promptFor(today, prompt);
  return (
    <Dialog open={open} onOpenChange={(next) => !next && close()}>
      <DialogContent
        className="jn-editor"
        showCloseButton={false}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          const field = words.current;
          field?.focus();
          field?.setSelectionRange(field.value.length, field.value.length);
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          returnFocus();
        }}
        onKeyDown={(event) => {
          if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey)) return;
          event.preventDefault();
          save();
        }}
        onDragOver={(event) => {
          if (event.dataTransfer.types.includes("Files")) event.preventDefault();
        }}
        onDrop={(event) => {
          if (!event.dataTransfer.files.length) return;
          event.preventDefault();
          addPhotos([...event.dataTransfer.files]);
        }}
      >
        <form
          className="jn-form"
          onSubmit={(event) => {
            event.preventDefault();
            save();
          }}
        >
          <header className="jn-editor-bar">
            <Button type="button" variant="ghost" onClick={() => close()}>
              Close
            </Button>
            <p role="status" className="jn-muted jn-kept">
              {kept === false
                ? "This browser can't keep a draft. Save before you leave."
                : kept
                  ? photos.length
                    ? "Words kept as a draft. Photos are added when you save."
                    : "Draft kept in this browser"
                  : ""}
            </p>
            <Button
              type="button"
              variant="ghost"
              aria-pressed={preview}
              onClick={() => setPreview(!preview)}
            >
              {preview ? "Write" : "Preview"}
            </Button>
            <Button type="submit">Save entry</Button>
          </header>
          <div className="jn-sheet">
            <DialogTitle className="sr-only">{entry ? "Edit entry" : "New entry"}</DialogTitle>
            <DialogDescription className="sr-only">
              Only you can see this. You can use Markdown.
            </DialogDescription>
            {error && (
              <p role="alert" className="jn-error">
                {error}
              </p>
            )}
            <div className="jn-when">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-expanded={dating}
                onClick={() => setDating(!dating)}
              >
                <CalendarClock size={16} aria-hidden="true" />
                {validDate
                  ? `${dayName(dayKey(when, zone), today)}, ${timeOfDay(when)}`
                  : "Choose a date"}
              </Button>
              {dating && (
                <Input
                  aria-label="Date and time"
                  type="datetime-local"
                  required
                  value={fields.date}
                  onChange={(event) => change({ date: event.target.value })}
                />
              )}
            </div>
            <input
              className="jn-title"
              aria-label="Title (optional)"
              placeholder="Title"
              value={fields.title}
              onChange={(event) => change({ title: event.target.value })}
              onKeyDown={(event) => {
                if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
                event.preventDefault();
                words.current?.focus();
              }}
            />
            {preview ? (
              <section className="jn-words" aria-label="Markdown preview">
                <SafeMarkdown className="jn-prose" linkTarget="_blank">
                  {fields.text || "Nothing written yet."}
                </SafeMarkdown>
              </section>
            ) : (
              <Textarea
                ref={words}
                className="jn-words"
                aria-label="Your words"
                aria-describedby="journal-word-count"
                placeholder="Write about your day"
                value={fields.text}
                onChange={(event) => change({ text: event.target.value })}
                onPaste={(event) => {
                  const pasted = [...event.clipboardData.files].filter((file) =>
                    file.type.startsWith("image/"),
                  );
                  if (!pasted.length) return;
                  event.preventDefault();
                  addPhotos(pasted);
                }}
              />
            )}
            {!fields.text && !preview ? (
              <div className="jn-prompt">
                {prompt === undefined ? (
                  <Button type="button" variant="ghost" size="sm" onClick={() => setPrompt(0)}>
                    <Lightbulb size={16} aria-hidden="true" />
                    Suggest something to write about
                  </Button>
                ) : (
                  <>
                    <p role="status">{promptText}</p>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        change({ text: `**${promptText}**\n\n` });
                        words.current?.focus();
                      }}
                    >
                      Use this
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => setPrompt(prompt + 1)}
                    >
                      Another
                    </Button>
                  </>
                )}
              </div>
            ) : null}
            <p
              id="journal-word-count"
              className={fields.text ? "jn-muted jn-word-count" : "sr-only"}
            >
              {wordCount(fields.text)} {wordCount(fields.text) === 1 ? "word" : "words"}
            </p>
            {(fields.images.length > 0 || photos.length > 0) && (
              <ul className="jn-attachments" aria-label="Photos">
                {fields.images.map((url, index) => (
                  <li key={url}>
                    <Photo url={url} number={index + 1} thumb />
                    <IconButton
                      label={`Remove photo ${index + 1}`}
                      variant="outline"
                      size="icon-sm"
                      onClick={() =>
                        change({ images: fields.images.filter((image) => image !== url) })
                      }
                    >
                      <X size={16} aria-hidden="true" />
                    </IconButton>
                  </li>
                ))}
                {photos.map((file) => (
                  <li key={photoKey(file)}>
                    <NewPhoto file={file} />
                    <IconButton
                      label={`Remove ${file.name}`}
                      variant="outline"
                      size="icon-sm"
                      onClick={() => setPhotos(photos.filter((photo) => photo !== file))}
                    >
                      <X size={16} aria-hidden="true" />
                    </IconButton>
                  </li>
                ))}
              </ul>
            )}
            <div className="jn-extras">
              <fieldset className="jn-moods" aria-label="How are you feeling?">
                {MOODS.map((value) => (
                  <Button
                    key={value}
                    type="button"
                    variant="ghost"
                    aria-pressed={fields.mood === value}
                    onClick={() => change({ mood: fields.mood === value ? undefined : value })}
                  >
                    <MoodIcon mood={value} />
                    {moodName(value)}
                  </Button>
                ))}
              </fieldset>
              <TagField
                label="Tags"
                value={fields.tags}
                suggestions={suggestions.tags}
                placeholder="Add a tag"
                onChange={(tags) => change({ tags })}
              />
              <div className="jn-details">
                <div className="jn-with-icon">
                  <MapPin size={16} aria-hidden="true" />
                  <Input
                    aria-label="Place (optional)"
                    placeholder="Place"
                    list="journal-places"
                    value={fields.location}
                    onChange={(event) => change({ location: event.target.value })}
                  />
                  <datalist id="journal-places">
                    {suggestions.places.map((place) => (
                      <option key={place} value={place} />
                    ))}
                  </datalist>
                </div>
                <div className="jn-with-icon">
                  <CloudSun size={16} aria-hidden="true" />
                  <Input
                    aria-label="Weather (optional)"
                    placeholder="Weather"
                    value={fields.weather}
                    onChange={(event) => change({ weather: event.target.value })}
                  />
                </div>
                <Button type="button" variant="outline" onClick={() => files.current?.click()}>
                  <ImagePlus size={16} aria-hidden="true" />
                  Add photos
                </Button>
                <input
                  ref={files}
                  type="file"
                  className="sr-only"
                  aria-label="Attach photos"
                  tabIndex={-1}
                  accept="image/jpeg,image/png,image/webp,image/gif"
                  multiple
                  onChange={(event) => {
                    addPhotos([...(event.target.files ?? [])]);
                    event.target.value = "";
                  }}
                />
              </div>
            </div>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
function NewPhoto({ file }: { file: File }) {
  const [src, setSrc] = useState("");
  useEffect(() => {
    const url = URL.createObjectURL(file);
    setSrc(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  // biome-ignore lint/performance/noImgElement: a photo that is not uploaded yet
  return src ? <img className="jn-thumb" src={src} alt={file.name} /> : null;
}
