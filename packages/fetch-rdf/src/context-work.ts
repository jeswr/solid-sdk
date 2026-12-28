// AUTHORED-BY Claude Opus 5.6
import type { JsonLdParser } from "jsonld-streaming-parser";
import { DEFAULT_MAX_CONTEXT_TERMS, limit, parseLimit } from "./budgets.js";
import { checkAbort } from "./operation.js";
import type { ParseRdfOptions } from "./types.js";

/** The part of jsonld-streaming-parser's context parser used here; it also calls itself by it. */
interface ContextParser {
  parse(
    context: unknown,
    options?: { parentContext?: object },
    ...internal: unknown[]
  ): Promise<unknown>;
}

/** Terms applied between pauses: some tens of milliseconds, so ordinary documents never pause. */
const TERMS_PER_TURN = 50_000;

const termCount = (context: unknown): number =>
  context !== null && typeof context === "object" ? Object.keys(context).length : 0;

/**
 * Count the terms of every context the parser applies. Each one starts as a copy of the context
 * around it, so the work grows with inherited terms too, which no limit on input size reflects.
 * Pausing between contexts lets timers and a caller's deadline run.
 */
export function boundContextWork(
  parser: JsonLdParser,
  options: ParseRdfOptions,
  signal: AbortSignal,
  fail: (error: unknown) => void,
): void {
  const maxTerms = limit(options.maxContextTerms, DEFAULT_MAX_CONTEXT_TERMS, "maxContextTerms");
  const { contextParser } = (
    parser as unknown as { parsingContext: { contextParser: ContextParser } }
  ).parsingContext;
  const parse = contextParser.parse.bind(contextParser);
  let terms = 0;
  let pauseAt = TERMS_PER_TURN;
  contextParser.parse = async (context, parseOptions, ...internal) => {
    terms += termCount(context) + termCount(parseOptions?.parentContext);
    if (terms > maxTerms) {
      const error = parseLimit("maxContextTerms");
      // The context parser rewraps errors from scoped contexts, which would lose the code.
      fail(error);
      throw error;
    }
    if (terms >= pauseAt) {
      pauseAt = terms + TERMS_PER_TURN;
      await new Promise((resolve) => setTimeout(resolve));
      checkAbort(signal);
    }
    return parse(context, parseOptions, ...internal);
  };
}
