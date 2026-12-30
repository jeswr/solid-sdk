// AUTHORED-BY Claude Opus 5.6
import { clauses } from "../clauses/index.ts";
import type { Part } from "../model.ts";

/** Each numbered clause in RDF has the text, section, level and order of the document. */
const part: Part = { name: "clauses", run: clauses };
export default part;
