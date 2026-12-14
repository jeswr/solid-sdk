// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.5
import type { Node } from "@tiptap/pm/model";
import type { EditorState } from "@tiptap/pm/state";
import {
  absolutePositionToRelativePosition,
  relativePositionToAbsolutePosition,
  ySyncPluginKey,
} from "@tiptap/y-tiptap";
import { decodeRelativePosition, encodeRelativePosition } from "yjs";
import { reanchor } from "../anchoring";
import type { CommentAnchor } from "../model/comments";

export interface CommentRange {
  from: number;
  to: number;
}
function encode(position: ReturnType<typeof absolutePositionToRelativePosition>): string {
  return btoa(String.fromCharCode(...encodeRelativePosition(position)));
}
function decode(value: string) {
  return decodeRelativePosition(Uint8Array.from(atob(value), (char) => char.charCodeAt(0)));
}
export function captureCommentAnchor(
  state: EditorState,
  { from, to }: CommentRange = state.selection,
): CommentAnchor {
  const exact = state.doc.textBetween(from, to, "\n", "\ufffc");
  if (from === to || !exact.trim()) throw new Error("Select text to comment on.");
  const sync = ySyncPluginKey.getState(state);
  if (!sync?.binding) throw new Error("The document is still syncing. Try again.");
  return {
    exact,
    prefix: Array.from(state.doc.textBetween(0, from, "\n", "\ufffc"))
      .slice(-32)
      .join(""),
    suffix: Array.from(state.doc.textBetween(to, state.doc.content.size, "\n", "\ufffc"))
      .slice(0, 32)
      .join(""),
    start: encode(absolutePositionToRelativePosition(from, sync.type, sync.binding.mapping)),
    end: encode(absolutePositionToRelativePosition(to, sync.type, sync.binding.mapping)),
  };
}
interface Projection {
  text: string;
  /** Document position of every UTF-16 unit of `text`. */
  positions: number[];
  /** Code points of `text`, built on first fuzzy use. */
  points?: string[];
  /** UTF-16 offset of every code point, plus the end of the text. */
  offsets?: number[];
}
// Documents are immutable, so one projection serves every comment resolved against it.
const projections = new WeakMap<Node, Projection>();
/** A text projection with explicit offsets; inline formatting never splits a quote. */
function project(doc: Node): Projection {
  const cached = projections.get(doc);
  if (cached) return cached;
  let text = "";
  const positions: number[] = [];
  doc.descendants((node, pos) => {
    if (node.isTextblock && text.length) {
      text += "\n";
      positions.push(pos);
    }
    if (node.isText) {
      const value = node.text as string;
      text += value;
      for (let i = 0; i < value.length; i++) positions.push(pos + i);
    } else if (node.isLeaf && node.isInline) {
      text += "\ufffc";
      positions.push(pos);
    }
  });
  const projection = { text, positions };
  projections.set(doc, projection);
  return projection;
}
export function quoteRange(doc: Node, anchor: CommentAnchor): CommentRange | undefined {
  if (!anchor.exact) return undefined;
  const { text, positions } = project(doc);
  let best: CommentRange | undefined;
  let bestScore = -1;
  const { exact, prefix, suffix } = anchor;
  for (let index = text.indexOf(exact); index !== -1; index = text.indexOf(exact, index + 1)) {
    // Linear common-context lengths, compared in place (no per-match slices).
    let score = 0;
    while (
      score < prefix.length &&
      score < index &&
      text[index - 1 - score] === prefix[prefix.length - 1 - score]
    )
      score++;
    const after = index + exact.length;
    let tail = 0;
    while (
      tail < suffix.length &&
      after + tail < text.length &&
      text[after + tail] === suffix[tail]
    )
      tail++;
    score += tail;
    if (score > bestScore) {
      bestScore = score;
      best = {
        from: positions[index] as number,
        to: (positions[index + exact.length - 1] as number) + 1,
      };
    }
  }
  return best;
}
/**
 * Shorter quotes match almost anything at half similarity, so they are never guessed.
 * At half similarity an 8-code-point quote can still land on a 4-character fragment,
 * so quotes under CONTEXT_FREE_FUZZY_LENGTH must also keep some of their saved
 * prefix or suffix right next to the candidate.
 */
