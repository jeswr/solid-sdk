// AUTHORED-BY Claude Opus 5.6
"use client";
import { useEffect, useRef } from "react";
import type { PodSession } from "@/lib/session/types";
import { InboxOfferOnce } from "@/lib/shared/inbox-offer";
import { onInboxChange } from "@/lib/shared/inbox-setup";
import { sharedInboxStore } from "@/lib/shared/inbox-store";

/** Whether other people's apps can leave this account a notice, such as an owner's answer. */
export async function canBeTold(session: PodSession): Promise<boolean> {
  return (await sharedInboxStore(session).current()).status === "ok";
}

/**
 * Where someone does something that others may answer: asking for access, or sending a link that
 * a person without access may ask about. Nothing is set up unless they press the button.
 */
export function NoticesOffer({
  session,
  onReady,
}: {
  session: PodSession;
  /** Notices were turned on while this was shown. */
  onReady?: (() => void) | undefined;
}) {
  const ready = useRef(onReady);
  ready.current = onReady;
  useEffect(() => {
    let shown = true;
    const stop = onInboxChange(
      () => void canBeTold(session).then((on) => shown && on && ready.current?.()),
    );
    return () => {
      shown = false;
      stop();
    };
  }, [session]);
  return <InboxOfferOnce session={session} />;
}
