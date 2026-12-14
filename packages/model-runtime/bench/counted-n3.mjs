// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// Used only in the benchmark's separate --counts process. Count explicit Store
// constructions, including empty stores. N3's internal match views are excluded.
import { Store as Base } from "n3";

export * from "n3";

export const counts = { stores: 0, matches: 0, queries: 0, scans: 0, reads: 0, adds: 0 };

export class Store extends Base {
  constructor(...args) {
    super(...args);
    counts.stores++;
  }
  match(...args) {
    counts.matches++;
    return super.match(...args);
  }
  countQuads(...args) {
    counts.queries++;
    return super.countQuads(...args);
  }
  *readQuads(...args) {
    counts.queries++;
    if (args.every((arg) => arg == null)) counts.scans++;
    for (const quad of super.readQuads(...args)) {
      counts.reads++;
      yield quad;
    }
  }
  addQuad(...args) {
    counts.adds++;
    return super.addQuad(...args);
  }
}
