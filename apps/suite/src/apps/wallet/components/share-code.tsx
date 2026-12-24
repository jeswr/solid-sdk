// AUTHORED-BY Claude Opus 5.6
"use client";
import type { WalletRecord } from "@jeswr/solid-wallet";
import { Button, toast } from "@jeswr/suite-ui";
import { Share2 } from "lucide-react";
import { useState } from "react";
import { drawCode } from "../lib/code-engine";
import { codePicture, sharePicture } from "../lib/share-code";
import type { useCardCode } from "./card-code-view";

/** Gives a card's code to someone else as a picture: a partner at the till, a friend at the door. */
export function ShareCode({
  item,
  own,
  made,
}: { item: WalletRecord } & ReturnType<typeof useCardCode>) {
  const [busy, setBusy] = useState(false);
  const what = own ? "code" : "barcode";
  async function share() {
    setBusy(true);
    try {
      const drawing = own
        ? await drawCode(own)
        : made?.ok && { shape: "bars" as const, bars: made };
      if (!drawing || drawing.shape === "none") throw new Error("The code can't be drawn");
      const done = await sharePicture(
        await codePicture(drawing, item.name, item.identifier),
        item.name,
      );
      if (done === "saved")
        toast.success(`Saved a picture of the ${what}. Anyone who has it can use it.`);
    } catch {
      toast.error(`Couldn't make a picture of the ${what}. Show it on this screen instead.`);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Button variant="outline" disabled={busy} onClick={() => void share()}>
      <Share2 aria-hidden="true" /> Share {what}
    </Button>
  );
}
