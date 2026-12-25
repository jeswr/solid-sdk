// AUTHORED-BY GPT-6.3 Astra
/** Windows reserves these names, including when they have an extension. */
const RESERVED = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;

/** A title can come from another person's sheet. Keep the extension visible and
 * leave space for a suffix such as " (200).csv" within a 255-byte file name. */
export function downloadBase(title: string, fallback: string) {
  const clean = title
    .replace(/[\\/<>:"|?*\p{Cc}\p{Cs}\p{Bidi_Control}]/gu, "-")
    .replace(/^[.\s]+|[.\s]+$/g, "");
  const { read } = new TextEncoder().encodeInto(clean, new Uint8Array(240));
  const name = clean.slice(0, read).trimEnd() || fallback;
  return RESERVED.test(name) ? `_${name}` : name;
}
