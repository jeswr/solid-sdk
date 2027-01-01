// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3 Astra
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
import { Folder } from "lucide-react";
import { useId, useRef, useState } from "react";
import type { PodSession } from "@/lib/session/types";
import { canTell } from "@/lib/shared/tell";
import { useShareNames } from "@/shell/share/share-people";
import { nameOf } from "../lib/client/client";
import { hrefFor, shareLink } from "../lib/files/urls";
import {
  closePlacement,
  type Placement,
  readAudience,
  updatePlacement,
} from "../state/placement-offers";
import { sharePlacement } from "../state/share-placement";
import type { PlacementNotice } from "./placement-offers";
import { DocumentNames, DocumentScope, UnconfirmedSelection } from "./share-folder";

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

type Props = {
  offer: Placement;
  session: PodSession;
  notice: PlacementNotice | undefined;
};

// Keyed by the offer. Opening one question can never open the next one.
export default function PlacementDialog(props: Props) {
  const [opened, setOpened] = useState(false);
  const description = useId();
  const { notice, offer } = props;
  if (!notice || opened) return <Question {...props} />;

  const single = offer.documents.length === 1 ? offer.documents[0] : undefined;
  const current =
    single &&
    single.url === notice.documentUrl &&
    single.identity?.instanceId === notice.instanceId;
  return (
    <div className="flex items-center justify-center gap-3 bg-muted px-3 py-1 text-sm print:hidden">
      <Folder aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" />
      <p id={description} className="min-w-0 sm:flex sm:items-center sm:gap-2">
        {!current && (
          <bdi className="block truncate font-medium">
            {single ? single.name : `${offer.documents.length} documents`}
          </bdi>
        )}
        <span className="block truncate">
          {offer.retry ? "Sharing in" : offer.moved ? "Moved to" : "Added to"}{" "}
          <bdi>{nameOf(offer.folder)}</bdi>
        </span>
        {current && !offer.retry && (
          <span className="shrink-0 text-muted-foreground">Access unchanged</span>
        )}
      </p>
      <Button
        className="max-sm:min-h-11"
        variant="outline"
        aria-haspopup="dialog"
        aria-describedby={description}
        onClick={() => setOpened(true)}
      >
        Review sharing
      </Button>
    </div>
  );
}

function Question({ offer, session, notice }: Props) {
  const { documents, folder, busy, audience, retry, missed } = offer;
  const displayName = useShareNames(session, audience?.people.map((p) => p.webId) ?? []);
  const id = useId();
  const [excluded, setExcluded] = useState(new Set<string>());
  const [notify, setNotify] = useState(true);
  const saving = useRef(false);
  const selected = new Set(
    audience?.people.filter((p) => !excluded.has(p.webId)).map((p) => p.webId),
  );
  const label = nameOf(folder);
  const count = audience?.people.length;
  const title =
    count && !audience.others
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
    updatePlacement(offer, { busy: true });
    const audience = await readAudience(session, folder).catch(() => undefined);
    updatePlacement(offer, { busy: false, audience });
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) closePlacement(offer);
      }}
    >
      <DialogContent
        className="max-h-[90dvh] overflow-y-auto [overflow-wrap:anywhere]"
        onCloseAutoFocus={(event) => {
          if (notice?.onReturn) {
            event.preventDefault();
            notice.onReturn();
          }
        }}
      >
        <DialogHeader>
          <div className="mx-9 sm:ml-0">
            <DialogTitle>{retry ? "Document sharing" : title}</DialogTitle>
          </div>
          <DialogDescription>
            {done
              ? "Document access confirmed."
              : offer.recovered
                ? `Sharing in ${label} was interrupted. Check these choices before trying again.`
                : offer.moved
                  ? `Moved to ${label}. Undoing the move won’t undo changes you make to sharing here.`
                  : `Added to ${label}. People who can open the folder can see ${documents.length === 1 ? "the title" : "the titles"}.`}
          </DialogDescription>
        </DialogHeader>
        {(!retry || done) && <DocumentNames documents={documents} />}
        {!done && !!audience?.people.length && <DocumentScope documents={documents} />}
        {!audience ? (
          <p role="alert">
            Couldn't check who can open the folder. Document access hasn't changed.
          </p>
        ) : retry ? (
          retry.map(({ change, documents, unconfirmed }) => (
            <div key={change.webId}>
              <UnconfirmedSelection
                webId={change.webId}
                documents={documents}
                unconfirmed={unconfirmed}
              />
              {unconfirmed?.length !== documents.length && (
                <>
                  <p role="alert">
                    Couldn't confirm access for <bdi>{change.webId}</bdi> as{" "}
                    {change.role === "editor" ? "an editor" : "a viewer"}. Check the folder if their
                    role has changed.
                  </p>
                  <DocumentNames
                    documents={documents.filter(({ url }) => !unconfirmed?.includes(url))}
                  />
                </>
              )}
            </div>
          ))
        ) : (
          <>
            {audience.people.length > 0 && (
              <fieldset className="min-w-0" disabled={busy}>
                <legend>
                  Give these people the same access to the {what}. Anyone with more access keeps it.
                </legend>
                {audience.people.map(({ webId, role }, index) => (
                  <label
                    key={webId}
                    htmlFor={`${id}-${index}`}
                    className="flex min-h-11 items-center gap-2"
                  >
                    <Checkbox
                      id={`${id}-${index}`}
                      disabled={busy}
                      checked={selected.has(webId)}
                      onCheckedChange={(value) =>
                        setExcluded((before) => {
                          const next = new Set(before);
                          if (value === true) next.delete(webId);
                          else next.add(webId);
                          return next;
                        })
                      }
                    />
                    <span className="min-w-0 flex-1">
                      {displayName(webId) && (
                        <bdi className="block font-medium">{displayName(webId)}</bdi>
                      )}
                      <bdi className="text-sm text-muted-foreground">{webId}</bdi>
                    </span>
                    <span>{role === "editor" ? "Editor" : "Viewer"}</span>
                  </label>
                ))}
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
            {audience.others && (
              <p>
                Only named viewers and editors can be added here. Other access, including links and
                groups, stays as it is.
              </p>
            )}
            {!audience.people.length && (
              <p>
                There are no named viewers or editors to add. Open the {what} to change sharing.
              </p>
            )}
          </>
        )}
        {busy && (
          <p role="status">{!audience ? "Checking the folder…" : "Checking document access…"}</p>
        )}
        {missed.length > 0 && <MissedNotice offer={offer} />}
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
            (retry || audience.people.length > 0) && (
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