export const MIN_FUZZY_QUOTE_LENGTH = 8;
export const CONTEXT_FREE_FUZZY_LENGTH = 32;
const MIN_CONTEXT_AGREEMENT = 4;
const FUZZY_THRESHOLD = 0.5;
const FUZZY_RADIUS = 4096;
const MAX_FUZZY_HINTS = 8;

function occurrences(text: string, value: string, limit: number): number[] {
  const found: number[] = [];
  if (!value) return found;
  for (
    let index = text.indexOf(value);
    index !== -1 && found.length < limit;
    index = text.indexOf(value, index + 1)
  )
    found.push(index);
  return found;
}

/** The projection's code points and their UTF-16 offsets, computed once per document. */
function codePoints(projection: Projection): { points: string[]; offsets: number[] } {
  if (!projection.points || !projection.offsets) {
    const points = Array.from(projection.text);
    const offsets: number[] = [];
    let unit = 0;
    for (const point of points) {
      offsets.push(unit);
      unit += point.length;
    }
    offsets.push(unit);
    projection.points = points;
    projection.offsets = offsets;
  }
  return { points: projection.points, offsets: projection.offsets };
}

/** Code point index of a UTF-16 offset (the first code point starting at or after it). */
function codePointAt(offsets: readonly number[], unit: number): number {
  let low = 0;
  let high = offsets.length - 1;
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((offsets[middle] as number) < unit) low = middle + 1;
    else high = middle;
  }
  return low;
}

/** Code points of saved context still adjacent to a candidate range. */
function contextAgreement(
  points: readonly string[],
  { start, end }: { start: number; end: number },
  anchor: CommentAnchor,
): number {
  const prefix = Array.from(anchor.prefix);
  const suffix = Array.from(anchor.suffix);
  let before = 0;
  while (
    before < prefix.length &&
    prefix[prefix.length - 1 - before] === points[start - before - 1]
  )
    before++;
  let after = 0;
  while (after < suffix.length && suffix[after] === points[end + after]) after++;
  return before + after;
}

/**
 * Last resort (DOC-09 §7.2): the quote was edited and its Yjs identities are gone.
 * The stored anchor has no text position, so the search starts where the saved
 * prefix or suffix still occurs, then sweeps the document in bounded windows.
 */
export function fuzzyQuoteRange(doc: Node, anchor: CommentAnchor): CommentRange | undefined {
  const length = Array.from(anchor.exact).length;
  if (length < MIN_FUZZY_QUOTE_LENGTH || !anchor.exact.trim()) return undefined;
  const projection = project(doc);
  const { text, positions } = projection;
  const { points, offsets } = codePoints(projection);
  const hints = new Set<number>();
  for (const index of occurrences(text, anchor.prefix, 3))
    hints.add(codePointAt(offsets, index + anchor.prefix.length));
  for (const index of occurrences(text, anchor.suffix, 3))
    hints.add(codePointAt(offsets, index) - length);
  for (let start = 0; start < offsets.length && hints.size < MAX_FUZZY_HINTS; start += FUZZY_RADIUS)
    hints.add(start);
  // Short quotes need saved context beside the hit; a quote with no saved context cannot.
  const required =
    length < CONTEXT_FREE_FUZZY_LENGTH
      ? Math.min(MIN_CONTEXT_AGREEMENT, Array.from(anchor.prefix + anchor.suffix).length)
      : 0;
  let best: { start: number; end: number; confidence: number } | undefined;
  for (const hint of hints) {
    const start = Math.max(0, hint);
    let result: ReturnType<typeof reanchor>;
    try {
      result = reanchor(
        text,
        {
          quote: {
            type: "TextQuoteSelector",
            exact: anchor.exact,
            prefix: anchor.prefix,
            suffix: anchor.suffix,
          },
          position: { type: "TextPositionSelector", start, end: start + length },
        },
        { threshold: FUZZY_THRESHOLD, searchRadius: FUZZY_RADIUS },
      );
    } catch {
      // Malformed stored selectors leave the comment unanchored.
      return undefined;
    }
    if (
      result.status === "anchored" &&
      result.confidence > (best?.confidence ?? 0) &&
      contextAgreement(points, result.range, anchor) >= required
    )
      best = { ...result.range, confidence: result.confidence };
  }
  if (!best) return undefined;
  return {
    from: positions[offsets[best.start] as number] as number,
    to: (positions[(offsets[best.end] as number) - 1] as number) + 1,
  };
}

