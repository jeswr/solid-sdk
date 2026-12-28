// AUTHORED-BY Claude Opus 5.6
"use client";
import { type MediaRecord, STATUSES, validateEntry } from "@jeswr/solid-media-log";
import { Button, Label, Textarea } from "@jeswr/suite-ui";
import {
  ChevronLeft,
  ExternalLink,
  ImageIcon,
  ListPlus,
  Lock,
  Pencil,
  RotateCcw,
  Trash2,
} from "lucide-react";
import Link from "next/link";
import { type ReactNode, useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { formatDay } from "@/lib/dates";
import { AppHeading } from "@/shell/app-frame";
import { localDay } from "../lib/added";
import { itemHref, originLink } from "../lib/links";
import { listHref, listsWith } from "../lib/lists";
import {
  againLabel,
  type FinishedDates,
  finishedAgain,
  historyOf,
  KIND_LABELS,
  localMediaDate,
  shelfHref,
  sourceName,
  statusLabel,
  statusPatch,
} from "../lib/view";
import { useMediaApp } from "../state/media-context";
import { isUnsaved, type ReviewDrafts } from "../state/review-drafts";
import { MediaCover } from "./cover";
import { Choices, Field } from "./fields";
import { Progress } from "./progress";
import { StarInput, Stars } from "./stars";

/** Text that saves itself when the typing stops. The draft outlives this page. */
function Written({
  record,
  drafts,
  label,
  name,
  placeholder,
  hint,
  autoFocus = false,
}: {
  record: MediaRecord;
  drafts: ReviewDrafts;
  label: ReactNode;
  /** What it is called in a sentence. */
  name: string;
  placeholder?: string;
  hint?: string;
  autoFocus?: boolean;
}) {
  const { offline } = useMediaApp();
  const saved = record.data[drafts.field];
  const id = useId();
  useSyncExternalStore(drafts.subscribe, drafts.getSnapshot, drafts.getSnapshot);
  const draft = drafts.find(record);
  const latest = useRef(record);
  latest.current = record;
  useEffect(() => () => void drafts.leave(latest.current), [drafts]);
  return (
    <div className="media-field media-review">
      <Label htmlFor={id}>{label}</Label>
      <Textarea
        id={id}
        rows={4}
        maxLength={20000}
        value={draft?.text ?? saved ?? ""}
        placeholder={placeholder}
        autoFocus={autoFocus}
        aria-describedby={hint ? `${id}-hint` : undefined}
        onFocus={() => drafts.focus(record)}
        onChange={(event) => drafts.type(record, event.target.value)}
        onBlur={() => void drafts.leave(record)}
      />
      {hint && (
        <p id={`${id}-hint`} className="media-small">
          {hint}
        </p>
      )}
      {draft?.state === "conflict" ? (
        <div role="alert">
          <p className="media-form-error">
            This {name} was changed somewhere else. Your version is above and has not been saved.
          </p>
          <p className="media-small">The other one:</p>
          <blockquote className="media-other-review">{saved || `No ${name}`}</blockquote>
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
          <p className="media-form-error">Couldn't save your {name}. It is still here.</p>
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
/** For the person alone. It is out of the way until there is one, or one is asked for. */
function PrivateNote({ record }: { record: MediaRecord }) {
  const { noteDrafts, offline } = useMediaApp();
  const [asked, setAsked] = useState(false);
  useSyncExternalStore(noteDrafts.subscribe, noteDrafts.getSnapshot, noteDrafts.getSnapshot);
  if (!asked && !record.data.privateNote && !noteDrafts.find(record))
    return (
      <div>
        <Button variant="ghost" size="sm" disabled={offline} onClick={() => setAsked(true)}>
          <Lock size={16} aria-hidden="true" />
          Add a private note
        </Button>
      </div>
    );
  return (
    <div className="media-private">
      <Written
        record={record}
        drafts={noteDrafts}
        name="private note"
        label={
          <>
            <Lock size={14} aria-hidden="true" /> Private note
          </>
        }
        hint="Only for you. It stays out of your review, lists you copy and pictures you make."
        autoFocus={asked}
      />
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
  onAgain: () => void;
  onRemove: () => void;
}) {
  const {
    records,
    update,
    offline,
    storageUrl,
    allowed,
    allowCover,
    shelfAddress,
    lists,
    addToLists,
    drafts,
  } = useMediaApp();
  const on = listsWith(lists.lists, record, records);
  const { data } = record;
  const history = historyOf(records, record);
  const link = originLink(data.origin, storageUrl);
  const webCover = data.cover && !data.cover.startsWith(storageUrl) ? data.cover : undefined;
  const source = sourceName(data);
  return (
    <article className="media-item">
      <Link href={shelfAddress} className="media-back">
        <ChevronLeft className="suite-rtl-mirror" size={18} aria-hidden="true" />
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
          {[
            KIND_LABELS[data.kind],
            data.year,
            data.kind === "book" && data.progressTotal && `${data.progressTotal} pages`,
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
        <AppHeading>{data.title}</AppHeading>
        {data.creator && (
          <p className="media-item-creator">
            <Link href={shelfHref({ query: data.creator })} title={`Everything by ${data.creator}`}>
              {data.creator}
            </Link>
          </p>
        )}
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
        <Written
          key={record.id}
          record={record}
          drafts={drafts}
          label="Review"
          name="review"
          placeholder="What do you want to remember about it?"
        />
        <PrivateNote key={`${record.id} note`} record={record} />
        {data.status !== "want" && (
          <div className="media-field-pair">
            <DateField record={record} name="started" label="Started" />
            {data.status === "finished" && (
              <DateField record={record} name="finished" label="Finished" />
            )}
          </div>
        )}
        {(history.length > 1 ||
          !!data.repeatCount ||
          source ||
          link ||
          on.length > 0 ||
          data.added) && (
          <dl className="media-facts">
            {on.length > 0 && (
              <Fact name="On your lists">
                <ul>
                  {on.map(({ list, item }) => (
                    <li key={list.url}>
                      <Link href={listHref(list)}>{list.data.title}</Link>
                      {item.note && <span className="media-small">{item.note}</span>}
                    </li>
                  ))}
                </ul>
              </Fact>
            )}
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
            {data.added && <Fact name="Added">{formatDay(localDay(data.added))}</Fact>}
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
          {!lists.unsupported && (
            <Button variant="outline" disabled={offline} onClick={() => addToLists([record])}>
              <ListPlus size={16} aria-hidden="true" />
              Add to list
            </Button>
          )}
          <Button variant="outline" disabled={offline} onClick={onEdit}>
            <Pencil size={16} aria-hidden="true" />
            Edit details
          </Button>
          {data.status === "finished" && (
            <Button variant="outline" disabled={offline} onClick={onAgain}>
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
