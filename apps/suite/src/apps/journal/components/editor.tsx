// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  dayKey,
  type EntryData,
  type JournalEntry,
  MOODS,
  type Mood,
  validateEntry,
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
  toast,
} from "@jeswr/suite-ui";
import { rasterBlobUrl } from "@jeswr/suite-ui/blob-url";
import {
  Bold,
  CalendarClock,
  CloudSun,
  Heading2,
  ImagePlus,
  Italic,
  Lightbulb,
  List,
  MapPin,
  Quote,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { escapeSuggestionsFirst, TagField } from "@/apps/bookmarks/components/tag-field";
import { warnBeforeLeaving } from "@/shell/lib/leave-warning";
import { chooseFiles } from "@/shell/pickers/pick";
import { draftHasPhotos, type JournalDraft, sameDraft } from "../lib/drafts";
import { dayName, entryPlaces, entryTags, promptFor, timeOfDay } from "../lib/entries";
import { applyStyle, continueLine, type TextEdit, type TextStyle } from "../lib/format";
import { preparePhoto } from "../lib/prepare-photo";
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
/** What an editor starts from: a draft's own fields, or a version the pod did not take. */
export interface EditorStart extends Omit<Partial<EntryData>, "created" | "mood"> {
  created: Date | string;
  mood?: EntryData["mood"] | undefined;
}
/** What a closed editor still holds. */
export interface Unfinished {
  title: string;
  text: string;
  /** New photos, which only this page has. */
  photos: number;
}
function fieldsOf(value: Omit<EditorStart, "created"> | undefined, date: Date): Fields {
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
function draftOf(id: string, fields: Fields, created: Date, entry?: JournalEntry): JournalDraft {
  const { date: _date, mood, ...rest } = fields;
  return {
    ...rest,
    id,
    created: created.toISOString(),
    updated: Date.now(),
    ...(mood ? { mood } : {}),
    ...(entry?.etag ? { entry: { url: entry.url, etag: entry.etag } } : {}),
  };
}
const STYLES = [
  { style: "bold", label: "Bold", icon: Bold },
  { style: "italic", label: "Italic", icon: Italic },
  { style: "heading", label: "Heading", icon: Heading2 },
  { style: "list", label: "List", icon: List },
  { style: "quote", label: "Quote", icon: Quote },
] as const satisfies readonly { style: TextStyle; label: string; icon: typeof Bold }[];
const KEYS: Record<string, TextStyle> = { b: "bold", i: "italic" };
// Two pictures from the same picker can have the same name, size and modification time.
const photoKeys = new WeakMap<File, string>();
function photoKey(file: File) {
  const key = photoKeys.get(file) ?? crypto.randomUUID();
  photoKeys.set(file, key);
  return key;
}

export function Editor({
  id,
  entry,
  start,
  startPhotos = [],
  day,
  stale = false,
  open,
  close,
  updateClosed,
  moved,
  returnFocus,
}: {
  /** The draft this editor keeps while it is unsaved. */
  id: string;
  entry?: JournalEntry | undefined;
  start?: EditorStart | undefined;
  startPhotos?: File[] | undefined;
  /** Start a new entry on this day rather than now. */
  day?: string | undefined;
  /** The entry changed elsewhere since the draft: only the draft still has these words. */
  stale?: boolean | undefined;
  open: boolean;
  /** Called with nothing once nothing is unsaved here. */
  close: (unfinished?: Unfinished) => void;
  /** What a closed editor holds has changed. */
  updateClosed: (unfinished?: Unfinished) => void;
  /** Another tab carried on with this draft, so these words are now a draft of their own. */
  moved: (id: string) => void;
  returnFocus: () => void;
}) {
  const { controller, drafts, entries } = useJournal();
  const [opening] = useState(() =>
    fieldsOf(entry, entry?.created ?? (day ? new Date(`${day}T12:00`) : new Date())),
  );
  const [fields, setFields] = useState(() =>
    start ? fieldsOf(start, new Date(start.created)) : opening,
  );
  const [photos, setPhotos] = useState<File[]>(startPhotos);
  /** How many chosen photos are still being made ready. */
  const [preparing, setPreparing] = useState(0);
  const [preview, setPreview] = useState(false);
  const [dating, setDating] = useState(false);
  const [error, setError] = useState("");
  const [found] = useState(() => (start ? drafts.stored(id) : undefined));
  const [kept, setKept] = useState(() =>
    start ? found !== undefined && draftHasPhotos(found, start) : undefined,
  );
  /** The version of the stored draft this editor last read or wrote. */
  const written = useRef(found);
  const draftId = useRef(id);
  const [forked, setForked] = useState(false);
  /** The last whole date: a date field is empty while it is being typed into. */
  const created = useRef(entry?.created ?? new Date(start?.created ?? opening.date));
  const [prompt, setPrompt] = useState<number>();
  const [suggestions] = useState(() => ({
    tags: entryTags(entries).map(([tag]) => tag),
    places: entryPlaces(entries)
      .slice(0, 20)
      .map(([place]) => place),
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
      !next.images.length &&
      ![next.title, next.text, next.location, next.weather].some((text) => text.trim());
    const stored = drafts.stored(draftId.current);
    if (stored && !sameDraft(stored, written.current)) {
      draftId.current = crypto.randomUUID();
      written.current = undefined;
      moved(draftId.current);
      setForked(true);
    }
    if (empty || (!stale && JSON.stringify(next) === JSON.stringify(opening))) {
      if (written.current && !drafts.remove(draftId.current, written.current)) {
        setError("This browser couldn't remove the earlier draft. Check it before you leave.");
        setKept(false);
        return;
      }
      written.current = undefined;
      setKept(undefined);
      return;
    }
    const { date } = next;
    const chosen = date === opening.date && entry ? entry.created : new Date(date);
    if (Number.isFinite(chosen.getTime())) created.current = chosen;
    const draft = draftOf(draftId.current, next, created.current, entry);
    const done = drafts.put(draft, stored ? (written.current ?? null) : null);
    if (done) written.current = draft;
    setKept(done);
  };
  useEffect(() => {
    // Closed here and continued in another tab: show what that tab wrote.
    const stored = open && kept !== false ? drafts.stored(draftId.current) : undefined;
    if (!stored || sameDraft(stored, written.current)) return;
    written.current = stored;
    created.current = new Date(stored.created);
    latest.current.fields = fieldsOf(stored, created.current);
    setFields(latest.current.fields);
    setKept(true);
  }, [open, drafts, kept]);
  const onlyHere = photos.length > 0 || preparing > 0 || kept === false;
  useEffect(() => (onlyHere ? warnBeforeLeaving() : undefined), [onlyHere]);
  const unfinished =
    kept === undefined && !photos.length && !preparing
      ? undefined
      : { title: fields.title, text: fields.text, photos: photos.length + preparing };
  const leave = () => close(unfinished);
  const isOpen = useRef(open);
  isOpen.current = open;
  // biome-ignore lint/correctness/useExhaustiveDependencies: only photos change once it is closed
  useEffect(() => {
    if (!isOpen.current) updateClosed(unfinished);
  }, [photos.length, preparing]);
  /** Changes the words where the cursor is, as typing would, so the browser can undo it. */
  const applyEdit = ({ from, to, insert, start, end }: TextEdit) => {
    const field = words.current;
    if (!field) return;
    field.focus();
    field.setSelectionRange(from, to);
    const typed = insert
      ? document.execCommand?.("insertText", false, insert)
      : document.execCommand?.("delete");
    if (!typed)
      flushSync(() =>
        change({ text: field.value.slice(0, from) + insert + field.value.slice(to) }),
      );
    field.setSelectionRange(start, end);
  };
  const style = (chosen: TextStyle) => {
    const field = words.current;
    if (field) applyEdit(applyStyle(field.value, field.selectionStart, field.selectionEnd, chosen));
  };
  const addPhotos = async (chosen: File[]) => {
    if (!chosen.length) return;
    setError("");
    setPreparing((count) => count + chosen.length);
    const refused: string[] = [];
    // One at a time: several large photos decoded together can exhaust a phone's memory.
    for (const file of chosen) {
      const ready = await preparePhoto(file);
      setPreparing((count) => count - 1);
      if (ready) setPhotos((current) => [...new Set([...current, ready])]);
      else refused.push(`“${file.name}”`);
    }
    if (!refused.length) return;
    const problem = `${new Intl.ListFormat("en").format(refused)} couldn't be added. Choose photos that this browser can open, and GIFs up to 10 MB.`;
    setError(problem);
    if (!isOpen.current) toast.error(problem);
  };
  const save = () => {
    if (preparing) return;
    // A tag still being typed is added when its field loses focus.
    flushSync(() => (document.activeElement as HTMLElement | null)?.blur());
    const { fields, photos } = latest.current;
    try {
      const { date, mood, ...rest } = fields;
      const data = validateEntry(
        {
          ...rest,
          created: date === opening.date && entry ? entry.created : new Date(date),
          modified: new Date(),
          ...(mood ? { mood } : {}),
        },
        photos.length,
      );
      // The draft stays in this browser until the pod has the entry.
      let draft = draftId.current;
      let sent = written.current;
      drafts.send(draft);
      controller.save(data, entry, photos, () => drafts.remove(draft, sent ?? null), {
        draft,
        version: sent?.updated,
        keepPhotos(images) {
          // The entry can still be refused or the tab closed after any upload. An edit
          // continued in another tab must keep its own words and its own choice of photos.
          const stored = drafts.stored(draft);
          if (stored && !sameDraft(stored, sent)) {
            drafts.recall(draft);
            draft = crypto.randomUUID();
            drafts.send(draft);
            sent = undefined;
          }
          const next = draftOf(draft, { ...fields, images }, data.created, entry);
          if (drafts.put(next, stored ? (sent ?? null) : null)) sent = next;
          return { draft, version: sent?.updated };
        },
        // Written over an older version than the one shown: the pod must refuse it, so the
        // person can choose, rather than follow this page's own later save.
        exact: !!entry && entries.find((item) => item.url === entry.url)?.etag !== entry.etag,
      });
      close();
    } catch {
      setError("Add some words, a photo or a mood, and choose a valid date, before saving.");
    }
  };
  const when = new Date(fields.date);
  const validDate = Number.isFinite(when.getTime());
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const today = dayKey(new Date(), zone);
  const promptText = prompt === undefined ? "" : promptFor(today, prompt);
  return (
    <Dialog open={open} onOpenChange={(next) => !next && leave()}>
      <DialogContent
        className="jn-editor"
        showCloseButton={false}
        onEscapeKeyDown={escapeSuggestionsFirst}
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
          void addPhotos([...event.dataTransfer.files]);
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
            <Button type="button" variant="ghost" onClick={leave}>
              Close
            </Button>
            <p role="status" className="jn-muted jn-kept">
              {preparing > 0
                ? "Adding photos…"
                : kept === false
                  ? "This browser can't keep a draft. Save before you leave."
                  : forked
                    ? "Also changed in another tab. Your words here are now a separate draft."
                    : kept
                      ? photos.length
                        ? "Draft kept without photos"
                        : "Draft kept in this browser until you sign out"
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
            <Button type="submit" disabled={preparing > 0}>
              Save entry
            </Button>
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
              dir="auto"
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
            {!preview && (
              <div className="jn-styles" role="toolbar" aria-label="Text style">
                {STYLES.map(({ style: name, label, icon: Icon }) => (
                  <IconButton
                    key={name}
                    label={label}
                    variant="ghost"
                    // The words keep the focus, and a phone its keyboard.
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => style(name)}
                  >
                    <Icon size={18} aria-hidden="true" />
                  </IconButton>
                ))}
                <Button type="button" variant="ghost" onClick={() => chooseFiles(files.current)}>
                  <ImagePlus size={18} aria-hidden="true" />
                  Add photos
                </Button>
              </div>
            )}
            {preview ? (
              <section className="jn-words" aria-label="Markdown preview">
                <SafeMarkdown className="jn-prose" linkTarget="_blank">
                  {fields.text || "Nothing written yet."}
                </SafeMarkdown>
              </section>
            ) : (
              <Textarea
                dir="auto"
                ref={words}
                className="jn-words"
                aria-label="Your words"
                aria-describedby="journal-word-count"
                placeholder="Write about your day"
                value={fields.text}
                onChange={(event) => change({ text: event.target.value })}
                onKeyDown={(event) => {
                  if (event.nativeEvent.isComposing) return;
                  const field = event.currentTarget;
                  const chosen =
                    (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey
                      ? KEYS[event.key.toLowerCase()]
                      : undefined;
                  if (chosen) {
                    event.preventDefault();
                    style(chosen);
                    return;
                  }
                  if (event.key !== "Enter" || event.shiftKey || event.metaKey || event.ctrlKey)
                    return;
                  if (field.selectionStart !== field.selectionEnd) return;
                  const next = continueLine(field.value, field.selectionStart);
                  if (!next) return;
                  event.preventDefault();
                  applyEdit(next);
                }}
                onPaste={(event) => {
                  const pasted = [...event.clipboardData.files].filter((file) =>
                    file.type.startsWith("image/"),
                  );
                  if (!pasted.length) return;
                  event.preventDefault();
                  void addPhotos(pasted);
                }}
              />
            )}
            {!fields.text && !preview ? (
              <div className="jn-prompt">
                {prompt === undefined ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setPrompt(0);
                      // This button goes away: carry on where the answer is written.
                      words.current?.focus();
                    }}
                  >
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
                    dir="auto"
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
                    dir="auto"
                    aria-label="Weather (optional)"
                    placeholder="Weather"
                    value={fields.weather}
                    onChange={(event) => change({ weather: event.target.value })}
                  />
                </div>
                <input
                  ref={files}
                  type="file"
                  className="sr-only"
                  aria-label="Attach photos"
                  tabIndex={-1}
                  accept="image/*"
                  multiple
                  onChange={(event) => {
                    void addPhotos([...(event.target.files ?? [])]);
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
    let url: string;
    try {
      url = rasterBlobUrl(file);
    } catch {
      return;
    }
    setSrc(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  // biome-ignore lint/performance/noImgElement: a photo that is not uploaded yet
  return src ? <img className="jn-thumb" src={src} alt={file.name} /> : null;
}
