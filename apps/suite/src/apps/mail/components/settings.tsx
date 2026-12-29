// AUTHORED-BY Claude Opus 5.5
"use client";
import { Button, Input, Label, Textarea } from "@jeswr/suite-ui";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { sessionToast } from "@/lib/session/session-toast";
import { AppHeading } from "@/shell/app-frame";
import type { Unsaved } from "@/shell/lib/unsaved";
import { useLeftUnsaved } from "@/shell/unsaved/use-left-unsaved";
import { mailErrorMessage } from "../lib/client";
import { MAX_OWNER_ADDRESSES } from "../lib/model";
import { useMail } from "../state/mail-context";
import { MAX_SIGNATURE, readSignature, saveSignature } from "../state/signature";

/** Saved as it is typed, so there is nothing to lose by leaving the page. */
function Signature() {
  const { session } = useMail();
  const [text, setText] = useState(() => readSignature(session));
  const [saved, setSaved] = useState<boolean>();
  const ids = { text: useId(), help: useId() };
  return (
    <section className="mail-form" aria-labelledby={ids.text}>
      <AppHeading level={2} id={ids.text}>
        Signature
      </AppHeading>
      <p id={ids.help}>
        Goes at the end of each message you start, where you can still change it. It is kept on this
        device until you sign out.
      </p>
      <Textarea
        dir="auto"
        aria-labelledby={ids.text}
        aria-describedby={ids.help}
        rows={4}
        maxLength={MAX_SIGNATURE}
        value={text}
        onChange={(event) => {
          setText(event.target.value);
          setSaved(saveSignature(session, event.target.value));
        }}
      />
      <p className="mail-muted" role="status">
        {saved ? "Saved" : saved === false ? "This browser doesn't let Mail keep a signature." : ""}
      </p>
    </section>
  );
}

/**
 * `/mail/settings`: the signature, and the account's own addresses, shown as "me" in lists and left out of Reply
 * all. Import learns them; here the owner adds the ones it missed and removes wrong ones.
 */
export function MailSettings() {
  const { client, session, account, invalidate } = useMail();
  const notify = sessionToast(session);
  const leftUnsaved = useLeftUnsaved(session);
  const [addresses, setAddresses] = useState<string[]>();
  const [loadError, setLoadError] = useState("");
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const errorRef = useRef<HTMLParagraphElement>(null);
  const ids = { input: useId(), error: useId(), help: useId() };
  useEffect(() => {
    if (error) errorRef.current?.focus();
  }, [error]);
  useEffect(() => {
    // `attempt` re-runs the read after Retry.
    void attempt;
    let live = true;
    setAddresses(undefined);
    setLoadError("");
    client.ownerAddresses(account).then(
      (found) => live && setAddresses(found),
      (failure: unknown) => live && setLoadError(mailErrorMessage(failure)),
    );
    return () => {
      live = false;
    };
  }, [client, account, attempt]);
  const edit = async (change: { add?: string[]; remove?: string[] }, done: string) => {
    if (busy) return false;
    setBusy(true);
    setError("");
    try {
      setAddresses(await client.editOwnerAddresses(account, change));
      invalidate();
      notify(done);
      return true;
    } catch (failure) {
      setError(mailErrorMessage(failure));
      // It adds or removes one address in the list as it is then, so it can be done again.
      const lost = (cause: unknown): Unsaved => ({
        app: "Mail",
        what: "list of addresses",
        detail: mailErrorMessage(cause),
        retry: () =>
          client.editOwnerAddresses(account, change).then(() => {
            invalidate();
            return undefined;
          }, lost),
      });
      leftUnsaved(lost(failure));
      return false;
    } finally {
      setBusy(false);
    }
  };
  const add = async (event: FormEvent) => {
    event.preventDefault();
    const value = draft.trim();
    if (!value) return;
    if (await edit({ add: [value] }, "Address added")) setDraft("");
  };
  const full = (addresses?.length ?? 0) >= MAX_OWNER_ADDRESSES;
  return (
    <div className="mail-page mail-settings">
      <AppHeading className="mail-page-title">Mail settings</AppHeading>
      <AppHeading level={2}>Your addresses</AppHeading>
      <p id={ids.help}>
        Mail from or to these addresses in the {account} account shows as "me", and Reply all leaves
        them out. Importing a mailbox adds the ones it finds.
      </p>
      {loadError ? (
        <div>
          <p className="mail-error" role="alert">
            {loadError}
          </p>
          <Button variant="outline" onClick={() => setAttempt((count) => count + 1)}>
            Retry
          </Button>
        </div>
      ) : !addresses ? (
        <p role="status">Loading your addresses…</p>
      ) : (
        <>
          {addresses.length === 0 ? (
            <p>No addresses yet.</p>
          ) : (
            <ul className="mail-own-addresses" aria-label="Your addresses">
              {addresses.map((value) => (
                <li key={value}>
                  <span>{value}</span>
                  <Button
                    variant="ghost"
                    disabled={busy}
                    aria-label={`Remove ${value}`}
                    onClick={() => void edit({ remove: [value] }, "Address removed")}
                  >
                    Remove
                  </Button>
                </li>
              ))}
            </ul>
          )}
          <form className="mail-form" onSubmit={add} noValidate>
            <Label htmlFor={ids.input}>Add an address</Label>
            <Input
              id={ids.input}
              type="email"
              autoComplete="email"
              value={draft}
              disabled={full}
              aria-describedby={error ? ids.error : ids.help}
              aria-invalid={error ? true : undefined}
              onChange={(event) => setDraft(event.target.value)}
            />
            {full && <p>An account keeps at most {MAX_OWNER_ADDRESSES} of your addresses.</p>}
            <Button type="submit" disabled={busy || full || !draft.trim()}>
              Add address
            </Button>
          </form>
        </>
      )}
      {error && (
        <p id={ids.error} ref={errorRef} tabIndex={-1} className="mail-error" role="alert">
          {error}
        </p>
      )}
      <Signature />
    </div>
  );
}
