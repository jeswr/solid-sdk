// AUTHORED-BY Claude Opus 5.6
"use client";
import { MapPin } from "lucide-react";
import { useEffect, useState } from "react";
import { OpenedFromOthers } from "@/components/opened-from-others";
import { withdrawAgreement } from "@/lib/other-pods/agreements";
import { forgetOpenedItem, type OpenedItem, readOpenedItems } from "@/lib/other-pods/opened-items";
import type { PodSession } from "@/lib/session/pod-session";
import { sharedTripHref } from "../lib/address";
import { rememberBookings, sharedTripsKey } from "../lib/shared";

const device = () => window.localStorage;
/** The trips this account has opened from other people, to find them again. */
export function OpenedTrips({ session }: { session: Pick<PodSession, "webId" | "storageUrl"> }) {
  const { webId } = session;
  const [items, setItems] = useState<OpenedItem[]>([]);
  const key = sharedTripsKey(webId);
  useEffect(() => setItems(readOpenedItems(device, key)), [key]);
  if (!items.length) return null;
  return (
    <section className="tr-opened" aria-labelledby="tr-opened-title">
      <h2 id="tr-opened-title">Opened from other people</h2>
      <OpenedFromOthers
        items={items}
        href={sharedTripHref}
        untitled="Untitled trip"
        icon={<MapPin size={18} aria-hidden="true" />}
        onForget={(url) => {
          const left = forgetOpenedItem(device, key, url);
          rememberBookings(device, webId, left);
          withdrawAgreement(session, url);
          setItems(left);
        }}
      />
    </section>
  );
}
