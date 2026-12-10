// AUTHORED-BY Codex GPT-6

export type AnimationState = "animated" | "still" | "unknown";
export const SNIFF_WINDOW = 64 * 1024;

const tag = (view: DataView, at: number): string =>
  String.fromCharCode(
    view.getUint8(at),
    view.getUint8(at + 1),
    view.getUint8(at + 2),
    view.getUint8(at + 3),
  );

/** Inspect ftyp once per call. Undefined means the box supplies no trustworthy AVIF brand. */
export function avifAnimation(head: Uint8Array, size: number): AnimationState | undefined {
  const view = new DataView(head.buffer, head.byteOffset, Math.min(head.length, SNIFF_WINDOW));
  if (view.byteLength < 8 || tag(view, 4) !== "ftyp") return undefined;
  let end = view.getUint32(0);
  let start = 8;
  if (end === 1) {
    if (view.byteLength < 16 || view.getUint32(8) !== 0) return undefined;
    start = 16;
    end = view.getUint32(12);
  } else if (end === 0) {
    end = size;
  }
  if (end < start + 8 || end > size || (end - start) % 4 !== 0) return undefined;
  let avif = false;
  for (let at = start; at + 4 <= Math.min(end, view.byteLength); at += 4) {
    if (at === start + 4) continue; // minor version
    const brand = tag(view, at);
    if (brand === "avis") return "animated";
    if (brand === "avif") avif = true;
  }
  if (!avif) return undefined;
  return end <= view.byteLength ? "still" : "unknown";
}

function pngAnimation(view: DataView, size: number): AnimationState {
  // Skip chunk payloads and CRCs. The first IDAT settles the question even for a large image.
  for (let at = 8; at + 8 <= view.byteLength; ) {
    const length = view.getUint32(at);
    const end = at + 12 + length;
    if (end > size) return "unknown";
    switch (tag(view, at + 4)) {
      case "acTL":
        return length === 8 ? "animated" : "unknown";
      case "IDAT":
        return "still";
      case "IEND":
        return "unknown";
    }
    at = end;
  }
  return "unknown";
}

function webpAnimation(view: DataView, size: number): AnimationState {
  if (view.byteLength < 12) return "unknown";
  const end = 8 + view.getUint32(4, true);
  if (end <= 12 || end > size) return "unknown";
  let at = 12;
  while (at < end) {
    if (at + 8 > Math.min(view.byteLength, end)) return "unknown";
    const length = view.getUint32(at + 4, true);
    const next = at + 8 + length + (length % 2);
    if (next > end) return "unknown";
    const type = tag(view, at);
    if (type === "ANIM" || type === "ANMF") return "animated";
    if (type === "VP8X") {
      if (length !== 10 || at + 8 >= view.byteLength) return "unknown";
      if (view.getUint8(at + 8) & 2) return "animated";
    }
    at = next;
  }
  return "still";
}

/** Called after image admission. GIF records the same evidence during its required frame walk. */
export function imageAnimation(type: string, head: Uint8Array, size: number): AnimationState {
  const view = new DataView(head.buffer, head.byteOffset, Math.min(head.length, SNIFF_WINDOW));
  switch (type) {
    case "image/avif":
      return avifAnimation(head, size) ?? "unknown";
    case "image/png":
      return pngAnimation(view, size);
    case "image/webp":
      return webpAnimation(view, size);
    case "image/jpeg":
      return "still";
    default:
      return "unknown";
  }
}
