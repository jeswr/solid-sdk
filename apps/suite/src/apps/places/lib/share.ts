// AUTHORED-BY Claude Opus 5.6
import { mapLinks, type PlaceData } from "@jeswr/solid-places";

/**
 * What leaves Places when a place is shared: its name, its address and a map link to its position.
 * Notes, lists and visits stay behind, and nobody gets access to the file.
 */
export function shareText({
  name,
  address,
  latitude,
  longitude,
}: Pick<PlaceData, "name" | "address" | "latitude" | "longitude">): string {
  const lines = [name, address, mapLinks(latitude, longitude).open];
  return lines.filter(Boolean).join("\n");
}
