// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
"use client";
import type { CredentialCheck, WalletRecord } from "@jeswr/solid-wallet";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  toast,
} from "@jeswr/suite-ui";
import { OnlineGate } from "@jeswr/suite-ui/sync";
import {
  Archive,
  ArchiveRestore,
  Copy,
  Eye,
  EyeOff,
  Maximize2,
  Pencil,
  ScanBarcode,
  Trash2,
  TriangleAlert,
} from "lucide-react";
import { useId, useRef, useState } from "react";
import { AddToCalendar } from "@/apps/calendar/components/add-to-calendar";
import { ticketEntry } from "../lib/calendar-entry";
import { type CodedItem, showsCode } from "../lib/card-code";
import { cardType, issuerText, numberTail, ownTags } from "../lib/card-types";
import { expiryAlert, expiryText, longDate } from "../lib/dates";
import { whyFileStays } from "../lib/files";
import { noteLinks } from "../lib/note-links";
import { readTicket } from "../lib/ticket";
import { useWallet } from "../state/wallet-context";
import { DELETE_UNDO_SECONDS } from "../state/wallet-state";
import { AttachedFile } from "./attached-file";
import { CardCodeView, useCardCode, useWakeLock } from "./card-code-view";
import { CardFace } from "./card-face";
import { useCodesOffline } from "./code-symbol";
import { CredentialSection } from "./credential-check";
import { RenewalReminder } from "./renewal-reminder";
import { ShareCode } from "./share-code";
import { usePodAccess } from "./use-pod-access";

