// AUTHORED-BY Claude Opus 5.6
/**
 * Pod items named in the agent's messages. The one place in the agent that knows how such a name
 * is written and which page of the suite opens it.
 */
import { isWithinPodScope } from "@jeswr/guarded-fetch";
import { type ChipRef, chipHref, chipIri, chipText, textChips } from "@jeswr/suite-sdk/chips/core";
import { suitePageFor } from "../../../lib/pod-links";
import { encodeRef } from "../../../lib/refs";

export type { ChipKind } from "@jeswr/suite-sdk/chips/core";
export { chipText };

export type TextPart = string | ChipRef;
/** A message as plain text and the pod items it names. Nothing else in it is ever interpreted. */
export function messageParts(text: string): TextPart[] {
  const parts: TextPart[] = [];
  let from = 0;
  for (const chip of textChips(text)) {
    if (chip.from > from) parts.push(text.slice(from, chip.from));
    parts.push(chip.ref);
    from = chip.to;
  }
  if (from < text.length) parts.push(text.slice(from));
  return parts;
}
export const plainText = (text: string) =>
  messageParts(text)
    .map((part) => (typeof part === "string" ? part : part.label))
    .join("");

/**
 * The suite's own page for an item in the owner's pod. Undefined for everything else, so a
 * message can never carry a link out of the app.
 */
export function pageFor(ref: ChipRef, storage: string): string | undefined {
  if (!chipIri(ref.iri) || !isWithinPodScope(storage, ref.iri)) return undefined;
  const href = suitePageFor(ref, storage) ?? chipHref(ref, encodeRef);
  return /^\/(?!\/)/.test(href) ? href : undefined;
}
