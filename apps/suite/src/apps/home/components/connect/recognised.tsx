// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  type ExportDetection,
  type ExportMatch,
  exportGuideFor,
  type OtherApp,
  type UnknownReason,
} from "@jeswr/pod-connectors";
import Link from "next/link";
import { type Ref, useId, useState } from "react";
import { appLinkFor } from "../../lib/connect/app-links";
import { type ConnectorEntry, destinationsFor } from "../../lib/connect/catalogue";
import { listCopy, sizeCopy } from "../../lib/connect/copy";
import { entries } from "./config";
import type { FileCheck } from "./use-file-check";

const fileServices = entries.filter(({ acceptsFile }) => acceptsFile);
const entryOf = (id: string) =>
  fileServices.find((entry) => entry.id === id) as ConnectorEntry | undefined;

const ELSEWHERE: Readonly<Record<OtherApp, { what: string; href: string; label: string }>> = {
  contacts: { what: "contacts", href: "/contacts/import", label: "Contacts" },
  calendar: { what: "a calendar", href: "/calendar", label: "Calendar" },
  mail: { what: "email", href: "/mail/import", label: "Mail" },
  bookmarks: { what: "bookmarks from a web browser", href: "/bookmarks", label: "Bookmarks" },
  photos: { what: "photos", href: "/photos/import", label: "Photos" },
};

const PROBLEMS: Readonly<Record<UnknownReason, string>> = {
  empty: "This file is empty. Download it from the service again, then add the new one.",
  "archive-damaged":
    "This ZIP file is damaged, or it didn't finish downloading. Download it again, then add the new one.",
  "archive-locked":
    "This ZIP file has a password. Open it on your device first, then add the files inside it.",
  "archive-unrecognised": "We didn't find anything we know in this ZIP file.",
  compressed:
    "This kind of compressed file can't be opened here. Open it on your device first, then add the files inside it.",
  spreadsheet:
    "This is a spreadsheet, which can't be read here. If it is a bank statement or a list, save it as CSV and add that instead.",
  document:
    "This is a PDF or a document, which can't be read here. Look for a CSV, JSON or ZIP download from the same service.",
  unrecognised: "We don't recognise this file.",
};
/** Reasons where naming the service could still help. */
const CAN_STILL_CHOOSE: readonly UnknownReason[] = ["archive-unrecognised", "unrecognised"];

/** Where a service's data goes, for one sentence. */
export function placesFor(id: string): string {
  const app = appLinkFor(id);
  if (app) return app.label;
  return listCopy([
    ...new Set(destinationsFor(id).map(({ label }) => label.split(" › ", 1)[0] as string)),
  ]);
}

export interface RecognisedProps {
  check: FileCheck;
  headingRef?: Ref<HTMLHeadingElement>;
  /** The service whose page this is, when there is one. */
  current?: string;
  disabled?: boolean;
  onAdd: (file: File, match: ExportMatch) => void;
  onCancel: () => void;
}

/** What a chosen file is, what adding it does, and a way to say it is something else. */
export function Recognised(props: RecognisedProps) {
  const { check, headingRef, onCancel } = props;
  if (check.state === "none") return null;
  if (check.state === "checking")
    return (
      <div className="hm-connect-result" role="status">
        <p>Looking at {check.file.name}…</p>
      </div>
    );
  if (check.state !== "checked")
    return (
      <div className="hm-connect-result">
        <h2 ref={headingRef} tabIndex={-1}>
          {check.state === "several" ? "Add one file at a time" : "We couldn't open this file"}
        </h2>
        <p>
          {check.state === "several"
            ? "Choose the first file. You can add the next one straight after."
            : "It may have been moved or it may be a folder. Choose the file again."}
        </p>
        <button type="button" className="hm-connect-button hm-connect-secondary" onClick={onCancel}>
          Close
        </button>
      </div>
    );
  return <Checked {...props} key={check.file.name} file={check.file} detection={check.detection} />;
}

