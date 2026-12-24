// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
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
import { Copy, Eye, EyeOff, Pencil, ScanBarcode, Trash2, TriangleAlert } from "lucide-react";
import { useState } from "react";
import { type CodedItem, showsCode } from "../lib/card-code";
import { cardType, issuerText, numberTail, ownTags } from "../lib/card-types";
import { expiryAlert, expiryText, longDate } from "../lib/dates";
import { useWallet } from "../state/wallet-context";
import { AttachedFile } from "./attached-file";
import { CardFace } from "./card-face";
import { useCodesOffline } from "./code-symbol";
import { CredentialSection } from "./credential-check";
import { RenewalReminder } from "./renewal-reminder";
import { usePodAccess } from "./use-pod-access";

/** One card opened large: its number to read, copy or hold up, then everything else about it. */
export function ItemDetail({
  item,
  close,
  edit,
  remove,
  show,
  onChecked,
  focusCard,
}: {
  item: WalletRecord & CodedItem;
  close: () => void;
  edit: () => void;
  remove: () => void;
  show: () => void;
  onChecked: (state: CredentialCheck["state"]) => void;
  focusCard: () => void;
}) {
  const { snapshot } = useWallet();
  const { online, reason } = usePodAccess();
  const type = cardType(item);
  useCodesOffline(!!item.code);
  const [visible, setVisible] = useState(!type.secret);
  const locked = snapshot.busy.includes(item.url);
  const now = new Date();
  const alert = expiryAlert(item, now);
  const expiry = expiryText(item, now);
  const claimed = !!item.credential;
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
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          focusCard();
        }}
      >
        <DialogTitle>{item.name}</DialogTitle>
        <DialogDescription className="wallet-sr">{type.label}</DialogDescription>
        <div className="wallet-detail">
          <CardFace type={type} size="large">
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
            {(item.identifier || item.file || item.code) && (
              <Button onClick={show}>
                <ScanBarcode aria-hidden="true" />
                {item.code && showsCode(item)
                  ? "Show code"
                  : showsCode(item)
                    ? "Show barcode"
                    : "Show full screen"}
              </Button>
            )}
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
          {alert && !claimed && (
            <p className="wallet-warning" data-alert={alert}>
              <TriangleAlert size={18} aria-hidden="true" />
              <span>
                <b>{expiry}.</b>
                {type.id === "passport" &&
                  alert === "soon" &&
                  " Some countries ask for six months left on a passport."}
              </span>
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
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
          )}
          {item.file && <AttachedFile item={item} />}
          <OnlineGate online={online} reason={reason}>
            <fieldset className="wallet-row wallet-detail-foot">
              <Button variant="outline" onClick={edit} disabled={locked}>
                <Pencil aria-hidden="true" /> Edit
              </Button>
              {item.expires && !type.dated && (
                <RenewalReminder item={{ ...item, expires: item.expires }} />
              )}
              <Button variant="ghost" className="wallet-delete" onClick={remove} disabled={locked}>
                <Trash2 aria-hidden="true" /> Delete
              </Button>
            </fieldset>
          </OnlineGate>
          {(item.file || item.credential) && (
            <p className="wallet-muted">
              Deleting removes the card. The attached {item.credential ? "credential" : "file"}{" "}
              stays in your Drive, in the wallet folder.
            </p>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
