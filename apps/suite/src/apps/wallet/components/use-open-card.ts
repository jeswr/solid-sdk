// AUTHORED-BY Claude Opus 5.6
"use client";
import type { WalletRecord } from "@jeswr/solid-wallet";
import { usePathname, useSearchParams } from "next/navigation";
import { useCallback, useRef } from "react";

const PARAM = "card";
/** The name a card goes by in an address: its file name, unique within the wallet folder. */
export const cardRef = (item: Pick<WalletRecord, "url">): string =>
  item.url.split("/").at(-1) as string;

/** The open card lives in the address, so the phone's back button closes it and links work. */
export function useOpenCard() {
  const pathname = usePathname();
  const ref = useSearchParams().get(PARAM);
  const pushed = useRef(false);
  const open = useCallback(
    (item: Pick<WalletRecord, "url">) => {
      const query = new URLSearchParams(window.location.search);
      const replacing = query.has(PARAM);
      query.set(PARAM, cardRef(item));
      const href = `${pathname}?${query}`;
      if (replacing) window.history.replaceState(null, "", href);
      else {
        pushed.current = true;
        window.history.pushState(null, "", href);
      }
    },
    [pathname],
  );
  const close = useCallback(() => {
    if (pushed.current) {
      pushed.current = false;
      window.history.back();
      return;
    }
    const query = new URLSearchParams(window.location.search);
    query.delete(PARAM);
    window.history.replaceState(null, "", `${pathname}${query.size ? `?${query}` : ""}`);
  }, [pathname]);
  return { ref, open, close };
}
