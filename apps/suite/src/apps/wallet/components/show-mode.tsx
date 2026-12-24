// AUTHORED-BY Claude Opus 5.6
"use client";
import type { WalletRecord } from "@jeswr/solid-wallet";
import { Button, Dialog, DialogContent, DialogDescription, DialogTitle } from "@jeswr/suite-ui";
import { useEffect, useMemo } from "react";
import {
  CODE_RULES,
  type CodedItem,
  drawsNumber,
  parseCode,
  printedContent,
} from "../lib/card-code";
import { cardType, issuerText } from "../lib/card-types";
import { code128 } from "../lib/code128";
import { expiryAlert, expiryText } from "../lib/dates";
import { useAttachment, useBlobUrl } from "./attached-file";
import { Barcode } from "./barcode";
import { CodeSymbol } from "./code-symbol";

/** Keep the screen lit while someone reads it, where the browser allows. */
function useWakeLock() {
  useEffect(() => {
    if (!("wakeLock" in navigator)) return;
    let live = true;
    let lock: WakeLockSentinel | undefined;
    const release = () => void lock?.release().catch(() => {});
    const acquire = () => {
      if (document.visibilityState !== "visible") return;
      navigator.wakeLock.request("screen").then(
        (value) => {
          lock = value;
          if (!live) release();
        },
        () => {},
      );
    };
    acquire();
    document.addEventListener("visibilitychange", acquire);
    return () => {
      live = false;
      document.removeEventListener("visibilitychange", acquire);
      release();
    };
  }, []);
}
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
  const own = useMemo(() => parseCode(item.code), [item.code]);
  // Only a card without a code of its own gets one made from its number.
  const code = useMemo(
    () => (!item.code && drawsNumber(type) ? code128(item.identifier) : undefined),
    [type, item.code, item.identifier],
  );
  const { blob, needsConnection } = useAttachment(item.file);
  const photo = useBlobUrl(blob?.type.startsWith("image/") ? blob : undefined);
  const now = new Date();
  const expiry = expiryText(item, now);
  const spaces = /\s/.test(item.identifier ?? "");
  const typed = item.identifier?.replace(/\s+/g, "");
  const printed = own && CODE_RULES[own.kind].linear ? printedContent(own) : undefined;
  const written = printed !== typed && own?.content !== typed ? printed : undefined;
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
          {own && (
            <figure className="wallet-code">
              <CodeSymbol code={own} name={item.name} />
              {written && <figcaption>{written}</figcaption>}
            </figure>
          )}
          {code?.ok && <Barcode code={code} />}
          {item.identifier && (
            <p className="wallet-show-number" data-long={item.identifier.length > 16}>
              <span className="wallet-sr">{type.numberLabel}: </span>
              {item.identifier}
            </p>
          )}
          {code && !code.ok && <p className="wallet-show-note">{code.reason}</p>}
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
          {needsConnection && (
            <p className="wallet-show-note">
              This card has an attached file, which needs a connection to open.
            </p>
          )}
          {code?.ok && (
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