function Checked({
  file,
  detection,
  headingRef,
  current,
  disabled = false,
  onAdd,
  onCancel,
}: Omit<RecognisedProps, "check"> & { file: File; detection: ExportDetection }) {
  const matches =
    detection.kind === "recognised"
      ? [detection.match]
      : detection.kind === "choose"
        ? detection.matches
        : [];
  const [match, setMatch] = useState<ExportMatch | undefined>(
    detection.kind === "recognised" ? detection.match : undefined,
  );
  const [correcting, setCorrecting] = useState(false);
  const entry = match && entryOf(match.adapterId);
  const guide = entry && exportGuideFor(entry.id);
  const other = detection.kind === "elsewhere" ? ELSEWHERE[detection.app] : undefined;
  const chosenByHand = !!match && !matches.includes(match);
  const heading = other
    ? `This looks like ${other.what}`
    : entry && guide && !chosenByHand
      ? `This looks like ${guide.recognisedAs}`
      : entry
        ? `Add this as ${entry.name}`
        : detection.kind === "choose"
          ? "This file has more than one thing in it"
          : detection.kind === "unknown" && !CAN_STILL_CHOOSE.includes(detection.reason)
            ? "This file can't be added"
            : "Where is this file from?";
  const canChoose =
    detection.kind !== "elsewhere" &&
    (detection.kind !== "unknown" || CAN_STILL_CHOOSE.includes(detection.reason));
  const choosing = canChoose && (correcting || (!match && detection.kind === "unknown"));
  return (
    <div className="hm-connect-result hm-connect-recognised">
      <h2 ref={headingRef} tabIndex={-1}>
        {heading}
      </h2>
      <p className="hm-connect-filename">
        {file.name} <span>({sizeCopy(file.size)})</span>
      </p>
      {detection.kind === "unknown" && !match && <p>{PROBLEMS[detection.reason]}</p>}
      {other && (
        <p>
          {other.label} adds these files. Open {other.label}, choose Import and pick the file there.
        </p>
      )}
      {detection.kind === "choose" && !correcting && (
        <ServiceChoice
          label="Choose what to add first. You can add the rest afterwards."
          ids={matches.map(({ adapterId }) => adapterId)}
          value={match?.adapterId}
          onChange={(id) => setMatch(matches.find(({ adapterId }) => adapterId === id))}
        />
      )}
      {choosing && (
        <ServiceSelect
          value={match?.adapterId}
          onChange={(id) =>
            // A file that was recognised keeps what was found out about it.
            setMatch(matches.find(({ adapterId }) => adapterId === id) ?? { adapterId: id })
          }
        />
      )}
      {entry && (
        <dl className="hm-connect-facts">
          <dt>What is added</dt>
          <dd>{entry.whatYouGet}</dd>
          <dt>Where you will find it</dt>
          <dd>{placesFor(entry.id)}</dd>
          {guide?.note && (
            <>
              <dt>Good to know</dt>
              <dd>{guide.note}</dd>
            </>
          )}
        </dl>
      )}
      {chosenByHand && (
        <p>
          Choose this only if you're sure. A file from another service won't be added correctly.
        </p>
      )}
      <div className="hm-connect-actions">
        {other ? (
          <Link className="hm-connect-button" href={other.href}>
            Open {other.label}
          </Link>
        ) : match ? (
          <button
            type="button"
            className="hm-connect-button"
            disabled={disabled}
            onClick={() => onAdd(file, match)}
          >
            {entry && current && entry.id !== current ? `Add as ${entry.name}` : "Add to my pod"}
          </button>
        ) : null}
        {canChoose && !choosing && (
          <button
            type="button"
            className="hm-connect-button hm-connect-secondary"
            onClick={() => setCorrecting(true)}
          >
            It's from another service
          </button>
        )}
        <button type="button" className="hm-connect-button hm-connect-quiet" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}

function ServiceChoice({
  label,
  ids,
  value,
  onChange,
}: {
  label: string;
  ids: readonly string[];
  value: string | undefined;
  onChange: (id: string) => void;
}) {
  const name = useId();
  return (
    <fieldset className="hm-connect-scopes">
      <legend>{label}</legend>
      {ids.map((id) => (
        <label key={id}>
          <input type="radio" name={name} checked={value === id} onChange={() => onChange(id)} />
          {entryOf(id)?.name}
        </label>
      ))}
    </fieldset>
  );
}

function ServiceSelect({
  value,
  onChange,
}: {
  value: string | undefined;
  onChange: (id: string) => void;
}) {
  const id = useId();
  return (
    <div className="hm-connect-field">
      <label htmlFor={id}>Which service is it from?</label>
      <select id={id} value={value ?? ""} onChange={(event) => onChange(event.target.value)}>
        <option value="" disabled>
          Choose a service
        </option>
        {fileServices.map((entry) => (
          <option key={entry.id} value={entry.id}>
            {entry.name}
          </option>
        ))}
      </select>
    </div>
  );
}
