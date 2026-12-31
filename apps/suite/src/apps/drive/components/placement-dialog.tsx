// AUTHORED-BY Codex GPT-6
"use client";

import {
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@jeswr/suite-ui";
import { useEffect, useId, useRef, useState } from "react";
import type { PodSession } from "@/lib/session/types";
import { canTell } from "@/lib/shared/tell";
import { useShareNames } from "@/shell/share/share-people";
import { nameOf } from "../lib/client/client";
import { audienceName, changeKey, type DocumentChange } from "../lib/documents/audience";
import { hrefFor, shareLink } from "../lib/files/urls";
import {
  closePlacement,
  type Placement,
  readAudience,
  updatePlacement,
} from "../state/placement-offers";
import { sharePlacement } from "../state/share-placement";
import { DocumentNames, DocumentScope } from "./share-folder";

// A choice covers exactly the role shown, including after checking groups again.
const choiceKey = (change: DocumentChange) => `${change.role}:${changeKey(change)}`;

function MissedNotice({ offer }: { offer: Placement }) {
  const [copied, setCopied] = useState<boolean>();
  const one = offer.documents.length === 1 ? offer.documents[0] : undefined;
  const link = shareLink(
    hrefFor(one ? { ...one, kind: "file" } : { url: offer.folder, kind: "folder" }),
  );
  return (
    <div className="su-stack">
      <p role="alert">
        Couldn't confirm a notification for {offer.missed.join(", ")}. You can send the{" "}
        {one ? "document" : "folder"} link yourself.
      </p>
      <div>
        <Button
          variant="outline"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(link);
              setCopied(true);
            } catch {
              setCopied(false);
            }
          }}
        >
          Copy link
        </Button>
      </div>
      {copied && <p role="status">Link copied</p>}
      {copied === false && (
        <label>
          Copy this link
          <input
            className="block w-full"
            readOnly
            value={link}
            onFocus={(event) => event.currentTarget.select()}
          />
        </label>
      )}
    </div>
  );
}

