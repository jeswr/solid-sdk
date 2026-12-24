// AUTHORED-BY Claude Opus 5.6
"use client";
import type { WalletRecord } from "@jeswr/solid-wallet";
import { Button, Dialog, DialogContent, DialogDescription, DialogTitle } from "@jeswr/suite-ui";
import { useEffect, useMemo } from "react";
import { cardType, issuerText } from "../lib/card-types";
import { code128 } from "../lib/code128";
import { expiryAlert, expiryText } from "../lib/dates";
import { useAttachment, useBlobUrl } from "./attached-file";
import { Barcode } from "./barcode";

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
  item: WalletRecord;
  close: () => void;
  focusCard: () => void;
}) {
  useWakeLock();
  const type = cardType(item);
  const code = useMemo(
    () => (type.scannable ? code128(item.identifier) : undefined),
    [type, item.identifier],
  );
  const { blob } = useAttachment(item.file);
  const photo = useBlobUrl(blob?.type.startsWith("image/") ? blob : undefined);
  const now = new Date();
  const expiry = expiryText(item, now);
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
          {code?.ok && <Barcode code={code} />}
          {item.identifier && (
            <p className="wallet-show-number" data-long={item.identifier.length > 16}>
              <span className="wallet-sr">{type.numberLabel}: </span>
              {item.identifier}
            </p>
          )}
          {code && !code.ok && <p className="wallet-show-note">{code.reason}</p>}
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
