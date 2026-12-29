// AUTHORED-BY Claude Opus 5.6
/** Longer than any address; a map service gets no more of a place than this. */
const LONGEST = 300;

/**
 * Links that ask a map service for the way to a place written in words: the services Places
 * offers. Following one tells it the place. None for a meeting address, which is a link already.
 */
export function directionsTo(place: string): { name: string; href: string }[] {
  if (/https?:\/\//i.test(place)) return [];
  const words = Array.from(place.trim().replace(/\s*\n\s*/g, ", "))
    .slice(0, LONGEST)
    .join("")
    .toWellFormed();
  if (!words) return [];
  const to = encodeURIComponent(words);
  return [
    { name: "Google Maps", href: `https://www.google.com/maps/dir/?api=1&destination=${to}` },
    { name: "Apple Maps", href: `https://maps.apple.com/?daddr=${to}` },
    { name: "OpenStreetMap", href: `https://www.openstreetmap.org/directions?to=${to}` },
  ];
}
