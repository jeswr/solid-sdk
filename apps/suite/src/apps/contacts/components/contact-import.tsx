// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  Button,
  Checkbox,
  type DroppedFiles,
  DropZoneOverlay,
  Input,
  LoadingSkeleton,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  toast,
} from "@jeswr/suite-ui";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useHandedFile } from "@/lib/handed-file";
import { warnBeforeLeaving } from "@/shell/lib/leave-warning";
import { readCardDav } from "../lib/carddav";
import { phoneRegion } from "../lib/form-schema";
import {
  type ContactSource,
  count,
  fileLabels,
  type ImportLabel,
  type ImportPreview,
  type ImportResult,
  importContacts,
  previewContacts,
  readContactFiles,
  readContacts,
} from "../lib/import-export";
import { useAddressBook, useContactMutations } from "../state/contacts-context";
import { encodeContactRef, homeCountry } from "../state/data";
import { ContactExportHelp } from "./contact-import-help";
import { ContactImportPreview, LeftOut } from "./contact-import-preview";
import { ContactLoadError } from "./contact-load-error";
import "./contact-import.css";

/** Up to this many, the new contacts are listed by themselves: the address names each one. */
const MAX_LISTED = 100;
const MAX_FILES = 100;
/** An address book of a few thousand people with a picture each. */
const MAX_MEGABYTES = 100;
const CONTACT_FILE = /\.(?:vcf|vcard|csv)$/i;

/** What to tell someone who opened another page of Contacts before the import ended. */
function tellResult({ imported, failed, labelFailed, withoutPhoto = [] }: ImportResult) {
  const problems = [
    failed.length && `Could not import ${failed.map(({ name }) => name).join(", ")}.`,
    labelFailed.length && `Labels not added: ${labelFailed.join(", ")}.`,
    withoutPhoto.length && `Saved without a photo: ${withoutPhoto.join(", ")}.`,
  ].filter(Boolean);
  const title = `${count(imported.length, "contact")} imported`;
  if (problems.length)
    toast.error(title, { description: problems.join(" "), duration: Number.POSITIVE_INFINITY });
  else toast(title);
}

/** Failures that share a reason, told together. */
function byReason(failed: ImportResult["failed"]): [string, string[]][] {
  const reasons = new Map<string, string[]>();
  for (const { name, reason } of failed)
    reasons.set(reason, [...(reasons.get(reason) ?? []), name]);
  return [...reasons];
}

