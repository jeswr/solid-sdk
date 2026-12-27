// AUTHORED-BY Codex GPT-6
"use client";

import { lazy, Suspense, useEffect, useSyncExternalStore } from "react";
import type { PodSession } from "@/lib/session/types";
import { currentPlacement, recoverPlacement, subscribePlacement } from "../state/placement-offers";

const PlacementDialog = lazy(() => import("./placement-dialog"));

export function PlacementOffers({ session }: { session: PodSession }) {
  useEffect(() => {
    void recoverPlacement(session);
  }, [session]);
  const offer = useSyncExternalStore(
    subscribePlacement,
    () => currentPlacement(session),
    () => undefined,
  );
  return offer ? (
    <Suspense>
      <PlacementDialog session={session} offer={offer} key={offer.id} />
    </Suspense>
  ) : null;
}