/** One card opened large: its number to read, copy or hold up, then everything else about it. */
export function ItemDetail({
  item,
  close,
  edit,
  renew,
  remove,
  show,
  archive,
  onChecked,
  focusCard,
  cameFrom,
}: {
  item: WalletRecord & CodedItem;
  close: () => void;
  edit: () => void;
  /** Opens the form for the card that takes this one's place. */
  renew: () => void;
  remove: () => void;
  show: () => void;
  archive?: { archived: boolean; change: (next: boolean) => boolean };
  onChecked: (state: CredentialCheck["state"]) => void;
  focusCard: () => void;
  /** Back from the form this opened ("edit" or "renew"): the keyboard carries on from its button. */
  cameFrom?: string | null;
}) {
  const { session, snapshot } = useWallet();
  const { online, reason } = usePodAccess();
  const type = cardType(item);
  useCodesOffline(!!item.code);
  const { own, made } = useCardCode(item);
  const scans = showsCode(item) && (!!own || !!made?.ok);
  useWakeLock(scans);
  const editButton = useRef<HTMLButtonElement>(null);
  const renewButton = useRef<HTMLButtonElement>(null);
  const [visible, setVisible] = useState(!type.secret);
  const hint = useId();
  const deletion = useId();
  const [archiveError, setArchiveError] = useState(false);
  const entry = ticketEntry(item);
  const locked = snapshot.busy.includes(item.url);
  const now = new Date();
  const alert = expiryAlert(item, now);
  const expiry = expiryText(item, now);
  const claimed = !!item.credential;
  const ticket = type.dated && readTicket(item.notes);
  const stays =
    item.file && whyFileStays({ ...item, file: item.file }, snapshot, session.storageUrl);
  const tail = numberTail(item.identifier);
  const fields = [
    ["Valid from", item.validFrom && longDate(item.validFrom)],
    [type.dated ? "Date" : "Expires", item.expires && longDate(item.expires)],
    ["Tags", ownTags(item).join(", ")],
    ["Notes", item.notes],
  ].filter((field): field is [string, string] => !!field[1]);
  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent
        className="wallet-dialog"
        onOpenAutoFocus={(event) => {
          if (cameFrom !== "edit" && cameFrom !== "renew") return;
          // A card that has been renewed no longer asks for it.
          const button = (cameFrom === "renew" && renewButton.current) || editButton.current;
          if (!button) return;
          event.preventDefault();
          button.focus();
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          focusCard();
        }}
      >
        <DialogTitle>{item.name}</DialogTitle>
        <DialogDescription className="wallet-sr">{type.label}</DialogDescription>
        <div className="wallet-detail">
          {scans && (
            <div className="wallet-detail-code">
              <CardCodeView item={item} own={own} made={made} />
            </div>
          )}
          <CardFace type={type} size="large">
            {ticket && <TicketLine {...ticket} />}
            {item.identifier && (
              <div className="wallet-face-number">
                <span>{type.numberLabel}</span>
                <strong data-long={item.identifier.length > 16}>
                  {visible ? item.identifier : tail ? `•••• ${tail}` : "••••••"}
                </strong>
              </div>
            )}
            <div className="wallet-face-bottom">
              <span>
                {issuerText(item.issuerName)}
                {item.holderName && <b>{item.holderName}</b>}
              </span>
              {/* An alert has its own line below. */}
              {expiry && !claimed && !alert && <span>{expiry}</span>}
            </div>
          </CardFace>
          <div className="wallet-row wallet-card-actions">
            {(item.identifier ||
              item.file ||
              item.code ||
              (ticket && (ticket.time || ticket.seat || ticket.gate))) && (
              <Button onClick={show}>
                {showsCode(item) ? (
                  <ScanBarcode aria-hidden="true" />
                ) : (
                  <Maximize2 aria-hidden="true" />
                )}
                {item.code && showsCode(item)
                  ? "Show code"
                  : showsCode(item)
                    ? "Show barcode"
                    : "Show full screen"}
              </Button>
            )}
            {scans && <ShareCode item={item} own={own} made={made} visible={visible} />}
            {item.identifier && (
              <>
                <Button
                  variant="outline"
                  onClick={() =>
                    void (async () =>
                      navigator.clipboard.writeText(item.identifier as string))().then(
                      () => toast.success(`${type.numberLabel} copied`),
                      () => toast.error("Couldn't copy. Show the number and copy it by hand."),
                    )
                  }
                >
                  <Copy aria-hidden="true" /> Copy number
                </Button>
                <Button
                  variant="outline"
                  aria-pressed={visible}
                  onClick={() => setVisible((value) => !value)}
                >
                  {visible ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
                  {visible ? "Hide number" : "Show number"}
                </Button>
              </>
            )}
          </div>
          {scans && (
            <p className="wallet-muted">
              Anyone you give the {own ? "code" : "barcode"} to can use it as you do.
            </p>
          )}
          {alert && !claimed && (
            <p className="wallet-warning" data-alert={alert}>
              <TriangleAlert size={18} aria-hidden="true" />
              <span>
                <b>{expiry}.</b>
                {type.id === "passport" &&
                  alert === "soon" &&
                  " Some countries ask for six months left on a passport."}
              </span>
              <OnlineGate online={online} reason={reason}>
                <Button
                  ref={renewButton}
                  variant="outline"
                  size="sm"
                  onClick={renew}
                  disabled={locked}
                >
                  Enter the new one
                </Button>
              </OnlineGate>
            </p>
          )}
          {item.credential && (
            <CredentialSection
              item={{ ...item, credential: item.credential }}
              onChecked={onChecked}
            />
          )}
          {fields.length > 0 && (
            <dl className="wallet-fields">
              {fields.map(([label, value]) => (
                <div key={label} data-wide={label === "Notes"}>
                  <dt>{label}</dt>
                  <dd>
                    {label === "Notes"
                      ? noteLinks(value).map(({ href, text, offset }) =>
                          href ? (
                            <a
                              href={href}
                              key={offset}
                              rel="noopener noreferrer"
                              aria-label={
                                href.startsWith("tel:")
                                  ? `Call ${text}`
                                  : href.startsWith("mailto:")
                                    ? `Email ${text}`
                                    : undefined
                              }
                            >
                              {text}
                            </a>
                          ) : (
                            text
                          ),
                        )
                      : value}
                  </dd>
                </div>
              ))}
            </dl>
          )}
          {item.file && <AttachedFile item={item} />}
          <OnlineGate online={online} reason={reason}>
            <fieldset className="wallet-row wallet-detail-foot">
              <Button ref={editButton} variant="outline" onClick={edit} disabled={locked}>
                <Pencil aria-hidden="true" /> Edit
              </Button>
              {item.expires && !type.dated && (
                <RenewalReminder item={{ ...item, expires: item.expires }} />
              )}
              {entry && <AddToCalendar session={session} entries={[entry]} disabled={locked} />}
              <Button
                variant="ghost"
                className="wallet-delete"
                onClick={() => !locked && online && remove()}
                disabled={locked}
                aria-describedby={deletion}
              >
                <Trash2 aria-hidden="true" /> Delete
              </Button>
            </fieldset>
          </OnlineGate>
          <p id={deletion} className="wallet-muted">
            {(item.file || item.credential) && (
              <>
                Deleting removes the card{item.file && !stays && " and its attached file"}.
                {stays && ` Its attached file stays, because ${stays}.`}
                {item.credential &&
                  " The attached credential stays in your Drive, in the wallet folder."}{" "}
              </>
            )}
            You can undo a deletion for {DELETE_UNDO_SECONDS} seconds or until you leave Wallet.
            After that, this can't be undone.
          </p>
          {archive && (
            <div className="wallet-archive-choice">
              <Button
                variant="outline"
                aria-describedby={hint}
                disabled={locked}
                onClick={() => {
                  if (!locked) setArchiveError(!archive.change(!archive.archived));
                }}
              >
                {archive.archived ? (
                  <ArchiveRestore aria-hidden="true" />
                ) : (
                  <Archive aria-hidden="true" />
                )}
                {archive.archived ? "Return to Wallet" : "Archive on this device"}
              </Button>
              <p id={hint} role="status" className="wallet-muted">
                {archive.archived
                  ? "In Archive on this device until you sign out. Your pod still has the card."
                  : "Hide this card and its Wallet expiry alerts here until you sign out. Your pod keeps the card."}
              </p>
              {archiveError && (
                <p role="alert">
                  Couldn't change the archive. Check this device's storage and try again.
                </p>
              )}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function TicketLine({ time, gate, seat }: ReturnType<typeof readTicket>) {
  if (!time && !seat && !gate) return null;
  return (
    <div className="wallet-ticket-line">
      {time && <strong>{time}</strong>}
      {gate && <span>Gate {gate}</span>}
      {seat && <span>Seat {seat}</span>}
    </div>
  );
}
