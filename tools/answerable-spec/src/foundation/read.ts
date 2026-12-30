// AUTHORED-BY Claude Opus 5.6
import type { Store } from "n3";
import { SKOS } from "../names.ts";

/** The name that the store takes for a node, with "_:" before that of a blank one. */
const name = (term: { termType: string; value: string }) =>
  (term.termType === "BlankNode" ? "_:" : "") + term.value;

/** Short ways to read one graph. */
export function reader(data: Store) {
  const lists = data.extractLists();
  const values = (subject: string, property: string) =>
    data.getObjects(subject, property, null).map(name);
  const one = (subject: string, property: string) => {
    const [value, ...rest] = values(subject, property);
    if (value === undefined || rest.length)
      throw new Error(`${subject} needs exactly one ${property}`);
    return value;
  };
  const optional = (subject: string, property: string) => {
    const [value, ...rest] = values(subject, property);
    if (rest.length) throw new Error(`${subject} has more than one ${property}`);
    return value;
  };
  const list = (subject: string, property: string) =>
    (lists[one(subject, property).replace(/^_:/, "")] ?? []).map(name);
  const code = (subject: string) => `\`${one(subject, `${SKOS}notation`)}\``;
  const label = (subject: string) => one(subject, `${SKOS}prefLabel`);
  return { values, one, optional, list, code, label };
}
