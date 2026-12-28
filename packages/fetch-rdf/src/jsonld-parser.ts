// AUTHORED-BY Claude Opus 5.6
import { JsonLdParser } from "jsonld-streaming-parser";
import type { ParsingContext } from "jsonld-streaming-parser/lib/ParsingContext.js";

/**
 * jsonld-streaming-parser with two map-container faults closed, both of which lose data
 * without an error. `test/container-maps.test.ts` compares every map container with its
 * expansion, so a release that changes either behaviour fails there.
 *
 * Its `TypeError`s become plain `Error`s: `fetch` reports a lost connection as a `TypeError`,
 * and callers tell the two apart by that.
 */
export class MapSafeJsonLdParser extends JsonLdParser {
  /** The parser's state, which its published types mark private. */
  private get state(): ParsingContext {
    return Reflect.get(this, "parsingContext");
  }

  override async newOnValueJob(
    keys: unknown[],
    value: unknown,
    depth: number,
    lastDepthCheck: boolean,
  ): Promise<void> {
    // Only array members and `@set` values are handed to their parent key without this check.
    if (!lastDepthCheck && (await this.isPropertyIndexedGraph(keys, depth))) {
      // The parser would put the index on a new blank node, not on the graph it belongs to.
      throw new Error(
        "Unsupported JSON-LD: an array of graphs in a @graph and @index container with an index property.",
      );
    }
    try {
      await super.newOnValueJob(keys, value, depth, lastDepthCheck);
    } catch (cause) {
      throw cause instanceof TypeError ? new Error(cause.message, { cause }) : cause;
    }
    // Ending an array inside a map entry leaves a postponed flush that no handler runs. The
    // next nested map would run it and attach its nodes to the wrong subject.
    if (Array.isArray(value)) await this.state.handlePendingContainerFlushBuffers();
  }

  private async isPropertyIndexedGraph(keys: unknown[], depth: number): Promise<boolean> {
    const term = keys[depth - 1];
    if (typeof term !== "string") return false;
    const context = await this.state.getContext(keys, 2);
    const definition = context.getContextRaw()[term];
    return Boolean(
      definition?.["@index"] &&
        definition["@container"]?.["@index"] &&
        definition["@container"]["@graph"],
    );
  }
}
