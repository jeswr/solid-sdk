// AUTHORED-BY Claude Fable 5.2
/**
 * TEST-ONLY reference: how the Garmin adapter read GPX tracks before the in-place reader
 * (`src/garmin/gpx.ts`), as a block extraction over the whole text with the flat XML reader's
 * original regular expressions (`./mini-xml-main.ts`). It reports what it reads through the
 * production visitor, so the two readers can be compared call for call.
 */
import type { GpxTrackVisitor } from "../src/garmin/gpx.js";
import { extractBlocks, firstTagText } from "./mini-xml-main.js";

export function readGpxTracksMain(xml: string, maxPoints: number, visitor: GpxTrackVisitor): void {
  for (const trk of extractBlocks(xml, "trk", 50)) {
    const name = firstTagText(trk.inner, "name");
    const type = firstTagText(trk.inner, "type");
    let points = 0;
    for (const pt of extractBlocks(trk.inner, "trkpt", maxPoints)) {
      points++;
      visitor.point(pt.attrs, firstTagText(pt.inner, "time"));
    }
    visitor.track(name, type, points);
  }
}