export default function PlacementDialog({
  offer,
  session,
}: {
  offer: Placement;
  session: PodSession;
}) {
  const { documents, folder, busy, audience, retry, missed } = offer;
  const displayName = useShareNames(session, audience?.people.map((p) => p.webId) ?? []);
  const id = useId();
  const [included, setIncluded] = useState(() =>
    audience ? new Set(audience.people.map(choiceKey)) : undefined,
  );
  const [notify, setNotify] = useState(true);
  const saving = useRef(false);
  const body = useRef<HTMLElement>(null);
  useEffect(() => {
    // A result or a failed check starts above the choices that may have scrolled away.
    if (body.current && (retry || offer.preflightError)) body.current.scrollTop = 0;
  }, [retry, offer.preflightError]);
  const choices = audience?.choices ?? [];
  const selected = new Set(
    [...(audience?.people ?? []), ...choices]
      .filter((change) => included?.has(choiceKey(change)))
      .map(changeKey),
  );
  function choose(change: DocumentChange, checked: boolean) {
    setIncluded((before) => {
      const next = new Set(before);
      if (checked) next.add(choiceKey(change));
      else next.delete(choiceKey(change));
      return next;
    });
  }
  const label = nameOf(folder);
  const count = audience?.people.length;
  const title =
    choices.length || audience?.groupWarning
      ? `Share the ${documents.length === 1 ? "document" : `${documents.length} documents`} in ${label}?`
      : count && !audience.others
        ? `Share with the ${count === 1 ? "person" : `${count} people`} who can open ${label}?`
        : `Share with people in ${label}?`;
  const what = documents.length === 1 ? "document" : "documents";
  const done = !!retry && !retry.length;
  const invite = async () => {
    if (saving.current) return;
    saving.current = true;
    try {
      await sharePlacement(session, offer, selected, offer.notify ?? notify);
    } finally {
      saving.current = false;
    }
  };
  const check = async () => {
    updatePlacement(offer, { busy: true, preflightError: undefined });
    const audience = await readAudience(session, folder).catch(() => undefined);
    if (audience) {
      const keys = [...audience.people, ...audience.choices].map(choiceKey);
      setIncluded((before) =>
        before
          ? new Set(keys.filter((key) => before.has(key)))
          : new Set(audience.people.map(choiceKey)),
      );
    }
    updatePlacement(offer, { busy: false, audience });
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) closePlacement(offer);
      }}
    >
      <DialogContent className="grid-cols-1 grid-rows-[auto_minmax(0,1fr)_auto] gap-3 [overflow-wrap:anywhere]">
        <DialogHeader>
          <div className="mx-9 sm:ml-0">
            <DialogTitle>{retry ? "Document sharing" : title}</DialogTitle>
          </div>
        </DialogHeader>
        <section
          ref={body}
          aria-label="Document access"
          className="-mx-2 min-h-0 overflow-y-auto overscroll-contain px-2 py-1"
          // biome-ignore lint/a11y/noNoninteractiveTabindex: a long result list must scroll from the keyboard even when it has no buttons
          tabIndex={0}
        >
          <div className="su-stack">
            <DialogDescription className="text-center sm:text-start">
              {done
                ? offer.remaining?.length
                  ? "Some documents kept their own sharing."
                  : "Document access confirmed."
                : offer.recovered
                  ? `Sharing in ${label} was interrupted. Check these choices before trying again.`
                  : offer.moved
                    ? `Moved to ${label}. Undoing the move won’t undo changes you make to sharing here.`
                    : `Added to ${label}. People who can open the folder can see ${documents.length === 1 ? "the title" : "the titles"}.`}
            </DialogDescription>
            {(!retry || done) && <DocumentNames documents={documents} />}
            {!done && (!!count || !!choices.length) && <DocumentScope documents={documents} />}
            {offer.preflightError && <p role="alert">{offer.preflightError}</p>}
            {offer.remaining?.map((message) => (
              <p role="status" key={message}>
                {message}
              </p>
            ))}
            {!audience ? (
              <p role="alert">
                Couldn't check who can open the folder. Document access hasn't changed.
              </p>
            ) : retry ? (
              retry.map(({ change, documents }) => (
                <div key={changeKey(change)}>
                  <p role="alert">
                    Couldn't confirm access for <bdi>{audienceName(change)}</bdi> as{" "}
                    {change.role === "editor" ? "an editor" : "a viewer"}. Check the folder if their
                    role has changed.
                  </p>
                  {change.kind === "public" && (
                    <p>
                      Some parts may already be public. Retrying makes these documents public.
                      Anyone can {change.role === "editor" ? "edit" : "read"} them without signing
                      in.
                    </p>
                  )}
                  {change.kind === "group" && (
                    <p>The group may already have access to parts of these documents.</p>
                  )}
                  <DocumentNames documents={documents} />
                </div>
              ))
            ) : (
              <>
                {audience.people.length > 0 && (
                  <fieldset className="min-w-0" disabled={busy}>
                    <legend>
                      Give these people the same access to the {what}. Anyone with more access keeps
                      it.
                    </legend>
                    {audience.people.map((person, index) => {
                      const { webId, role } = person;
                      return (
                        <label
                          key={webId}
                          htmlFor={`${id}-${index}`}
                          className="flex min-h-11 items-center gap-2"
                        >
                          <Checkbox
                            id={`${id}-${index}`}
                            disabled={busy}
                            checked={selected.has(webId)}
                            onCheckedChange={(value) => choose(person, value === true)}
                          />
                          <span className="min-w-0 flex-1">
                            {displayName(webId) && (
                              <bdi className="block font-medium">{displayName(webId)}</bdi>
                            )}
                            <bdi className="text-sm text-muted-foreground">{webId}</bdi>
                          </span>
                          <span>{role === "editor" ? "Editor" : "Viewer"}</span>
                        </label>
                      );
                    })}
                    {canTell(session) && (
                      <label htmlFor={id} className="flex min-h-11 items-center gap-2">
                        <Checkbox
                          id={id}
                          disabled={busy}
                          checked={notify}
                          onCheckedChange={(value) => setNotify(value === true)}
                        />
                        Notify people
                      </label>
                    )}
                  </fieldset>
                )}
                {choices.length > 0 && (
                  <fieldset className="min-w-0" disabled={busy}>
                    <legend>
                      Choose who else can open the {what}. Documents with different access keep it.
                    </legend>
                    <p className="text-sm text-muted-foreground">
                      Access you give here stays with the {what} after a move or a change to a
                      parent folder.
                    </p>
                    {choices.map((choice, index) => {
                      const key = changeKey(choice);
                      return (
                        <label
                          key={key}
                          htmlFor={`${id}-choice-${index}`}
                          className="flex min-h-11 items-center gap-2 py-2"
                        >
                          <Checkbox
                            id={`${id}-choice-${index}`}
                            disabled={busy}
                            checked={selected.has(key)}
                            onCheckedChange={(value) => choose(choice, value === true)}
                          />
                          <span className="min-w-0 flex-1">
                            <bdi className="font-medium">{audienceName(choice)}</bdi>
                            {choice.kind === "group" && " (group)"}
                            {choice.kind === "public" ? (
                              <span className="block text-sm">
                                This makes the {what} public. Anyone can{" "}
                                {choice.role === "editor" ? "edit" : "read"}{" "}
                                {documents.length === 1 ? "it" : "them"} without signing in.
                              </span>
                            ) : (
                              <span className="block text-sm text-muted-foreground">
                                {choice.id}
                              </span>
                            )}
                          </span>
                          <span>{choice.role === "editor" ? "Editor" : "Viewer"}</span>
                        </label>
                      );
                    })}
                  </fieldset>
                )}
                {audience.groupWarning && (
                  <div className="su-stack">
                    <p role="alert">{audience.groupWarning}</p>
                    <div>
                      <Button variant="outline" disabled={busy} onClick={() => void check()}>
                        Check groups again
                      </Button>
                    </div>
                  </div>
                )}
                {audience.others && (
                  <p>
                    Other access, including links and groups you can’t choose here, stays as it is.
                  </p>
                )}
                {!audience.people.length && !choices.length && (
                  <p>
                    There are no named viewers or editors to add. Open the {what} to change sharing.
                  </p>
                )}
              </>
            )}
            {busy && (
              <p role="status">
                {!audience ? "Checking the folder…" : "Checking document access…"}
              </p>
            )}
            {missed.length > 0 && <MissedNotice offer={offer} />}
          </div>
        </section>
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={() => closePlacement(offer)}>
            {retry ? (done ? "Done" : "Close") : "Keep existing access"}
          </Button>
          {!audience ? (
            <Button disabled={busy} onClick={() => void check()}>
              Check again
            </Button>
          ) : (
            !done &&
            (retry || audience.people.length > 0 || choices.length > 0) && (
              <Button disabled={busy || (!retry && !selected.size)} onClick={() => void invite()}>
                {retry ? "Retry documents" : `Share ${what}`}
              </Button>
            )
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
