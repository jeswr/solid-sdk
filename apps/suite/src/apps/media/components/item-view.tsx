// AUTHORED-BY Claude Opus 5.6
"use client";
import { type MediaEntry, type MediaRecord, STATUSES, validateEntry } from "@jeswr/solid-media-log";
import { Button, IconButton, Label, Textarea } from "@jeswr/suite-ui";
import {
  ChevronLeft,
  ExternalLink,
  ImageIcon,
  Minus,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
} from "lucide-react";
import Link from "next/link";
import { type ReactNode, useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { formatDay } from "@/lib/dates";
import { AppHeading } from "@/shell/app-frame";
import { itemHref, originLink } from "../lib/links";
import {
  againLabel,
  type FinishedDates,
  finishedAgain,
  historyOf,
  KIND_LABELS,
  localMediaDate,
  progressStep,
  progressUnitFor,
  sourceName,
  statusLabel,
  statusPatch,
} from "../lib/view";
import { useMediaApp } from "../state/media-context";
import { isUnsaved } from "../state/review-drafts";
import { MediaCover } from "./cover";
import { Choices, Field } from "./fields";
import { StarInput, Stars } from "./stars";

/** Text that saves itself when the typing stops. The draft outlives this page. */
function Review({ record }: { record: MediaRecord }) {
  const { drafts, offline } = useMediaApp();
  const id = useId();
  useSyncExternalStore(drafts.subscribe, drafts.getSnapshot, drafts.getSnapshot);
  const draft = drafts.find(record);
  const latest = useRef(record);
  latest.current = record;
  useEffect(() => () => void drafts.leave(latest.current), [drafts]);
  return (
    <div className="media-field media-review">
      <Label htmlFor={id}>Review and notes</Label>
      <Textarea
        id={id}
        rows={4}
        maxLength={20000}
        value={draft?.text ?? record.data.review ?? ""}
        placeholder="What do you want to remember about it?"
        onFocus={() => drafts.focus(record)}
        onChange={(event) => drafts.type(record, event.target.value)}
        onBlur={() => void drafts.leave(record)}
      />
      {draft?.state === "conflict" ? (
        <div role="alert">
          <p className="media-form-error">
            This review was changed somewhere else. Your version is above and has not been saved.
          </p>
          <p className="media-small">The other one:</p>
          <blockquote className="media-other-review">
            {record.data.review || "No review"}
          </blockquote>
          <div className="media-actions">
            <Button size="sm" disabled={offline} onClick={() => void drafts.keepMine(record)}>
              Keep mine
            </Button>
            <Button size="sm" variant="outline" onClick={() => drafts.take(record)}>
              Use the other one
            </Button>
          </div>
        </div>
      ) : draft?.state === "failed" || draft?.state === "gone" ? (
        <div role="alert" className="media-actions">
          <p className="media-form-error">Couldn't save your review. It is still here.</p>
          <Button
            size="sm"
            variant="outline"
            disabled={offline}
            onClick={() => void drafts.retry(record)}
          >
            Try again
          </Button>
        </div>
      ) : (
        <p className="media-small" role="status">
          {!draft || !isUnsaved(draft)
            ? ""
            : offline
              ? "Not saved while you're offline"
              : "Saving…"}
        </p>
      )}
    </div>
  );
}
/** Where someone is with it. Going back to finished brings back the dates it had. */
function Status({ record }: { record: MediaRecord }) {
  const { updateWithUndo, offline } = useMediaApp();
  const { data } = record;
  const dates = useRef<FinishedDates>(undefined);
  return (
    <Choices
      legend="Status"
      hideLegend
      settle
      value={data.status}
      disabled={offline}
      onChange={(status) => {
        if (data.status === "finished")
          dates.current = { started: data.started, finished: data.finished, given: data.started };
        const patch =
          status === "finished" && dates.current
            ? finishedAgain(data, dates.current)
            : statusPatch(data, status);
        if (dates.current && !data.started && patch.started) dates.current.given = patch.started;
        updateWithUndo(record, patch, `'${data.title}': ${statusLabel(status, data.kind)}`);
      }}
      options={STATUSES.map((value) => ({ value, label: statusLabel(value, data.kind) }))}
    />
  );
}
/** The page or episode reached: typed, or moved on by one tap. */
function Progress({ record }: { record: MediaRecord }) {
  const { update, offline } = useMediaApp();
  const { data } = record;
  const id = useId();
  const unit = progressUnitFor(data.kind);
  const [draft, setDraft] = useState<string>();
  const step = progressStep(data.kind);
  const current = data.progress ?? 0;
  const set = (progress: number) =>
    update(record, { progress: Math.max(0, progress), progressUnit: unit });
  const settle = () => {
    if (draft === undefined) return;
    setDraft(undefined);
    if (/^\d{1,6}$/.test(draft) && Number(draft) !== data.progress) set(Number(draft));
  };
  if (!unit) return null;
  return (
    <div className="media-progress">
      <Label htmlFor={id}>{unit === "page" ? "Page" : "Episode"}</Label>
      <IconButton
        variant="outline"
        label={unit === "page" ? "10 pages back" : "One episode back"}
        disabled={offline || !current}
        onClick={() => set(current - step)}
      >
        <Minus size={18} aria-hidden="true" />
      </IconButton>
      <input
        id={id}
        inputMode="numeric"
        pattern="[0-9]*"
        disabled={offline}
        value={draft ?? String(current)}
        onFocus={(event) => event.target.select()}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={settle}
        onKeyDown={(event) => event.key === "Enter" && settle()}
      />
      <IconButton
        variant="outline"
        label={unit === "page" ? "10 pages on" : "Next episode"}
        disabled={offline}
        onClick={() => set(current + step)}
      >
        <Plus size={18} aria-hidden="true" />
      </IconButton>
    </div>
  );
}
function DateField({
  record,
  name,
  label,
}: {
  record: MediaRecord;
  name: "started" | "finished";
  label: string;
}) {
  const { update, offline } = useMediaApp();
  const [error, setError] = useState("");
  const value = record.data[name] ?? "";
  const today = localMediaDate();
  return (
    <div>
      <Field
        key={value}
        label={label}
        type="date"
        defaultValue={value}
        disabled={offline}
        {...(name === "finished"
          ? { min: record.data.started, max: today }
          : { max: record.data.finished ?? today })}
        onBlur={(event) => {
          const day = event.target.value || undefined;
          if (day === record.data[name]) return setError("");
          if (day && day > today) return setError("Choose today or an earlier day");
          try {
            validateEntry({ ...record.data, [name]: day });
          } catch (cause) {
            return setError((cause as Error).message);
          }
          setError("");
          update(record, { [name]: day });
        }}
      />
      {error && (
        <p role="alert" className="media-form-error">
          {error}
        </p>
      )}
    </div>
  );
}
function Fact({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div>
      <dt>{name}</dt>
      <dd>{children}</dd>
    </div>
  );
}

export function ItemView({
  record,
  onEdit,
  onCover,
  onAgain,
  onRemove,
}: {
  record: MediaRecord;
  onEdit: () => void;
  onCover: () => void;
  onAgain: (entry: MediaEntry) => void;
  onRemove: () => void;
}) {
  const { records, update, offline, storageUrl, allowed, allowCover, shelfAddress } = useMediaApp();
  const { data } = record;
  const history = historyOf(records, record);
  const link = originLink(data.origin, storageUrl);
  const webCover = data.cover && !data.cover.startsWith(storageUrl) ? data.cover : undefined;
  const source = sourceName(data);
  return (
    <article className="media-item">
      <Link href={shelfAddress} className="media-back">
        <ChevronLeft size={18} aria-hidden="true" />
        Back to your shelf
      </Link>
      <div className="media-item-cover">
        <MediaCover data={data} />
        <div className="media-item-cover-actions">
          {webCover && !allowed.has(webCover) && (
            <Button variant="outline" onClick={() => allowCover(webCover)}>
              Load cover from {new URL(webCover).hostname}
            </Button>
          )}
          <Button variant="ghost" size="sm" disabled={offline} onClick={onCover}>
            <ImageIcon size={16} aria-hidden="true" />
            Change cover
          </Button>
        </div>
      </div>
      <header className="media-item-head">
        <p className="media-small">
          {[KIND_LABELS[data.kind], data.year].filter(Boolean).join(" · ")}
        </p>
        <AppHeading>{data.title}</AppHeading>
        {data.creator && <p className="media-item-creator">{data.creator}</p>}
      </header>
      <div className="media-item-body">
        <Status record={record} />
        {data.status === "in-progress" && <Progress record={record} />}
        {data.status !== "want" && (
          <div className="media-item-rating">
            <StarInput
              label={`Your rating of ${data.title}`}
              value={data.rating}
              disabled={offline}
              onChange={(rating) => update(record, { rating })}
            />
          </div>
        )}
        <Review key={record.id} record={record} />
        {data.status !== "want" && (
          <div className="media-field-pair">
            <DateField record={record} name="started" label="Started" />
            {data.status === "finished" && (
              <DateField record={record} name="finished" label="Finished" />
            )}
          </div>
        )}
        {(history.length > 1 || !!data.repeatCount || source || link) && (
          <dl className="media-facts">
            {!!data.repeatCount && (
              <Fact name="Before this">
                Finished {data.repeatCount === 1 ? "once" : `${data.repeatCount} times`} already
              </Fact>
            )}
            {history.length > 1 && (
              <Fact name="History">
                <ul>
                  {history.map((item) => (
                    <li key={item.id}>
                      {item.id === record.id ? (
                        <span>This one</span>
                      ) : (
                        <Link href={itemHref(item)}>
                          {statusLabel(item.data.status, item.data.kind)}
                        </Link>
                      )}
                      {(item.data.finished ?? item.data.started) && (
                        <span className="media-small">
                          {formatDay((item.data.finished ?? item.data.started) as string)}
                        </span>
                      )}
                      {item.data.rating !== undefined && <Stars rating={item.data.rating} />}
                    </li>
                  ))}
                </ul>
              </Fact>
            )}
            {(source || link) && (
              <Fact name="From">
                {link ? (
                  <a href={link.href} target="_blank" rel="noopener noreferrer">
                    {source ?? link.name}
                    <ExternalLink size={14} aria-hidden="true" />
                    <span className="sr-only">(opens in a new tab)</span>
                  </a>
                ) : (
                  source
                )}
              </Fact>
            )}
          </dl>
        )}
        <div className="media-item-actions">
          <Button variant="outline" disabled={offline} onClick={onEdit}>
            <Pencil size={16} aria-hidden="true" />
            Edit details
          </Button>
          {data.status === "finished" && (
            <Button
              variant="outline"
              disabled={offline}
              onClick={() =>
                onAgain({
                  title: data.title,
                  kind: data.kind,
                  creator: data.creator,
                  year: data.year,
                  cover: data.cover,
                  source: "Manual",
                  ...statusPatch(
                    { title: data.title, kind: data.kind, status: "want" },
                    "in-progress",
                  ),
                  status: "in-progress",
                })
              }
            >
              <RotateCcw size={16} aria-hidden="true" />
              {againLabel(data.kind)}
            </Button>
          )}
          {record.url ? (
            <Button variant="ghost" disabled={offline} onClick={onRemove} className="media-delete">
              <Trash2 size={16} aria-hidden="true" />
              Delete
            </Button>
          ) : (
            record.data.origin && (
              <p className="media-small">
                This belongs to an import, so it can only be deleted where it was imported.
              </p>
            )
          )}
        </div>
        {record.unconfirmed && (
          <p role="status" className="media-small">
            Saved, but your pod hasn't confirmed it yet.
          </p>
        )}
      </div>
    </article>
  );
}
