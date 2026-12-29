// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button, formatBytes, Input, Progress, toast } from "@jeswr/suite-ui";
import Link from "next/link";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useHandedFile } from "@/lib/handed-file";
import { AppHeading } from "@/shell/app-frame";
import { normaliseAddress } from "../lib/address";
import {
  type ImportFailure,
  type ImportProgress,
  type ImportResult,
  isMailFile,
  MailFileError,
  mailErrorMessage,
  mailSources,
} from "../lib/client";
import { useMail } from "../state/mail-context";

/** What was imported, in the words used while it runs and at the end. */
function counts({ messages, attachments, already, failed }: ImportProgress): string {
  return [
    `${messages} messages imported`,
    `${attachments} attachments`,
    ...(already ? [`${already} already here`] : []),
    `${failed} failed`,
  ].join(" · ");
}
function failed({ subject, from, position }: ImportFailure): string {
  const name = subject ? `“${subject}”` : `Message ${position}`;
  return from ? `${name} from ${from}` : name;
}
/** The addresses typed, or undefined when one of them is no address. */
function addressesIn(typed: string): string[] | undefined {
  try {
    return typed
      .split(/[\s,;]+/)
      .filter(Boolean)
      .map((value) => normaliseAddress(value));
  } catch {
    return undefined;
  }
}
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export function ImportWizard() {
  const { client, setAccount, invalidate } = useMail();
  const [files, setFiles] = useState<File[]>([]);
  const size = files.reduce((sum, file) => sum + file.size, 0);
  const [own, setOwn] = useState("");
  const addresses = addressesIn(own);
  const [account, setName] = useState("imported");
  const validAccount = SLUG.test(account) && account !== "attachments";
  const [step, setStep] = useState<"choose" | "importing" | "done">("choose");
  const [progress, setProgress] = useState<ImportProgress>({
    messages: 0,
    attachments: 0,
    bytes: 0,
    failed: 0,
    already: 0,
  });
  const [result, setResult] = useState<ImportResult>();
  /** Bytes of the chosen files read so far; a ZIP inflates to more than its own size. */
  const [read, setRead] = useState(0);
  const [error, setError] = useState("");
  const controller = useRef<AbortController | null>(null);
  const busy = useRef(false);
  const alive = useRef(false);
  const generation = useRef(0);
  const picker = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const leave = useCallback(() => {
    generation.current++;
    controller.current?.abort();
    controller.current = null;
    busy.current = false;
    if (alive.current) {
      setStep("choose");
      setError("Import cancelled. Messages already saved are still available.");
    }
  }, []);
  const nameId = useId();
  const fileId = useId();
  const ownId = useId();
  const pick = (chosen: readonly File[]) => {
    const usable = chosen.filter(isMailFile);
    const others = chosen.filter((file) => !isMailFile(file)).map((file) => file.name);
    setFiles(usable);
    setError(
      !others.length
        ? ""
        : usable.length
          ? `Left out ${others.join(", ")}: only .mbox, .mbx, .eml and Takeout .zip files hold mail.`
          : new MailFileError().message,
    );
  };
  useHandedFile("mail", true, (file) => pick([file]));
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      generation.current++;
      controller.current?.abort();
    };
  }, []);
  useEffect(() => {
    if (step !== "importing") return;
    const unload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    let leaving = false;
    const click = (event: MouseEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || event.button !== 0)
        return;
      const target = event.target instanceof Element ? event.target.closest("a[href]") : null;
      if (!target) return;
      const destination = new URL(target.getAttribute("href") ?? "", location.href);
      if (
        (destination.origin === location.origin && destination.pathname === location.pathname) ||
        target.hasAttribute("download") ||
        (target.getAttribute("target") && target.getAttribute("target") !== "_self")
      )
        return;
      if (!window.confirm("An import is in progress. Leave and cancel the remaining messages?")) {
        event.preventDefault();
        event.stopImmediatePropagation();
      } else leave();
    };
    // A same-URL history entry catches browser Back before it leaves this route.
    history.pushState({ ...history.state, mailImportGuard: true }, "", location.href);
    const pop = () => {
      if (leaving) return;
      if (window.confirm("An import is in progress. Leave and cancel the remaining messages?")) {
        leaving = true;
        leave();
        history.back();
      } else history.pushState({ ...history.state, mailImportGuard: true }, "", location.href);
    };
    window.addEventListener("popstate", pop);
    window.addEventListener("beforeunload", unload);
    document.addEventListener("click", click, true);
    return () => {
      window.removeEventListener("popstate", pop);
      if (history.state?.mailImportGuard) {
        const { mailImportGuard: _guard, ...state } = history.state;
        history.replaceState(state, "", location.href);
      }
      window.removeEventListener("beforeunload", unload);
      document.removeEventListener("click", click, true);
    };
  }, [step, leave]);
  const start = async () => {
    if (!files.length || !validAccount || !addresses || busy.current) return;
    busy.current = true;
    const run = ++generation.current;
    const current = () => alive.current && generation.current === run;
    const abort = new AbortController();
    controller.current = abort;
    setStep("importing");
    setError("");
    setRead(0);
    try {
      const sources = mailSources(files, (bytes) => {
        if (current()) setRead(bytes);
      });
      const summary = await client.importMailbox(account, sources, {
        own: addresses,
        signal: abort.signal,
        onProgress: (value) => {
          if (current()) setProgress(value);
        },
      });
      if (!current()) return;
      setResult(summary);
      setProgress(summary);
      setAccount(account);
      invalidate();
      setStep("done");
    } catch (error) {
      if (!current()) return;
      setError(mailErrorMessage(error));
      setStep("choose");
      invalidate();
      toast.error(mailErrorMessage(error));
    } finally {
      if (current()) {
        busy.current = false;
        controller.current = null;
      }
    }
  };
  return (
    <div className="mail-page mail-import">
      <AppHeading>Import mail</AppHeading>
      <ol className="mail-steps" aria-label="Import steps">
        <li aria-current={step === "choose" ? "step" : undefined}>1. Choose files</li>
        <li aria-current={step === "importing" ? "step" : undefined}>2. Import</li>
        <li aria-current={step === "done" ? "step" : undefined}>3. Summary</li>
      </ol>
      {step === "choose" && (
        <form
          className="mail-form"
          aria-label="Mailbox import"
          onSubmit={(event) => {
            event.preventDefault();
            void start();
          }}
        >
          <p>
            Import a mailbox export or saved messages to read and organise them here. This doesn't
            connect your mail account: new mail won't arrive.
          </p>
          <section
            className="mail-file-picker"
            aria-label="Choose mail to import"
            data-dragging={dragging}
            onDragOver={(event) => {
              event.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(event) => {
              event.preventDefault();
              setDragging(false);
              pick([...event.dataTransfer.files]);
            }}
          >
            <label htmlFor={fileId} className="mail-visually-hidden">
              Mailbox file
            </label>
            <input
              id={fileId}
              ref={picker}
              type="file"
              hidden
              multiple
              accept=".mbox,.mbx,.eml,.zip,application/mbox,message/rfc822,application/zip"
              onChange={(event) => pick([...(event.target.files ?? [])])}
            />
            <Button variant="outline" onClick={() => picker.current?.click()}>
              Choose mailbox file
            </Button>
            <p className="mail-muted">
              Or drag and drop .mbox, .mbx, .eml or Takeout .zip files here.
            </p>
            {files.length > 0 && (
              <p className="mail-picked-file">
                {files.length > 3
                  ? `${files.length} files`
                  : files.map((file) => file.name).join(", ")}{" "}
                · {formatBytes(size)}
              </p>
            )}
          </section>
          <label htmlFor={nameId}>Account name</label>
          <Input
            dir="auto"
            id={nameId}
            value={account}
            onChange={(event) => setName(event.target.value)}
            aria-invalid={!validAccount}
            aria-describedby={`${nameId}-help`}
          />
          <p id={`${nameId}-help`} className="mail-muted">
            Use lowercase letters, numbers and single hyphens, for example personal-mail.
          </p>
          {!validAccount && (
            <p role="alert">Choose a valid account name; “attachments” is reserved.</p>
          )}
          <label htmlFor={ownId}>Your email address (optional)</label>
          <Input
            id={ownId}
            value={own}
            onChange={(event) => setOwn(event.target.value)}
            inputMode="email"
            autoComplete="email"
            aria-invalid={!addresses}
            aria-describedby={`${ownId}-help`}
          />
          <p id={`${ownId}-help`} className="mail-muted">
            Mail you wrote from this address goes to Sent. Separate several with commas.
          </p>
          {!addresses && <p role="alert">Enter an address like name@example.org.</p>}
          <details>
            <summary>Get a mailbox export</summary>
            <ul>
              <li>
                Gmail: use Google Takeout, select Mail, download the export and choose the .zip
                file. There is no need to unzip it; an unzipped .mbox file works too.
              </li>
              <li>
                Thunderbird: locate the mailbox files in your profile's Mail folder. Copy the
                mailbox without the .msf index and give the copy an .mbox extension.
              </li>
              <li>
                Apple Mail: select a mailbox, choose Mailbox → Export Mailbox, then drag the mbox
                file from inside the exported folder to this page.
              </li>
              <li>
                One message: most mail apps can save it as an .eml file, often by dragging it to a
                folder. You can choose many of them at once.
              </li>
            </ul>
          </details>
          {error && <p role="alert">{error}</p>}
          <Button type="submit" disabled={!files.length || !validAccount || !addresses}>
            Import mailbox
          </Button>
        </form>
      )}
      {step === "importing" && (
        <section className="mail-form" aria-label="Import progress">
          <AppHeading level={2}>
            Importing {files.length === 1 ? files[0]?.name : `${files.length} files`}
          </AppHeading>
          <Progress
            value={size ? Math.min(100, (read / size) * 100) : 0}
            aria-label="Mailbox file read"
          />
          <p role="status" aria-live="polite" aria-atomic="true">
            {counts(progress)} · {formatBytes(read)} of {formatBytes(size)} read
          </p>
          <p className="mail-muted">Keep this page open while messages are saved.</p>
          <Button variant="outline" onClick={() => controller.current?.abort()}>
            Cancel import
          </Button>
        </section>
      )}
      {step === "done" && result && (
        <section className="mail-form" aria-label="Import summary">
          <AppHeading level={2}>
            {result.aborted ? "Import cancelled" : "Import complete"}
          </AppHeading>
          <p>{counts(result)}</p>
          {result.already > 0 && (
            <p>Messages already here were left as they are, in the folders they are in now.</p>
          )}
          {result.typeIndex === "registered" && (
            <p>Other apps you use with this storage can find this mail.</p>
          )}
          {result.typeIndex === "failed" && (
            <p>
              Other apps may not find this mail yet: {mailErrorMessage(result.typeIndexError)} Your
              imported mail is here.
            </p>
          )}
          {result.failures.length > 0 && (
            <details>
              <summary>Show failed messages</summary>
              <ul>
                {result.failures.map((failure) => (
                  <li key={failure.position}>
                    {failed(failure)}: {mailErrorMessage(failure.error)}
                  </li>
                ))}
              </ul>
              <p>
                Import the same files again to retry these. Messages that are here already are left
                as they are.
              </p>
            </details>
          )}
          <Link href="/mail/inbox" className="mail-action-link">
            Open Inbox
          </Link>
          <Button
            variant="ghost"
            onClick={() => {
              setStep("choose");
              setFiles([]);
            }}
          >
            Import more mail
          </Button>
        </section>
      )}
    </div>
  );
}
