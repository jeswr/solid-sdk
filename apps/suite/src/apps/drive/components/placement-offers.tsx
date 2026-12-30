// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3 Astra
"use client";

import { Button } from "@jeswr/suite-ui";
import { useEffect, useState, useSyncExternalStore } from "react";
import type { PodSession } from "@/lib/session/types";
import {
  currentPlacement,
  recoverPlacement,
  subscribePlacement,
  updatePlacement,
} from "../state/placement-offers";

export interface PlacementNotice {
  documentUrl?: string | undefined;
  documentTitle?: string | undefined;
  onReturn?(): void;
}

export function PlacementOffers({
  session,
  notice,
}: {
  session: PodSession;
  /** In Docs the first save can finish in the middle of a word. Only Drive asks immediately. */
  notice?: PlacementNotice;
}) {
  useEffect(() => {
    void recoverPlacement(session);
  }, [session]);
  const offer = useSyncExternalStore(
    subscribePlacement,
    () => currentPlacement(session),
    () => undefined,
  );
  // A first line can still be growing when the shortcut is made. Keep the
  // saved title with the question if it will be answered later in Drive.
  const { documentUrl, documentTitle } = notice ?? {};
  useEffect(() => {
    if (!offer || offer.busy || offer.retry || documentTitle === undefined) return;
    const [document] = offer.documents;
    const name = documentTitle || "Untitled document";
    if (
      offer.documents.length === 1 &&
      document &&
      document.url === documentUrl &&
      name !== document.name
    )
      updatePlacement(offer, { documents: [{ ...document, name }] });
  }, [offer, documentUrl, documentTitle]);

  // Losing the connection while loading this optional question must not unmount
  // the editor. Load before showing the trigger so opening never happens late.
  const [dialog, setDialog] = useState<typeof import("./placement-dialog") | null>();
  const needed = !!offer && dialog === undefined;
  useEffect(() => {
    if (needed) void import("./placement-dialog").then(setDialog, () => setDialog(null));
  }, [needed]);
  const PlacementDialog = dialog?.default;
  const question = offer && PlacementDialog && (
    <PlacementDialog session={session} offer={offer} key={offer.id} notice={notice} />
  );
  if (offer && dialog === null)
    return (
      <div
        role="status"
        className="flex items-center justify-center gap-3 bg-muted px-3 py-1 text-sm print:hidden"
      >
        Couldn’t load sharing.
        <Button variant="outline" onClick={() => setDialog(undefined)}>
          Try again
        </Button>
      </div>
    );
  return notice ? <div role="status">{question}</div> : question;
}
