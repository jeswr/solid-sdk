// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  type MediaEntry,
  type MediaKind,
  type MediaList,
  type MediaRecord,
  type MediaStatus,
  STATUSES,
  validateEntry,
} from "@jeswr/solid-media-log";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Label,
  Textarea,
} from "@jeswr/suite-ui";
import { Lock } from "lucide-react";
import Link from "next/link";
import {
  type ComponentProps,
  type ReactNode,
  type Ref,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { itemHref } from "../lib/links";
import { progressUnitFor, progressWords } from "../lib/progress";
import {
  againEntry,
  entryPatch,
  isOpen,
  knownWork,
  localMediaDate,
  shelfKind,
  statusLabel,
  statusPatch,
  titleSuggester,
  type WorkFacts,
  workFinder,
} from "../lib/view";
import { useMediaApp } from "../state/media-context";
import { MediaItemChanged } from "../state/media-store";
import { BookLookup, useFoundCover } from "./book-lookup";
import {
  Choices,
  CountFields,
  Field,
  fillField,
  formReader,
  KindChoices,
  LengthField,
  saveError,
  WorkFields,
} from "./fields";
import { useLeaving } from "./leaving";
import { useListAddition } from "./list-sharing";
import { StarInput } from "./stars";

const contents = (form: HTMLFormElement) => JSON.stringify([...new FormData(form)]);
/**
 * The frame that Media's forms share. It stays open, with what was typed, until the save worked, and
 * asks before a tap outside, Escape or Back throws that away.
 */
export function FormDialog({
  title,
  description,
  save,
  onClose,
  onSubmit,
  extra,
  review,
  changed = false,
  formRef,
  children,
}: {
  title: string;
  description?: string;
  save: string;
  onClose: () => void;
  onSubmit: (form: HTMLFormElement, submitter: string) => Promise<void>;
  extra?: (disabled: boolean) => ReactNode;
  /** Something was entered that is not a field of the form, such as a rating. */
  changed?: boolean;
  /** An extra decision before the form writes anything, for additions to a shared list. */
  review?: { check: (save: () => void) => void; checking: boolean; notice: ReactNode };
  formRef?: Ref<HTMLFormElement>;
  children: (saving: boolean) => ReactNode;
}) {
  const { offline } = useMediaApp();
  const [saving, setSaving] = useState(false);
  const busy = saving || !!review?.checking;
  const [error, setError] = useState("");
  const [typed, setTyped] = useState(false);
  /** What the form held before anything was entered. */
  const opened = useRef<string>(undefined);
  const { asking, leave, onOpenChange, question } = useLeaving({
    entered: typed || changed,
    saving: busy,
    onClose,
  });
  return (
    <Dialog open backLayer onOpenChange={onOpenChange}>
      <DialogContent
        className="media-dialog"
        {...(description ? {} : { "aria-describedby": undefined })}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        <form
          ref={formRef}
          className="media-form"
          onInput={(event) => setTyped(contents(event.currentTarget) !== opened.current)}
          onSubmit={(event) => {
            event.preventDefault();
            if (busy || offline) return;
            const form = event.currentTarget;
            const submitter = (event.nativeEvent as SubmitEvent).submitter;
            setError("");
            const submit = async () => {
              setSaving(true);
              try {
                await onSubmit(form, submitter?.getAttribute("value") ?? "");
                // "Add another" goes on with an empty form.
                opened.current = undefined;
                setTyped(false);
              } catch (cause) {
                setError(saveError(cause));
              } finally {
                setSaving(false);
              }
            };
            if (review) review.check(submit);
            else void submit();
          }}
        >
          <fieldset disabled={saving} inert={review?.checking} style={{ display: "contents" }}>
            {children(saving)}
          </fieldset>
          {error && (
            <p role="alert" className="media-form-error">
              {error}
            </p>
          )}
          {review?.notice}
          {offline && <p role="status">You're offline. Reconnect to save this.</p>}
          {question}
          <div className="media-dialog-actions" hidden={asking}>
            {/* First in the document so that Enter in any field uses it. */}
            <Button
              ref={(button) => {
                if (button?.form) opened.current ??= contents(button.form);
              }}
              type="submit"
              value="save"
              disabled={offline || busy || asking}
            >
              {saving ? "Saving…" : save}
            </Button>
            {extra?.(offline || busy || asking)}
            <Button variant="ghost" onClick={leave} disabled={busy}>
              Cancel
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** A refresh can arrive while the form is open, including between a warning and a retry. */
function useItemForm(record: MediaRecord) {
  const [original] = useState(record.data);
  const acknowledged = useRef<Partial<MediaEntry>>({});
  const submit = async (
    patch: Partial<MediaEntry>,
    save: (fields: Partial<MediaEntry>) => Promise<void>,
  ) => {
    const fields = { ...patch };
    const before = acknowledged.current;
    const touched: (keyof MediaEntry)[] = [];
    let conflict = false;
    for (const key of Object.keys(patch) as (keyof MediaEntry)[]) {
      const retried = Object.hasOwn(before, key);
      if (!retried && patch[key] === original[key]) {
        if (record.data[key] !== original[key]) delete fields[key];
        continue;
      }
      touched.push(key);
      const seen = retried ? before[key] : original[key];
      if (record.data[key] !== seen && record.data[key] !== patch[key]) conflict = true;
    }
    try {
      if (conflict) throw new MediaItemChanged(record);
      await save(fields);
    } catch (error) {
      if (error instanceof MediaItemChanged)
        for (const key of touched) Object.assign(before, { [key]: error.current.data[key] });
      throw error;
    }
  };
  return { original, submit };
}

/** A text about the item, which starts from the one that is there when a title is found. */
function useWritten(
  field: "review" | "privateNote",
  updating: MediaRecord | undefined,
): {
  /** What saving it changes; nothing where it was left alone. */
  given: Pick<Partial<MediaEntry>, "review" | "privateNote">;
  conflict: boolean;
  acknowledge: (record: MediaRecord) => void;
  clear: () => void;
  props: Pick<ComponentProps<typeof ReviewField>, "value" | "onChange" | "hint" | "note">;
} {
  /** What was typed, and the item whose own text that started from. */
  const [written, setWritten] = useState<{
    text: string;
    from: string | undefined;
    base: string | undefined;
  }>();
  const there = updating?.data[field];
  const text = written?.text.trim() || undefined;
  /** Written before the item was found, so its own text was never shown here. */
  const beside = !!there && !!text && written?.from !== updating?.id;
  // A text that was shown can be cleared; one that wasn't stays.
  const counts = written && (text || (updating && written.from === updating.id));
  return {
    given: counts ? { [field]: beside ? `${there}\n\n${text}` : text } : {},
    conflict:
      !!written && written.from === updating?.id && written.base !== there && text !== there,
    acknowledge: (record) => {
      if (written?.from === record.id) setWritten({ ...written, base: record.data[field] });
    },
    clear: () => setWritten(undefined),
    props: {
      note: field === "privateNote",
      value: written?.text ?? there ?? "",
      onChange: (event) => {
        const { value } = event.target;
        setWritten((before) => ({
          text: value,
          from: before ? before.from : updating?.id,
          base: before ? before.base : there,
        }));
      },
      hint: beside
        ? `Added after the ${field === "review" ? "review" : "note"} that is there.`
        : undefined,
    },
  };
}
function ReviewField({
  hint,
  note = false,
  ...props
}: {
  hint?: string | undefined;
  /** The note that is for the person alone, in place of the review. */
  note?: boolean;
} & Omit<ComponentProps<typeof Textarea>, "id">) {
  const id = useId();
  return (
    <div className="media-field">
      <Label htmlFor={id}>
        {note ? (
          <>
            <Lock size={14} aria-hidden="true" /> Private note
          </>
        ) : (
          "Review"
        )}
      </Label>
      <Textarea
        id={id}
        name={note ? "privateNote" : "review"}
        rows={note ? 2 : 3}
        maxLength={20000}
        aria-describedby={hint ? `${id}-hint` : undefined}
        {...props}
      />
      {hint && (
        <p id={`${id}-hint`} className="media-small">
          {hint}
        </p>
      )}
    </div>
  );
}

/** What adding came to: a new item, a change to one that was there, or nothing that was new. */
export type AddOutcome = "added" | "updated" | "unchanged";
/** Adding asks for a name; everything else has an answer already or can wait. */
export function AddDialog({
  initialKind,
  initialTitle = "",
  initialStatus = "want",
  list,
  onClose,
  onSave,
  onSaved,
  onUse,
}: {
  initialKind: MediaKind;
  initialTitle?: string;
  initialStatus?: MediaStatus;
  /** The list that it goes on as well. */
  list?: MediaList | undefined;
  onClose: () => void;
  /** After each save. `more`: the form stays open for another one. */
  onSaved?: (record: MediaRecord, how: AddOutcome, more: boolean) => void | Promise<void>;
  /** For a list: takes the item that is on the shelf as it is. */
  onUse?: ((record: MediaRecord) => void | Promise<void>) | undefined;
  /** The same attempt is passed again when a save is retried, so nothing is added twice. */
  onSave: (entry: MediaEntry, attempt: object) => Promise<MediaRecord>;
}) {
  const { records, changeWithUndo } = useMediaApp();
  const addition = useListAddition();
  const [using, setUsing] = useState(false);
  // A retry must only repeat the list write. The shelf already has the new title,
  // rating and notes, or the existing entry the person chose.
  const [retry, setRetry] = useState<{
    record: MediaRecord;
    how: AddOutcome;
    more: boolean;
    existing: boolean;
    stopped?: string;
  }>();
  const check = (save: () => void) => {
    if (list) void addition.choose(list, save);
    else save();
  };
  const id = useId();
  const [title, setTitle] = useState(initialTitle);
  const [kind, setKind] = useState<MediaKind>(initialKind);
  const [status, setStatus] = useState<MediaStatus>(initialStatus);
  const [rating, setRating] = useState<number>();
  /** The creator and year typed so far, which tell works of the same name apart. */
  const [facts, setFacts] = useState<WorkFacts>({});
  const [added, setAdded] = useState("");
  const [more, setMore] = useState(false);
  /** The page of the book that was looked up. */
  const [origin, setOrigin] = useState<string>();
  /** How many pages or episodes there are: asked beside the place reached, or with the details. */
  const [total, setTotal] = useState("");
  const unit = progressUnitFor(kind);
  const cover = useFoundCover();
  const attempt = useRef({});
  const formElement = useRef<HTMLFormElement>(null);
  const titleField = useRef<HTMLInputElement>(null);
  const [round, setRound] = useState(0);
  useEffect(() => {
    if (round) titleField.current?.focus();
  }, [round]);
  const find = useMemo(() => workFinder(records), [records]);
  const already = find(title, shelfKind(kind), facts);
  const updating = already && isOpen(already.data) ? already : undefined;
  const suggest = useMemo(() => titleSuggester(records, shelfKind(kind)), [records, kind]);
  const readFacts = () => {
    const form = formElement.current;
    if (!form) return;
    const { text, number } = formReader(form);
    const year = number("year");
    // Not while it is still being typed.
    setFacts({ creator: text("creator"), year: year && year >= 1000 ? year : undefined });
  };
  const review = useWritten("review", updating);
  const note = useWritten("privateNote", updating);
  const reviewField = (saving: boolean) => <ReviewField disabled={saving} {...review.props} />;
  const length = unit && (
    <LengthField kind={kind} value={total} onChange={(event) => setTotal(event.target.value)} />
  );
  function finish(how: AddOutcome, more: boolean) {
    if (!more) return onClose();
    setAdded(
      how === "unchanged"
        ? `${title.trim()} is on your shelf already.`
        : `${how === "updated" ? "Updated" : "Added"} ${title.trim()}.`,
    );
    setTitle("");
    setRating(undefined);
    setFacts({});
    review.clear();
    note.clear();
    setOrigin(undefined);
    setTotal("");
    setRound((value) => value + 1);
    formElement.current?.reset();
  }
  const beforeSave = { check, checking: addition.checking || using, notice: addition.notice };
  if (list && retry) {
    return (
      <FormDialog
        key="retry"
        title="Saved to your shelf"
        description={
          retry.stopped
            ? `${retry.stopped} “${retry.record.data.title}” wasn't added to “${list.data.title}”.`
            : `Couldn't confirm that “${retry.record.data.title}” was added to “${list.data.title}”. Try again to put it on the list.`
        }
        review={beforeSave}
        save="Try again"
        onClose={onClose}
        onSubmit={async () => {
          if (retry.existing) await onUse?.(retry.record);
          else await onSaved?.(retry.record, retry.how, retry.more);
          setRetry(undefined);
          finish(retry.how, retry.more);
        }}
      >
        {() => null}
      </FormDialog>
    );
  }
  return (
    <FormDialog
      title={list ? `Add to '${list.data.title}'` : "Add to your shelf"}
      {...(list ? { description: "It goes on your shelf as well." } : {})}
      review={beforeSave}
      save="Add"
      changed={rating !== undefined || (!!title.trim() && (!!list || title !== initialTitle))}
      formRef={formElement}
      onClose={onClose}
      extra={(disabled) => (
        <Button type="submit" variant="outline" value="another" disabled={disabled}>
          Add another
        </Button>
      )}
      onSubmit={async (form, submitter) => {
        const { text, number } = formReader(form);
        const counts = {
          season: number("season"),
          progress: number("progress"),
          progressTotal: number("progressTotal"),
        };
        const counted = Object.values(counts).some((value) => value !== undefined);
        const today = localMediaDate();
        const started = text("started");
        const finished = status === "finished" ? text("finished") : undefined;
        const typed: Partial<MediaEntry> = {
          creator: text("creator"),
          year: number("year"),
          started: started ?? (status === "in-progress" ? today : undefined),
          finished,
          rating: status === "want" ? undefined : rating,
          ...counts,
          progressUnit: counted ? unit : undefined,
        };
        const found = kind === "book" ? await cover.keep(title.trim()) : undefined;
        const given = Object.fromEntries(
          Object.entries({
            ...typed,
            cover: found,
            origin: kind === "book" ? origin : undefined,
          }).filter(([, value]) => value !== undefined),
        ) as Partial<MediaEntry>;
        // The same people, however they were typed.
        if (already?.data.creator) delete given.creator;
        let saved: MediaRecord | undefined;
        let how: AddOutcome = "added";
        if (updating) {
          const { data } = updating;
          // What is being read isn't put back on the list by the choice that the form opens with.
          const next = status === "want" ? data.status : status;
          if (data.origin) delete given.origin;
          if (data.started && !started) delete given.started;
          const patch: Partial<MediaEntry> = {
            // The place reached in one season says nothing about another.
            ...(data.season !== undefined && counts.season && counts.season !== data.season
              ? { progress: 0, progressTotal: undefined }
              : {}),
            ...given,
            ...review.given,
            ...note.given,
            status: next,
          };
          const entry = validateEntry({ ...data, ...patch }, data);
          how = Object.keys(entryPatch(data, entry)).length ? "updated" : "unchanged";
          if (how === "updated") {
            try {
              if (review.conflict || note.conflict) throw new MediaItemChanged(updating);
              await cover.saveWith(() => changeWithUndo(updating, patch, `Updated ${data.title}`));
            } catch (error) {
              if (error instanceof MediaItemChanged) {
                review.acknowledge(error.current);
                note.acknowledge(error.current);
              }
              throw error;
            }
          }
          saved = updating;
        } else {
          const entry = validateEntry(
            {
              title,
              kind,
              // The rest of what is known of it, so that both times stand together on the shelf.
              ...(already ? knownWork(already) : {}),
              ...given,
              ...review.given,
              ...note.given,
              status,
              source: "Manual",
            },
            {},
          );
          await cover.saveWith(async () => {
            saved = await onSave(entry, attempt.current);
          });
        }
        attempt.current = {};
        const more = submitter === "another";
        if (saved) {
          if (list && how !== "unchanged") {
            const stopped = await addition.recheck(list);
            if (stopped) {
              setRetry({ record: saved, how, more, existing: false, stopped });
              return;
            }
          }
          try {
            await onSaved?.(saved, how, more);
          } catch (error) {
            if (!list) throw error;
            setRetry({ record: saved, how, more, existing: false });
            return;
          }
        }
        finish(how, more);
      }}
    >
      {(saving) => (
        <>
          <Field
            label="Title"
            name="title"
            ref={titleField}
            autoFocus
            required
            maxLength={500}
            autoComplete="off"
            enterKeyHint="done"
            value={title}
            readOnly={saving}
            onChange={(event) => setTitle(event.target.value)}
            list={`${id}-titles`}
          />
          <datalist id={`${id}-titles`}>
            {suggest(title).map((name) => (
              <option key={name} value={name} />
            ))}
          </datalist>
          {/* While it is being saved, the item that is found is the one being added. */}
          {already && !saving ? (
            <div className="media-small" role="status">
              Already on your shelf:{" "}
              <Link href={itemHref(already)} onClick={onClose}>
                {already.data.title}
              </Link>
              {updating
                ? `, ${[
                    statusLabel(already.data.status, already.data.kind).toLocaleLowerCase(),
                    progressWords(already.data),
                  ]
                    .filter(Boolean)
                    .join(", ")}. This updates it.`
                : ". Adding it again logs it another time."}
              {onUse && !updating && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="media-use"
                  onClick={() =>
                    check(async () => {
                      setUsing(true);
                      try {
                        await onUse(already);
                        onClose();
                      } catch {
                        setRetry({
                          record: already,
                          how: "unchanged",
                          more: false,
                          existing: true,
                        });
                      } finally {
                        setUsing(false);
                      }
                    })
                  }
                >
                  Put that one on the list
                </Button>
              )}
            </div>
          ) : (
            added && (
              <p className="media-small" role="status">
                {added}
              </p>
            )
          )}
          <KindChoices
            value={kind}
            disabled={saving}
            onChange={(next) => {
              if (progressUnitFor(next) !== unit) setTotal("");
              setKind(next);
            }}
          />
          {kind === "book" && (
            <BookLookup
              key={round}
              cover={cover}
              disabled={saving}
              words={() => ({
                title,
                author:
                  (formElement.current && formReader(formElement.current).text("creator")) ?? "",
              })}
              onChoose={(book) => {
                setTitle(book.title);
                setOrigin(book.address);
                setMore(true);
                // What a match doesn't know stays as it was typed.
                if (book.creator) fillField(formElement.current, "creator", book.creator);
                if (book.year) fillField(formElement.current, "year", book.year);
                if (book.pages) setTotal(String(book.pages));
                readFacts();
              }}
            />
          )}
          <Choices
            legend="Where are you with it?"
            value={status}
            disabled={saving}
            onChange={setStatus}
            options={STATUSES.map((value) => ({ value, label: statusLabel(value, kind) }))}
          />
          {status === "finished" && (
            <div className="media-field-pair">
              <Field
                label="Finished on"
                name="finished"
                type="date"
                defaultValue={localMediaDate()}
                max={localMediaDate()}
              />
              <div className="media-field">
                <span className="media-field-label" aria-hidden="true">
                  Rating
                </span>
                <StarInput label="Rating" value={rating} disabled={saving} onChange={setRating} />
              </div>
            </div>
          )}
          {status === "finished" && reviewField(saving)}
          {status === "in-progress" && unit && (
            <div className="media-field-pair">
              {kind === "tv" && (
                <Field
                  label="Season"
                  name="season"
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={9999}
                />
              )}
              <Field
                label={kind === "book" ? "Page you're on" : "Last episode watched"}
                name="progress"
                type="number"
                inputMode="numeric"
                min={0}
                max={999999}
              />
              {length}
            </div>
          )}
          <details
            className="media-more-fields"
            open={more}
            onToggle={(event) => setMore(event.currentTarget.open)}
          >
            <summary>More details</summary>
            <div className="media-form">
              <WorkFields kind={kind} onChange={readFacts} />
              {status !== "in-progress" && length}
              {status !== "want" && (
                <Field
                  key={round}
                  label="Started on"
                  name="started"
                  type="date"
                  max={localMediaDate()}
                />
              )}
              {status !== "finished" && reviewField(saving)}
              <ReviewField disabled={saving} {...note.props} />
            </div>
          </details>
        </>
      )}
    </FormDialog>
  );
}

/**
 * Finishing something: today, unless told otherwise, and how it was. With `onAgain`, it is another
 * time through something that was finished before, which gets an entry of its own.
 */
export function FinishDialog({
  record,
  onClose,
  onAgain,
}: {
  record: MediaRecord;
  onClose: () => void;
  onAgain?: ((entry: MediaEntry, attempt: object) => Promise<void>) | undefined;
}) {
  const { changeWithUndo } = useMediaApp();
  const { original, submit } = useItemForm(record);
  const data = onAgain ? againEntry(record) : original;
  const attempt = useRef({});
  const [rating, setRating] = useState(data.rating);
  const today = localMediaDate();
  const patch = statusPatch(data, "finished", today);
  return (
    <FormDialog
      title={onAgain ? `Watched ${data.title} again` : `Finished ${data.title}`}
      {...(onAgain
        ? { description: "This adds another time. What you wrote before stays as it is." }
        : {})}
      save="Save"
      changed={rating !== data.rating}
      onClose={onClose}
      onSubmit={async (form) => {
        const { text } = formReader(form);
        const next = { ...patch, finished: text("finished"), rating, review: text("review") };
        const entry = validateEntry({ ...data, ...next });
        if (onAgain) await onAgain(entry, attempt.current);
        else
          await submit(next, (fields) => changeWithUndo(record, fields, `Finished ${data.title}`));
        onClose();
      }}
    >
      {(saving) => (
        <>
          <div className="media-field">
            <span className="media-field-label" aria-hidden="true">
              How was it?
            </span>
            <StarInput label="Rating" value={rating} disabled={saving} onChange={setRating} />
          </div>
          <Field
            label="Finished on"
            name="finished"
            type="date"
            defaultValue={patch.finished}
            min={data.started}
            // Not in the future, unless it was started there (such as in another time zone).
            max={data.started && data.started > today ? data.started : today}
          />
          <ReviewField disabled={saving} defaultValue={data.review} />
        </>
      )}
    </FormDialog>
  );
}

/** The facts of the work itself. What the person thinks of it is changed in place on its page. */
export function DetailsDialog({ record, onClose }: { record: MediaRecord; onClose: () => void }) {
  const { change } = useMediaApp();
  const { original: data, submit } = useItemForm(record);
  const [kind, setKind] = useState(data.kind);
  const [origin, setOrigin] = useState<string>();
  const cover = useFoundCover();
  const formElement = useRef<HTMLFormElement>(null);
  return (
    <FormDialog
      title="Edit details"
      formRef={formElement}
      changed={origin !== undefined}
      {...(record.url
        ? {}
        : {
            description:
              "This came from an import. Your changes are saved as your own entry and the import stays as it is.",
          })}
      save="Save"
      onClose={onClose}
      onSubmit={async (form) => {
        const { text, number } = formReader(form);
        const unit = progressUnitFor(kind);
        const sameUnit = unit === progressUnitFor(data.kind);
        const counts = {
          progress: sameUnit ? data.progress : undefined,
          progressTotal: number("progressTotal"),
          season: number("season"),
        };
        const next: Partial<MediaEntry> = {
          title: text("title") ?? "",
          kind,
          creator: text("creator"),
          year: number("year"),
          repeatCount: number("repeatCount") || undefined,
          // Pages and episodes are different counts, so a new kind starts without one.
          ...(unit || !sameUnit
            ? {
                ...counts,
                progressUnit: Object.values(counts).some((value) => value !== undefined)
                  ? unit
                  : undefined,
              }
            : {}),
        };
        validateEntry({ ...data, ...next }, data);
        if (kind === "book" && !data.cover) {
          const found = await cover.keep(next.title ?? "");
          if (found) next.cover = found;
        }
        // Where it was imported from stays; a book typed in here gets the page it was found on.
        if (kind === "book" && origin && record.url && !data.origin) next.origin = origin;
        await submit(next, (fields) => cover.saveWith(() => change(record, fields)));
        onClose();
      }}
    >
      {(saving) => (
        <>
          <Field
            label="Title"
            name="title"
            required
            maxLength={500}
            defaultValue={data.title}
            readOnly={saving}
          />
          <KindChoices value={kind} disabled={saving} onChange={setKind} />
          {kind === "book" && (
            <BookLookup
              cover={data.cover ? undefined : cover}
              disabled={saving}
              words={() => {
                const text = formElement.current && formReader(formElement.current).text;
                return { title: text?.("title") ?? "", author: text?.("creator") ?? "" };
              }}
              onChoose={(book) => {
                setOrigin(book.address);
                fillField(formElement.current, "title", book.title);
                if (book.creator) fillField(formElement.current, "creator", book.creator);
                if (book.year) fillField(formElement.current, "year", book.year);
                if (book.pages) fillField(formElement.current, "progressTotal", book.pages);
              }}
            />
          )}
          <WorkFields kind={kind} data={data} />
          <CountFields kind={kind} data={data} />
          <Field
            label="Times finished before"
            name="repeatCount"
            type="number"
            inputMode="numeric"
            min={0}
            defaultValue={data.repeatCount || undefined}
            hint="Leave empty if this is the first time."
          />
        </>
      )}
    </FormDialog>
  );
}
