// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
"use client";
import type { WalletRecord } from "@jeswr/solid-wallet";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  PreviewPane,
} from "@jeswr/suite-ui";
import type { CodedItem } from "../lib/card-code";
import { cardType, issuerText } from "../lib/card-types";
import { expiryAlert, expiryText } from "../lib/dates";
import { readTicket } from "../lib/ticket";
import { useAttachment, useBlobUrl } from "./attached-file";
import { CardCodeView, useCardCode, useWakeLock } from "./card-code-view";

/** One card, filling the screen in black on white, to hold up at a counter or a door. */
export function ShowMode({
  item,
  close,
  focusCard,
}: {
  item: WalletRecord & CodedItem;
  close: () => void;
  focusCard: () => void;
}) {
  useWakeLock();
  const type = cardType(item);
  const { own, made } = useCardCode(item);
  const { blob, needsConnection, error, retry } = useAttachment(item.file);
  const photo = useBlobUrl(blob?.type.startsWith("image/") ? blob : undefined);
  const now = new Date();
  const expiry = expiryText(item, now);
  const ticket = type.dated ? readTicket(item.notes) : undefined;
  const spaces = /\s/.test(item.identifier ?? "");
  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent
        className="wallet-show"
        showCloseButton={false}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          focusCard();
        }}
      >
        <header>
          <div>
            <DialogTitle>{item.name}</DialogTitle>
            <DialogDescription>{issuerText(item.issuerName) ?? type.label}</DialogDescription>
          </div>
          <Button variant="outline" onClick={close}>
            Done
          </Button>
        </header>
        <div className="wallet-show-body">
          <CardCodeView item={item} own={own} made={made} />
          {item.identifier && (
            <p className="wallet-show-number" data-long={item.identifier.length > 12}>
              <span className="wallet-sr">{type.numberLabel}: </span>
              {item.identifier}
            </p>
          )}
          {made && !made.ok && <p className="wallet-show-note">{made.reason}</p>}
          {item.code && !own && (
            <p className="wallet-show-note">
              This card has a kind of code Wallet can't draw. Edit the card to scan it again.
            </p>
          )}
          {!item.code && type.ownCode && (
            <p className="wallet-show-note">
              To hold up its code here, edit the card and scan it from your ticket.
            </p>
          )}
          <dl>
            {ticket?.time && (
              <div>
                <dt>Time</dt>
                <dd>{ticket.time}</dd>
              </div>
            )}
            {ticket?.gate && (
              <div>
                <dt>Gate</dt>
                <dd>{ticket.gate}</dd>
              </div>
            )}
            {ticket?.seat && (
              <div>
                <dt>Seat</dt>
                <dd>{ticket.seat}</dd>
              </div>
            )}
            {item.holderName && (
              <div>
                <dt>Name</dt>
                <dd>{item.holderName}</dd>
              </div>
            )}
            {expiry && (
              <div data-alert={expiryAlert(item, now) === "expired"}>
                <dt>{type.dated ? "Date" : "Expiry"}</dt>
                <dd>{expiry}</dd>
              </div>
            )}
          </dl>
          {photo && (
            // biome-ignore lint/performance/noImgElement: a private file held in memory, which the image optimiser cannot fetch
            <img src={photo} alt={`Attached to ${item.name}`} />
          )}
          {blob?.type === "application/pdf" && (
            <PreviewPane source={{ name: item.name, blob, contentType: blob.type }} />
          )}
          {error && (
            <div role="alert" className="wallet-show-note">
              <p>
                {error === "forbidden"
                  ? "You don't have access to the attached file."
                  : "Couldn't open the attached file."}
              </p>
              <Button variant="outline" onClick={retry}>
                Try again
              </Button>
            </div>
          )}
          {needsConnection && (
            <p className="wallet-show-note">
              This card has an attached file, which needs a connection to open.
            </p>
          )}
          {item.file && !needsConnection && !blob && !error && (
            <p role="status" className="wallet-show-note">
              Opening the attached file…
            </p>
          )}
          {made?.ok && (
            <p className="wallet-show-note">
              Your number as a Code 128 barcode{spaces ? ", without the spaces" : ""}. If the reader
              doesn't take it, show the number.
            </p>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
