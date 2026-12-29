// AUTHORED-BY Claude Opus 5.6
/** Telling a Slides presentation in somebody else's pod from any other file. */
import { parseRdf } from "@jeswr/fetch-rdf";
import type { DriveClient } from "../client/client";

/** The presentation's title. Rejects when the file isn't a presentation, or it can't be read. */
export async function readDeckTitle(
  client: Pick<DriveClient, "read">,
  url: string,
): Promise<string> {
  // Drive needs the presentation format only once somebody opens one.
  const [{ DECK_BYTE_LIMIT, parseDeck }, { UNTITLED }] = await Promise.all([
    import("@jeswr/solid-slides"),
    import("../../../slides/lib/templates"),
  ]);
  const body = await client.read(url, { limit: DECK_BYTE_LIMIT });
  const deck = parseDeck(url, await parseRdf(await body.text(), body.type, { baseIRI: url }));
  if (!deck) throw new TypeError("This file is not a presentation");
  return deck.name.trim() || UNTITLED;
}
