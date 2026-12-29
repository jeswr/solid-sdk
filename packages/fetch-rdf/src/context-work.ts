// AUTHORED-BY Codex GPT-6.1-Sol
import type { ContextParser } from "jsonld-context-parser";
import { DEFAULT_MAX_CONTEXT_TERMS, limit, parseLimit } from "./budgets.js";
import { checkAbort } from "./operation.js";
import type { ParseRdfOptions } from "./types.js";

/** One cooperative clock for context processing, expansion and output. */
export function workClock(signal: AbortSignal): () => Promise<void> | undefined {
  let until = performance.now() + 12;
  let steps = 0;
  return () => {
    checkAbort(signal);
    if (++steps % 64 || performance.now() < until) return;
    return new Promise<void>((resolve) => setTimeout(resolve)).then(() => {
      checkAbort(signal);
      until = performance.now() + 12;
    });
  };
}

/** Count actual copies, including recursive context validation and inherited terms. */
export function boundContextWork(
  parser: ContextParser,
  options: ParseRdfOptions,
  signal: AbortSignal,
  fail: (error: unknown) => void,
): void {
  const max = limit(options.maxContextTerms, DEFAULT_MAX_CONTEXT_TERMS, "maxContextTerms");
  const parse = parser.parse.bind(parser);
  let terms = 0;
  let pauseAt = 10_000;
  let until = performance.now() + 12;
  const count = (value: unknown) =>
    value && typeof value === "object" ? Object.keys(value).length : 0;
  parser.parse = async (context, opts, ...internal) => {
    checkAbort(signal);
    terms += count(context) + count(opts?.parentContext);
    if (terms > max) {
      const error = parseLimit("maxContextTerms");
      fail(error);
      throw error;
    }
    if (terms >= pauseAt || performance.now() >= until) {
      pauseAt = terms + 10_000;
      await new Promise((resolve) => setTimeout(resolve));
      checkAbort(signal);
      until = performance.now() + 12;
    }
    return parse(context, opts, ...internal);
  };
}
