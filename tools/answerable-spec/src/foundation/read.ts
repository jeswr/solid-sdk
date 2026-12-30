// AUTHORED-BY Claude Opus 5.6
import type { Store } from "n3";
import { SKOS } from "../names.ts";

/** Short ways to read one graph. */
export function reader(data: Store) {
  const lists = data.extractLists();
  const values = (subject: string, property: string) =>
    data.getObjects(subject, property, null).map((term) => term.value);
  const one = (subject: string, property: string) => {
    const [value, ...rest] = values(subject, property);
    if (value === undefined || rest.length)
      throw new Error(`${subject} needs exactly one ${property}`);
    return value;
  };
  const list = (subject: string, property: string) =>
    (lists[one(subject, property)] ?? []).map((term) => term.value);
  const code = (subject: string) => `\`${one(subject, `${SKOS}notation`)}\``;
  const label = (subject: string) => one(subject, `${SKOS}prefLabel`);
  return { values, one, list, code, label };
}