function undoText(moved: number, left: number): string {
  if (left)
    return `${count(moved, "contact")} moved to Trash. ${count(left, "contact")} could not be moved yet. Try again.`;
  if (!moved) return "Import undone. None of its contacts are left.";
  return `Import undone. ${count(moved, "contact")} moved to Trash, where you can restore ${moved === 1 ? "it" : "them"} for 30 days.`;
}
export function ContactImport() {
  const state = useAddressBook();
  const mutations = useContactMutations();
  const [step, setStep] = useState(1);
  const [source, setSource] = useState("files");
  const [online, setOnline] = useState(true);
  const [url, setUrl] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<ImportPreview>({ rows: [], skipped: 0, emptyGroups: 0 });
  const { rows } = preview;
  const [unreadable, setUnreadable] = useState<string[]>([]);
  const [dropping, setDropping] = useState(false);
  const [label, setLabel] = useState("none");
  const [keepLabels, setKeepLabels] = useState(true);
  const [completed, setCompleted] = useState(0);
  const [result, setResult] = useState<ImportResult>();
  const [unconfirmed, setUnconfirmed] = useState(false);
  /** Taking the import back: under way, or how many went to Trash. */
  const [undone, setUndone] = useState<{ moved: number; left: string[] }>();
  const [undoing, setUndoing] = useState(false);
  // Everything this import added, or may still add, that Undo hasn't taken back.
  const added = result ? [...result.imported, ...(result.pending ?? [])] : [];
  const toUndo = undone ? undone.left : added;
  const heading = useRef<HTMLHeadingElement>(null);
  const running = useRef(false);
  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);
  useEffect(() => {
    const sync = () => setOnline(navigator.onLine);
    sync();
    addEventListener("online", sync);
    addEventListener("offline", sync);
    return () => {
      removeEventListener("online", sync);
      removeEventListener("offline", sync);
    };
  }, []);
  // Each step gets a clear reading and keyboard starting point.
  // biome-ignore lint/correctness/useExhaustiveDependencies: A step transition moves focus to its heading.
  useEffect(() => {
    heading.current?.focus();
  }, [step]);
  // The country the form reads local numbers in, so the same number means the same in both.
  const region = phoneRegion(
    homeCountry(navigator.language),
    Intl.DateTimeFormat().resolvedOptions().timeZone,
  );
  const show = (source: ContactSource, none: string[] = []) => {
    setPreview(
      previewContacts(
        source,
        state.data.people.map((person) => person.data),
        region,
      ),
    );
    setUnreadable(none);
    setError("");
    setStep(2);
  };
  const readFiles = async (files: readonly File[]) => {
    if (!files.length || busy) return;
    if (
      files.length > MAX_FILES ||
      files.reduce((sum, file) => sum + file.size, 0) > MAX_MEGABYTES * 1024 * 1024
    ) {
      setError(`Choose up to ${MAX_FILES} files, totalling at most ${MAX_MEGABYTES} MB.`);
      return;
    }
    setSource("files");
    setBusy(true);
    setError("");
    try {
      const chosen = files.filter(({ name }) => CONTACT_FILE.test(name));
      const contents = await Promise.all(
        chosen.map(async (file) => ({
          name: file.name,
          bytes: new Uint8Array(await file.arrayBuffer()),
        })),
      );
      const source = readContactFiles(contents, region);
      const others = files.filter((file) => !chosen.includes(file)).map(({ name }) => name);
      const none = [...source.unreadable, ...others];
      if (source.cards.length) show(source, none);
      else if (source.skipped)
        setError(
          `${count(source.skipped, "contact")} couldn't be read. The file may be damaged: try to export it again.`,
        );
      else
        setError(
          `No contacts were found in ${new Intl.ListFormat("en-GB").format(none)}. Choose a vCard (.vcf) or CSV (.csv) file.`,
        );
    } catch {
      setError("Could not open these files. Choose them again.");
    } finally {
      setBusy(false);
    }
  };
  useHandedFile("contacts", state.status === "ready", (file) => {
    void readFiles([file]);
  });
  // Files can be dropped anywhere on the page, not only in the box.
  const takeDrop = useRef(readFiles);
  takeDrop.current = readFiles;
  const accepts = step === 1 && state.status === "ready";
  useEffect(() => {
    if (!accepts) return;
    const hasFiles = (event: DragEvent) => event.dataTransfer?.types.includes("Files");
    const over = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      setDropping(true);
    };
    const end = () => setDropping(false);
    const leave = (event: DragEvent) => {
      if (!event.relatedTarget) end();
    };
    const drop = (event: DragEvent) => {
      end();
      // The box has taken it already.
      if (event.defaultPrevented || !hasFiles(event)) return;
      event.preventDefault();
      void takeDrop.current([...(event.dataTransfer?.files ?? [])]);
    };
    addEventListener("dragover", over);
    addEventListener("dragleave", leave);
    addEventListener("drop", drop);
    return () => {
      end();
      removeEventListener("dragover", over);
      removeEventListener("dragleave", leave);
      removeEventListener("drop", drop);
    };
  }, [accepts]);
  if (state.status === "loading")
    return <LoadingSkeleton preset="detail" label="Loading import wizard" />;
  if (state.status === "error")
    return <ContactLoadError error={state.error} onRetry={state.retry} />;
  const selected = rows.filter((row) => row.include).length;
  const named = fileLabels(rows);
  const addLabel = async ({ id, name }: ImportLabel, ids: readonly string[]) => {
    const known = state.data.groups.find(
      (group) => group.data.name.toLowerCase() === name.toLowerCase(),
    );
    await mutations.setLabels(
      ids,
      id ?? (known ? `${known.url}#this` : await mutations.createLabel(name)),
      true,
    );
  };
  return (
    <section
      className="con-wizard"
      aria-label="Import contacts"
      data-dropping={dropping || undefined}
    >
      <h1>Import contacts</h1>
      <ol className="con-wizard-steps" aria-label="Import steps">
        {["Source", "Preview", "Import"].map((name, index) => (
          <li key={name} aria-current={step === index + 1 ? "step" : undefined}>
            {index + 1}. {name}
          </li>
        ))}
      </ol>
      <h2 ref={heading} tabIndex={-1}>
        {step === 1 ? "Choose a source" : step === 2 ? "Preview contacts" : "Import results"}
      </h2>
      {error && <p role="alert">{error}</p>}
      {step === 1 && (
        <>
          <div className="con-form-actions">
            <Button
              variant={source === "files" ? "default" : "outline"}
              aria-pressed={source === "files"}
              onClick={() => {
                setSource("files");
                setError("");
              }}
              disabled={busy}
            >
              Contact files
            </Button>
            <Button
              data-requires-online="true"
              aria-pressed={source === "dav"}
              aria-describedby={!online ? "con-dav-offline" : undefined}
              disabled={!online || busy}
              variant={source === "dav" ? "default" : "outline"}
              onClick={() => {
                setSource("dav");
                setError("");
              }}
            >
              From a CardDAV server
            </Button>
          </div>
          {!online && (
            <p id="con-dav-offline">
              Reconnect to import from a CardDAV server. You can still import files offline.
            </p>
          )}
          {source === "files" ? (
            <DropZoneOverlay
              folderName="Contacts"
              onFiles={({ files }: DroppedFiles) => readFiles(files.map(({ file }) => file))}
              disabled={busy}
              readOptions={{ maxEntries: MAX_FILES, maxDepth: 0 }}
            >
              <p className="con-drop-help">
                Drop vCard (.vcf) or CSV (.csv) files anywhere on this page, or choose Upload files.
                You see who is in them before anything is saved.
              </p>
            </DropZoneOverlay>
          ) : (
            <form
              className="con-form"
              onSubmit={(event) => {
                event.preventDefault();
                if (!online || busy) return;
                setBusy(true);
                setError("");
                void readCardDav(url.trim(), username, password, globalThis.fetch.bind(globalThis))
                  .then((text) => {
                    const source = readContacts(text, region);
                    if (!source.cards.length) throw new Error("No contacts");
                    show(source);
                  })
                  .catch(() =>
                    setError(
                      "Could not read this CardDAV server. Check the HTTPS address and credentials. The server may block browser access (CORS); export a .vcf file and import it instead.",
                    ),
                  )
                  .finally(() => {
                    setPassword("");
                    setUsername("");
                    setBusy(false);
                  });
              }}
            >
              <div className="con-field">
                <label htmlFor="con-dav-url">CardDAV URL</label>
                <Input
                  id="con-dav-url"
                  type="url"
                  value={url}
                  onChange={(event) => setUrl(event.target.value)}
                  required
                  disabled={busy}
                />
              </div>
              <div className="con-field">
                <label htmlFor="con-dav-user">Username</label>
                <Input
                  id="con-dav-user"
                  autoComplete="off"
                  value={username}
                  onChange={(event) => setUsername(event.target.value)}
                  disabled={busy}
                />
              </div>
              <div className="con-field">
                <label htmlFor="con-dav-password">Password</label>
                <Input
                  id="con-dav-password"
                  type="password"
                  autoComplete="off"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  disabled={busy}
                />
              </div>
              <p className="con-field-help">
                Credentials are kept only in memory for this request.
              </p>
              <Button type="submit" disabled={!online || busy}>
                Preview server contacts
              </Button>
            </form>
          )}
          {source === "files" && <ContactExportHelp />}
          <p role="status" aria-live="polite">
            {busy ? "Reading contacts…" : ""}
          </p>
          <Button variant="ghost" asChild>
            <Link href="/contacts">Cancel</Link>
          </Button>
        </>
      )}
      {step === 2 && (
        <>
          <ContactImportPreview
            preview={preview}
            unreadable={unreadable}
            region={region}
            onInclude={(index, include) =>
              setPreview((current) => ({
                ...current,
                rows: current.rows.map((item, at) => (at === index ? { ...item, include } : item)),
              }))
            }
          />
          <div className="con-field">
            <label id="con-import-label" htmlFor="con-import-select">
              Add to label (optional)
            </label>
            <Select value={label} onValueChange={setLabel}>
              <SelectTrigger id="con-import-select" aria-labelledby="con-import-label">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">No label</SelectItem>
                {state.data.groups.map((group) => (
                  <SelectItem key={group.url} value={`${group.url}#this`}>
                    {group.data.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {named.length > 0 && (
            <div className="con-import-labels">
              <Checkbox
                id="con-import-file-labels"
                checked={keepLabels}
                onCheckedChange={(checked) => setKeepLabels(checked === true)}
              />
              <label htmlFor="con-import-file-labels">
                Also add the labels in the file: {named.join(", ")}
              </label>
            </div>
          )}
          <p role="status" aria-live="polite">
            {count(selected, "contact")} selected
          </p>
          <div className="con-form-actions con-import-go">
            <Button
              disabled={!selected}
              onClick={() => {
                if (running.current) return;
                running.current = true;
                setStep(3);
                setBusy(true);
                // Contacts keeps saving while its own pages change.
                const release = warnBeforeLeaving(() => true, { within: "/contacts" });
                const chosen = state.data.groups.find((group) => `${group.url}#this` === label);
                void importContacts(
                  rows,
                  {
                    createMany: (contacts, options) => mutations.createMany(contacts, options),
                    addLabel,
                  },
                  {
                    label: chosen && { id: label, name: chosen.data.name },
                    fromFile: keepLabels,
                  },
                  setCompleted,
                )
                  .then(
                    (result) => {
                      setResult(result);
                      if (!open.current) tellResult(result);
                    },
                    () => {
                      setUnconfirmed(true);
                      if (!open.current)
                        toast.error("The import didn't finish", {
                          description: "Some contacts may have been added. Check your contacts.",
                          duration: Number.POSITIVE_INFINITY,
                        });
                    },
                  )
                  .finally(() => {
                    release();
                    setBusy(false);
                    running.current = false;
                  });
              }}
            >
              Import {count(selected, "contact")}
            </Button>
            <Button variant="outline" onClick={() => setStep(1)}>
              Back to source
            </Button>
          </div>
        </>
      )}
      {step === 3 && (
        <>
          <p role="status" aria-live="polite" aria-atomic="true">
            {undone
              ? undoText(undone.moved, toUndo.length)
              : result
                ? [
                    `${count(result.imported.length, "contact")} imported.`,
                    result.failed.length > 0 && `${count(result.failed.length, "contact")} failed.`,
                  ]
                    .filter(Boolean)
                    .join(" ")
                : `${completed.toLocaleString("en-GB")} of ${count(selected, "contact")} processed${busy ? "…" : "."}`}
          </p>
          {!result && <progress aria-label="Import progress" value={completed} max={selected} />}
          {busy && (
            <p className="con-field-help">
              You can open other pages in Contacts while this goes on. Keep this tab open.
            </p>
          )}
          {unconfirmed && (
            <>
              <p role="alert">
                The import didn't finish. Some contacts may have been added, so check your contacts
                before you try again.
              </p>
              <Button asChild>
                <Link href="/contacts">All contacts</Link>
              </Button>
            </>
          )}
          {result && (
            <>
              <LeftOut rows={rows} done />
              {byReason(result.failed).map(([reason, names]) => (
                <p role="alert" key={reason}>
                  Could not import {names.join(", ")}. {reason}
                </p>
              ))}
              {result.withoutPhoto && (
                <p role="alert">
                  Saved, but without the photo in the file: {result.withoutPhoto.join(", ")}.
                </p>
              )}
              {result.labelFailed.length > 0 && (
                <p role="alert">
                  The contacts were saved, but not with these labels:{" "}
                  {result.labelFailed.join(", ")}. To add a label, select the contacts in the list
                  and choose Label.
                </p>
              )}
              <div className="con-form-actions">
                <Button asChild>
                  <Link
                    href={
                      undone && !toUndo.length
                        ? "/contacts"
                        : label !== "none" && !result.labelFailed.length && result.imported.length
                          ? `/contacts/label/${encodeContactRef(state.bookUrl, label)}`
                          : result.imported.length && result.imported.length <= MAX_LISTED
                            ? `/contacts?created=${result.imported.map((id) => encodeContactRef(state.bookUrl, id)).join(",")}`
                            : "/contacts"
                    }
                  >
                    Done
                  </Link>
                </Button>
                {toUndo.length > 0 && (
                  <Button
                    variant="outline"
                    aria-disabled={undoing}
                    onClick={() => {
                      if (undoing) return;
                      setUndoing(true);
                      const release = warnBeforeLeaving(() => true, { within: "/contacts" });
                      void mutations
                        .undoImport(toUndo)
                        .then(
                          ({ moved, left }) => {
                            setUndone({ moved: (undone?.moved ?? 0) + moved, left });
                            if (!left.length) heading.current?.focus();
                          },
                          // The controller says what went wrong.
                          () => {},
                        )
                        .finally(() => {
                          release();
                          setUndoing(false);
                        });
                    }}
                  >
                    {undoing ? "Undoing…" : undone ? "Undo the rest" : "Undo import"}
                  </Button>
                )}
              </div>
            </>
          )}
        </>
      )}
    </section>
  );
}
