// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  type ExportDetection,
  type ExportMatch,
  exportGuideFor,
  type Guess,
  type OtherApp,
  type UnknownReason,
  type UnreadFile,
} from "@jeswr/pod-connectors";
import { type Ref, useEffect, useId, useRef, useState } from "react";
import { fileFor, useHandFile } from "@/lib/handed-file";
import { ShellLink } from "@/shell/shell-link";
import { appLinkFor } from "../../lib/connect/app-links";
import { type ConnectorEntry, destinationsFor } from "../../lib/connect/catalogue";
import { listCopy, sizeCopy } from "../../lib/connect/copy";
import { entries } from "./config";
import { useContents } from "./use-contents";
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

/** What happens in the other app, or what to do first where it can't take the file as it is. */
function elsewhereHelp(label: string, name: string, app: OtherApp | undefined, opens: boolean) {
  if (opens)
    return app === "mail"
      ? "Mail adds these files. It adds nothing until you say so."
      : `${label} adds these files. It shows you what's inside first, and adds nothing until you say so.`;
  if (/\.zip$/i.test(name))
    return `Unzip this file on your device first. Then open ${label}, choose Import and pick what was inside.`;
  if (app === "contacts" && /\.csv$/i.test(name))
    return "Contacts reads vCard files, not CSV. Export your contacts again and choose vCard, then add that file here.";
  return `${label} adds these files. Open ${label}, choose Import and pick the file there.`;
}

