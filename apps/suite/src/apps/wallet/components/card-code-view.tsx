// AUTHORED-BY Claude Opus 5.6
"use client";
import type { WalletRecord } from "@jeswr/solid-wallet";
import { useEffect, useMemo } from "react";
import {
  CODE_RULES,
  type CodedItem,
  drawsNumber,
  parseCode,
  printedContent,
} from "../lib/card-code";
import { cardType } from "../lib/card-types";
import { code128 } from "../lib/code128";
import { Barcode } from "./barcode";
import { CodeSymbol } from "./code-symbol";

/** Keep the screen lit while someone reads it, where the browser allows. */
export function useWakeLock(needed = true) {
  useEffect(() => {
    if (!needed || !("wakeLock" in navigator)) return;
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
  }, [needed]);
}

/** What a card has to scan: its own code, or one made from its number when it has none. */
export function useCardCode(item: WalletRecord & CodedItem) {
  const type = cardType(item);
  const own = useMemo(() => parseCode(item.code), [item.code]);
  const made = useMemo(
    () => (!item.code && drawsNumber(type) ? code128(item.identifier) : undefined),
    [type, item.code, item.identifier],
  );
  return { own, made };
}

/** The code itself, with what it holds beneath it when that isn't the card's number. */
export function CardCodeView({
  item,
  own,
  made,
}: { item: WalletRecord & CodedItem } & ReturnType<typeof useCardCode>) {
  const typed = item.identifier?.replace(/\s+/g, "");
  const printed = own && CODE_RULES[own.kind].linear ? printedContent(own) : undefined;
  const written = printed !== typed && own?.content !== typed ? printed : undefined;
  return (
    <>
      {own && (
        <figure className="wallet-code">
          <CodeSymbol code={own} name={item.name} />
          {written && <figcaption>{written}</figcaption>}
        </figure>
      )}
      {made?.ok && <Barcode code={made} />}
    </>
  );
}
