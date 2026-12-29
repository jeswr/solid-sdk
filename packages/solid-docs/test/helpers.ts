// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 4.8 (Fable unavailable) — re-review/upgrade candidate
/**
 * Test-only helper: parses Turtle to an `n3.Store` so the read side feeds parse
 * functions a real dataset. NOT part of the public surface.
 */
import { Parser, Store } from "n3";

/** Parse Turtle into an `n3.Store` rooted at `baseIRI` (relative IRIs resolve). */
export function turtleToStore(turtle: string, baseIRI: string): Store {
  const store = new Store();
  const parser = new Parser({ baseIRI });
  store.addQuads(parser.parse(turtle));
  return store;
}

