// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Fable 5.2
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
export function captureCommentAnchor(state: EditorState): CommentAnchor {
  const { from, to } = state.selection;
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
/** Shorter quotes match almost anything at half similarity, so they are never guessed. */
export const MIN_FUZZY_QUOTE_LENGTH = 4;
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

/**
 * Last resort (DOC-09 §7.2): the quote was edited and its Yjs identities are gone.
 * The stored anchor has no text position, so the search starts where the saved
 * prefix or suffix still occurs, then sweeps the document in bounded windows.
 */
export function fuzzyQuoteRange(doc: Node, anchor: CommentAnchor): CommentRange | undefined {
  const length = Array.from(anchor.exact).length;
  if (length < MIN_FUZZY_QUOTE_LENGTH || !anchor.exact.trim()) return undefined;
  const { text, positions } = project(doc);
  // UTF-16 offset of every code point, plus the end of the text.
  const offsets: number[] = [];
  let unit = 0;
  for (const point of text) {
    offsets.push(unit);
    unit += point.length;
  }
  offsets.push(unit);
  const codePoint = (index: number) => Array.from(text.slice(0, Math.max(0, index))).length;
  const hints = new Set<number>();
  for (const index of occurrences(text, anchor.prefix, 3))
    hints.add(codePoint(index + anchor.prefix.length));
  for (const index of occurrences(text, anchor.suffix, 3)) hints.add(codePoint(index) - length);
  for (let start = 0; start < offsets.length && hints.size < MAX_FUZZY_HINTS; start += FUZZY_RADIUS)
    hints.add(start);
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
    if (result.status === "anchored" && result.confidence > (best?.confidence ?? 0))
      best = { ...result.range, confidence: result.confidence };
  }
  if (!best) return undefined;
  return {
    from: positions[offsets[best.start] as number] as number,
    to: (positions[(offsets[best.end] as number) - 1] as number) + 1,
  };
}
export function resolveCommentAnchor(
  state: EditorState,
  anchor: CommentAnchor,
): CommentRange | undefined {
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
  return quoteRange(state.doc, anchor) ?? fuzzyQuoteRange(state.doc, anchor);
}
