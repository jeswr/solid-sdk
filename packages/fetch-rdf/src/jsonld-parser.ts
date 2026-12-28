// AUTHORED-BY Claude Opus 5.6
import { JsonLdParser } from "jsonld-streaming-parser";
import type { ParsingContext } from "jsonld-streaming-parser/lib/ParsingContext.js";

/**
 * jsonld-streaming-parser with three map-container faults closed, all of which lose data
 * without an error. `test/container-maps.test.ts` compares every map container with its
 * expansion, so a release that changes these behaviours fails there.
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
    // An `@id` map entry with a context and nothing else is linked as the empty node that it is.
    const node = (await this.isBareIdEntry(keys, value, depth)) ? {} : value;
    // A document's contexts are all read before its nodes. Reading one must not leave the parser
    // placed inside a node that it has not read: it would then end that node before it starts.
    const back = keys[depth] === "@context" && this.position.lastDepth < depth && this.place();
    try {
      await super.newOnValueJob(keys, node, depth, lastDepthCheck);
      if (back) back();
    } catch (cause) {
      throw cause instanceof TypeError ? new Error(cause.message, { cause }) : cause;
    }
    // Ending an array inside a map entry leaves a postponed flush that no handler runs. The
    // next nested map would run it and attach its nodes to the wrong subject.
    if (Array.isArray(value)) await this.state.handlePendingContainerFlushBuffers();
  }

  private get position(): { lastDepth: number; lastKeys: unknown[] } {
    return this as unknown as { lastDepth: number; lastKeys: unknown[] };
  }

  /** Note where the parser is, and what it holds about the path there; returns the way back. */
  private place(): () => void {
    const { lastDepth, lastKeys } = this.position;
    const { emittedStack, validationStack, literalStack, jsonLiteralStack } = this.state;
    const held = { emittedStack, validationStack, literalStack, jsonLiteralStack };
    const copies = Object.entries(held).map(([name, stack]) => [name, [...stack]]);
    return () => {
      Object.assign(this.position, { lastDepth, lastKeys });
      Object.assign(this.state, Object.fromEntries(copies));
      // Kept by depth, so it would answer for the path that was just left.
      this.state.unaliasedKeywordCacheStack.splice(0);
    };
  }

  private async isBareIdEntry(keys: unknown[], value: unknown, depth: number): Promise<boolean> {
    if (typeof value !== "object" || value === null || Object.keys(value).join() !== "@context")
      return false;
    return Boolean((await this.definition(keys, depth))?.["@container"]?.["@id"]);
  }

  private async isPropertyIndexedGraph(keys: unknown[], depth: number): Promise<boolean> {
    const definition = await this.definition(keys, depth);
    return Boolean(
      definition?.["@index"] &&
        definition["@container"]?.["@index"] &&
        definition["@container"]["@graph"],
    );
  }

  /** The definition of the term that holds the entry at `depth`. */
  private async definition(keys: unknown[], depth: number) {
    const term = keys[depth - 1];
    if (typeof term !== "string") return undefined;
    return (await this.state.getContext(keys, 2)).getContextRaw()[term];
  }
}
