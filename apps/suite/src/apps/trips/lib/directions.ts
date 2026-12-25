// AUTHORED-BY Claude Opus 5.6
import type { Reservation } from "@jeswr/solid-trips";
import { placeOf } from "./calendar-entries";

/** Where someone has to get to for a booking: the venue, or where a journey or a hire begins. */
export const meetingPoint = (item: Reservation): string | undefined =>
  placeOf(item) ??
  ([item.from ?? item.fromCode, item.fromAddress].filter(Boolean).join(", ") || undefined);
/** Plain links to other sites. Following one tells that site the place and nothing else. */
export function directionsTo(place: string): { name: string; href: string }[] {
  const to = encodeURIComponent(place);
  return [
    { name: "OpenStreetMap", href: `https://www.openstreetmap.org/directions?to=${to}` },
    { name: "Google Maps", href: `https://www.google.com/maps/dir/?api=1&destination=${to}` },
    { name: "Apple Maps", href: `https://maps.apple.com/?daddr=${to}` },
  ];
}