/**
 * Text fallbacks per document node and anchor, misses included (null). Documents are
 * immutable and the fallbacks read only the document text, so a cached answer is
 * exact; it spares the full-document fuzzy search on every render and keystroke.
 */
const fallbacks = new WeakMap<Node, Map<string, CommentRange | null>>();
function textRange(doc: Node, anchor: CommentAnchor): CommentRange | undefined {
  let cache = fallbacks.get(doc);
  if (!cache) {
    cache = new Map();
    fallbacks.set(doc, cache);
  }
  const key = JSON.stringify([anchor.exact, anchor.prefix, anchor.suffix]);
  if (cache.has(key)) return cache.get(key) ?? undefined;
  const range = quoteRange(doc, anchor) ?? fuzzyQuoteRange(doc, anchor);
  cache.set(key, range ?? null);
  return range;
}
// Keep overlapping threads independent. A copied or split mark must never
// extend a selector across unrelated text. Fall back to the original positions.
const marked = new WeakMap<Node, Map<string, CommentRange | null>>();
export function markedRange(doc: Node, url: string) {
  let ranges = marked.get(doc);
  if (!ranges) {
    const index = new Map<string, CommentRange | null>();
    doc.descendants((node, position) => {
      if (!node.isInline) return;
      for (const mark of node.marks) {
        const id = mark.attrs.id;
        if (mark.type.name !== "comment" || typeof id !== "string") continue;
        const range = index.get(id);
        if (range === null || (range && range.to !== position)) index.set(id, null);
        else index.set(id, { from: range?.from ?? position, to: position + node.nodeSize });
      }
    });
    marked.set(doc, index);
    ranges = index;
  }
  return ranges.get(url);
}
export function resolveCommentAnchor(
  state: EditorState,
  anchor: CommentAnchor,
  url?: string,
  allowTextFallback = true,
): CommentRange | undefined {
  const range = url && markedRange(state.doc, url);
  if (range && state.doc.textBetween(range.from, range.to).trim()) return range;
  const sync = ySyncPluginKey.getState(state);
  if (sync?.binding) {
    let from: number | null = null;
    let to: number | null = null;
    try {
      from = relativePositionToAbsolutePosition(
        sync.doc,
        sync.type,
        decode(anchor.start),
        sync.binding.mapping,
      );
      to = relativePositionToAbsolutePosition(
        sync.doc,
        sync.type,
        decode(anchor.end),
        sync.binding.mapping,
      );
    } catch {
      /* Invalid or retired Yjs identities fall back to the text quote. */
    }
    if (from !== null && to !== null) {
      // Both positions still resolve, so they are authoritative: a collapsed or
      // blank range means the commented text was deleted. Never move the
      // highlight to another occurrence of the same words.
      if (
        from >= 0 &&
        to > from &&
        to <= state.doc.content.size &&
        state.doc.textBetween(from, to).trim()
      )
        return { from, to };
      return undefined;
    }
  }
  // Quote matching is for navigation and decoration only. Never promote a
  // guessed location to a shared mark or refresh a persisted selector from it.
  return allowTextFallback ? textRange(state.doc, anchor) : undefined;
}
