// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  type MediaEntry,
  type MediaKind,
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
import Link from "next/link";
import { type ReactNode, type Ref, useId, useRef, useState } from "react";
import { useBackLayer } from "@/shell/lib/back-layer";
import { itemHref } from "../lib/links";
import {
  againEntry,
  localMediaDate,
  progressUnitFor,
  shelfKind,
  statusLabel,
  statusPatch,
} from "../lib/view";
import { useMediaApp } from "../state/media-context";
import { BookLookup, useFoundCover } from "./book-lookup";
import {
  Choices,
  Field,
  fillField,
  formReader,
  KindChoices,
  saveError,
  WorkFields,
} from "./fields";
import { StarInput } from "./stars";

/**
 * The frame that Media's forms share. It stays open, with what was typed, until the save worked, and
 * asks before a tap outside, Escape or Back throws that away.
 */
function FormDialog({
  title,
  description,
  save,
  onClose,
  onSubmit,
  extra,
  changed = false,
  formRef,
  children,
}: {
  title: string;
  description?: string;
  save: string;
  onClose: () => void;
  onSubmit: (form: HTMLFormElement, submitter: string) => Promise<void>;
  extra?: ReactNode;
  /** Something was entered that is not a field of the form, such as a rating. */
  changed?: boolean;
  formRef?: Ref<HTMLFormElement>;
  children: (saving: boolean) => ReactNode;
}) {
  const { offline } = useMediaApp();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [typed, setTyped] = useState(false);
  const [asking, setAsking] = useState(false);
  const leave = () => {
    if (saving) return;
    if (typed || changed) setAsking(true);
    else onClose();
  };
  useBackLayer(true, leave);
  useBackLayer(asking, () => setAsking(false));
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (open) return;
        if (asking) setAsking(false);
        else leave();
      }}
    >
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
          onInput={() => setTyped(true)}
          onSubmit={async (event) => {
            event.preventDefault();
            if (saving || offline) return;
            const submitter = (event.nativeEvent as SubmitEvent).submitter;
            setError("");
            setSaving(true);
            try {
              await onSubmit(event.currentTarget, submitter?.getAttribute("value") ?? "");
              setTyped(false);
            } catch (cause) {
              setError(saveError(cause));
            } finally {
              setSaving(false);
            }
          }}
        >
          {children(saving)}
          {error && (
            <p role="alert" className="media-form-error">
              {error}
            </p>
          )}
          {offline && <p role="status">You're offline. Reconnect to save this.</p>}
          {asking && (
            <div role="alert" className="media-dialog-actions media-dialog-ask">
              <p>Discard what you entered?</p>
              <Button variant="destructive" onClick={onClose}>
                Discard
              </Button>
              <Button variant="outline" autoFocus onClick={() => setAsking(false)}>
                Keep editing
              </Button>
            </div>
          )}
          <div className="media-dialog-actions" hidden={asking}>
            {/* First in the document so that Enter in any field uses it. */}
            <Button type="submit" value="save" disabled={offline || saving || asking}>
              {saving ? "Saving…" : save}
            </Button>
            {extra}
            <Button variant="ghost" onClick={onClose} disabled={saving}>
              Cancel
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
function ReviewField({
  disabled,
  defaultValue,
}: {
  disabled: boolean;
  defaultValue?: string | undefined;
}) {
  const id = useId();
  return (
    <div className="media-field">
      <Label htmlFor={id}>Review and notes</Label>
      <Textarea
        id={id}
        name="review"
        rows={3}
        maxLength={20000}
        disabled={disabled}
        defaultValue={defaultValue}
      />
    </div>
  );
}

/** Adding asks for a name; everything else has an answer already or can wait. */
export function AddDialog({
  initialKind,
  initialTitle = "",
  onClose,
  onSave,
}: {
  initialKind: MediaKind;
  initialTitle?: string;
  onClose: () => void;
  /** The same attempt is passed again when a save is retried, so nothing is added twice. */
  onSave: (entry: MediaEntry, attempt: object) => Promise<void>;
}) {
  const { records } = useMediaApp();
  const [title, setTitle] = useState(initialTitle);
  const [kind, setKind] = useState<MediaKind>(initialKind);
  const [status, setStatus] = useState<MediaStatus>("want");
  const [rating, setRating] = useState<number>();
  const [added, setAdded] = useState("");
  const [more, setMore] = useState(false);
  /** The page of the book that was looked up. */
  const [origin, setOrigin] = useState<string>();
  const cover = useFoundCover();
  const attempt = useRef({});
  const formElement = useRef<HTMLFormElement>(null);
  const titleField = useRef<HTMLInputElement>(null);
  const [round, setRound] = useState(0);
  const already = title.trim()
    ? records.find(
        ({ data }) =>
          shelfKind(data.kind) === kind &&
          data.title.localeCompare(title.trim(), undefined, { sensitivity: "base" }) === 0,
      )
    : undefined;
  return (
    <FormDialog
      title="Add to your shelf"
      save="Add"
      changed={rating !== undefined || (!!title.trim() && title !== initialTitle)}
      formRef={formElement}
      onClose={onClose}
      extra={
        <Button type="submit" variant="outline" value="another">
          Add another
        </Button>
      }
      onSubmit={async (form, submitter) => {
        const { text, number } = formReader(form);
        const today = localMediaDate();
        const started = text("started");
        const finished = status === "finished" ? text("finished") : undefined;
        await onSave(
          validateEntry({
            title,
            kind,
            status,
            creator: text("creator"),
            year: number("year"),
            started: started ?? (status === "in-progress" ? today : undefined),
            finished,
            rating: status === "want" ? undefined : rating,
            review: text("review"),
            progress: number("progress"),
            progressUnit: number("progress") === undefined ? undefined : progressUnitFor(kind),
            cover: kind === "book" ? await cover.keep(title.trim()) : undefined,
            origin: kind === "book" ? origin : undefined,
            source: "Manual",
          }),
          attempt.current,
        );
        cover.done();
        attempt.current = {};
        if (submitter !== "another") return onClose();
        setAdded(title.trim());
        setTitle("");
        setRating(undefined);
        setOrigin(undefined);
        setRound((value) => value + 1);
        form.reset();
        titleField.current?.focus();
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
          />
          {already ? (
            <p className="media-small" role="status">
              Already on your shelf:{" "}
              <Link href={itemHref(already)} onClick={onClose}>
                {already.data.title}
              </Link>
              . Adding it again logs it another time.
            </p>
          ) : (
            added && (
              <p className="media-small" role="status">
                Added {added}.
              </p>
            )
          )}
          <KindChoices value={kind} disabled={saving} onChange={setKind} />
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
                fillField(formElement.current, "creator", book.creator ?? "");
                fillField(formElement.current, "year", book.year ?? "");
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
          {status === "in-progress" && progressUnitFor(kind) && (
            <Field
              label={kind === "book" ? "Page you're on" : "Last episode watched"}
              name="progress"
              type="number"
              inputMode="numeric"
              min={0}
            />
          )}
          <details
            className="media-more-fields"
            open={more}
            onToggle={(event) => setMore(event.currentTarget.open)}
          >
            <summary>More details</summary>
            <div className="media-form">
              <WorkFields kind={kind} />
              {status !== "want" && (
                <Field label="Started on" name="started" type="date" max={localMediaDate()} />
              )}
              <ReviewField disabled={saving} />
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
  const { change } = useMediaApp();
  const data = onAgain ? againEntry(record) : record.data;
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
        else await change(record, next);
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
  const { data } = record;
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
        const next: Partial<MediaEntry> = {
          title: text("title") ?? "",
          kind,
          creator: text("creator"),
          year: number("year"),
          repeatCount: number("repeatCount") || undefined,
          // Pages and episodes are different counts, so a new kind starts without one.
          ...(progressUnitFor(kind) === progressUnitFor(data.kind)
            ? {}
            : { progress: undefined, progressUnit: undefined }),
        };
        validateEntry({ ...data, ...next });
        if (kind === "book" && !data.cover) {
          const found = await cover.keep(next.title ?? "");
          if (found) next.cover = found;
        }
        // Where it was imported from stays; a book typed in here gets the page it was found on.
        if (kind === "book" && origin && record.url && !data.origin) next.origin = origin;
        await change(record, next);
        cover.done();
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
              }}
            />
          )}
          <WorkFields kind={kind} data={data} />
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