const PROBLEMS: Readonly<Record<UnknownReason, string>> = {
  empty: "This file is empty. Download it from the service again, then add the new one.",
  "archive-damaged":
    "This ZIP file, or a file in it, is damaged, or it didn't finish downloading. Download it again, then add the new one.",
  "archive-locked":
    "This ZIP file, or a file in it, has a password. Open it on your device first, then add the files inside it.",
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

/** What fits only by its columns gets a question, not an answer. */
const GUESSES: Readonly<Record<Guess, { heading: string; body: string }>> = {
  "title-and-date": {
    heading: "Is this your Netflix viewing history?",
    body: "This is a list of titles and dates. Netflix's file looks like that, and so could a list from somewhere else. Add it only if it came from Netflix.",
  },
  "saved-links": {
    heading: "Are these the posts you saved on Reddit?",
    body: "This is a list of Reddit links. Reddit uses the same layout for posts you saved, hid and voted on. Add it only if it is what you saved.",
  },
  "community-list": {
    heading: "Are these the Reddit communities you joined?",
    body: "This is a list of community names. Reddit uses the same layout for ones you joined and ones you help run. Add it only if it is the ones you joined.",
  },
};
const SHOWN_FILES = 5;
const fileList = (names: readonly string[]) => {
  const shown = names.slice(0, SHOWN_FILES).map((name) => name.slice(name.lastIndexOf("/") + 1));
  const more = names.length - shown.length;
  return listCopy(more ? [...shown, `${more} more`] : shown);
};
/** Whether a match says anything that a person has to see before it is added. */
export const needsAnswer = ({ guess, unsure, unchecked, unread }: ExportMatch) =>
  !!guess || !!unsure?.length || !!unchecked || !!unread?.length;

/** Why a file inside a ZIP will not open, and what to do about it. */
const UNREAD: Readonly<Record<UnreadFile["reason"], (one: boolean) => string>> = {
  locked: (one) =>
    `${one ? "It has" : "They have"} a password. To add ${one ? "it" : "them"}, open the ZIP on your device first and add ${one ? "that file" : "those files one at a time"}.`,
  damaged: (one) =>
    `${one ? "It is" : "They are"} damaged. To add ${one ? "it" : "them"}, download the ZIP again.`,
};

/** Where a service's data goes, or only the classes that a file holds, for one sentence. */
export function placesFor(id: string, only?: readonly string[]): string {
  const app = appLinkFor(id);
  if (app) return app.label;
  return listCopy([
    ...new Set(destinationsFor(id, only).map(({ label }) => label.split(" › ", 1)[0] as string)),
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
  const handFile = useHandFile();
  const app = detection.kind === "elsewhere" ? detection.app : undefined;
  const reader = app && fileFor(app, file);
  const other = detection.kind === "elsewhere" ? ELSEWHERE[detection.app] : undefined;
  const contents = useContents(file, match);
  const nothing = contents.state === "nothing";
  const box = useRef<HTMLDivElement>(null);
  // Add goes when there turns out to be nothing to add. Whoever was on it is not left nowhere.
  useEffect(() => {
    if (nothing && document.activeElement === document.body)
      box.current?.querySelector("h2")?.focus();
  }, [nothing]);
  const chosenByHand = !!match && !matches.includes(match);
  const guess = match?.guess && GUESSES[match.guess];
  const heading = other
    ? `This looks like ${other.what}`
    : guess
      ? guess.heading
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
  // The list stays once something is picked in it: arrow keys pick each service on the way.
  const choosing = canChoose && (correcting || detection.kind === "unknown");
  return (
    <div ref={box} className="hm-connect-result hm-connect-recognised">
      <h2 ref={headingRef} tabIndex={-1}>
        {heading}
      </h2>
      <p className="hm-connect-filename">
        {file.name} <span>({sizeCopy(file.size)})</span>
      </p>
      {detection.kind === "unknown" && !match && <p>{PROBLEMS[detection.reason]}</p>}
      {other && <p>{elsewhereHelp(other.label, file.name, app, !!reader)}</p>}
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
      {guess && <p>{guess.body}</p>}
      <div className="hm-connect-contents" role="status">
        {contents.state === "looking" && <p>Counting what is in it…</p>}
        {contents.state === "known" && (
          <>
            <h3>In this file</h3>
            <ul>
              {contents.lines.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </>
        )}
        {contents.state === "nothing" && <p>{contents.reason}</p>}
      </div>
      {entry && !nothing && (
        <dl className="hm-connect-facts">
          {contents.state !== "known" && (
            <>
              <dt>What is added</dt>
              <dd>{entry.whatYouGet}</dd>
            </>
          )}
          {match.members && (
            <>
              <dt>Files that are added</dt>
              <dd>{fileList(match.members)}</dd>
            </>
          )}
          {(match.unsure || match.unread) && <dt>Files that are left out</dt>}
          {match.unsure && (
            <dd>
              {fileList(match.unsure)}. We can't tell what{" "}
              {match.unsure.length === 1 ? "this list is" : "these lists are"}. If{" "}
              {match.unsure.length === 1 ? "it came" : "they came"} from {entry.name} too, take{" "}
              {match.unsure.length === 1 ? "it" : "them"} out of the ZIP and add{" "}
              {match.unsure.length === 1 ? "it on its own" : "them one at a time"}.
            </dd>
          )}
          {(["locked", "damaged"] as const).map((reason) => {
            const names = (match.unread ?? [])
              .filter((file) => file.reason === reason)
              .map(({ name }) => name);
            return (
              names.length > 0 && (
                <dd key={reason}>
                  {fileList(names)}. {UNREAD[reason](names.length === 1)}
                </dd>
              )
            );
          })}
          {match.unchecked && (
            <>
              <dt>Files we didn't look at</dt>
              <dd>
                This ZIP has too many files to check them all. We left out {match.unchecked}. If
                something is missing afterwards, take that file out of the ZIP and add it on its
                own.
              </dd>
            </>
          )}
          <dt>Where you will find it</dt>
          <dd>{placesFor(entry.id, contents.state === "known" ? contents.classes : undefined)}</dd>
          {guide?.note && (
            <>
              <dt>Good to know</dt>
              <dd>{guide.note}</dd>
            </>
          )}
        </dl>
      )}
      {chosenByHand && !nothing && (
        <p>
          Choose this only if you're sure. A file from another service won't be added correctly.
        </p>
      )}
      <div className="hm-connect-actions">
        {other ? (
          <ShellLink
            className="hm-connect-button"
            href={other.href}
            onClick={(event) => {
              // Another tab can't be handed the file, so it isn't left waiting in this one.
              if (reader && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey)
                handFile(reader.app, reader.file);
            }}
          >
            Open {other.label}
          </ShellLink>
        ) : match && !nothing ? (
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
