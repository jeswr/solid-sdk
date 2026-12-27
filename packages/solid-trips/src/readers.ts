// AUTHORED-BY Claude Opus 5.6
import type { Readers } from "./types.js";

/** Only the owner. */
export const NOBODY: Readers = Object.freeze({
  people: Object.freeze([]),
  editors: Object.freeze([]),
  link: false,
});
/** The same people, to read and nothing more. */
export const viewing = (readers: Readers): Readers => ({ ...readers, editors: [] });
/** Whether everyone in `some` is in `all` too, and can do there what they can do in `some`. */
export const includes = (all: Readers, some: Readers): boolean =>
  some.editors.every((person) => all.editors.includes(person)) &&
  (all.link || (!some.link && some.people.every((person) => all.people.includes(person))));
/** Those in `all` who are not in `some`, or who can only read there what they can change here. */
export const without = (all: Readers, some: Readers): Readers => {
  const editors = all.editors.filter((person) => !some.editors.includes(person));
  return {
    people: all.people.filter(
      (person) => editors.includes(person) || !(some.link || some.people.includes(person)),
    ),
    editors,
    link: all.link && !some.link,
  };
};
/** Those who are in both, with what they can do in both. */
export const both = (a: Readers, b: Readers): Readers => ({
  people: [
    ...new Set([
      ...a.people.filter((person) => b.link || b.people.includes(person)),
      ...(a.link ? b.people : []),
    ]),
  ],
  editors: a.editors.filter((person) => b.editors.includes(person)),
  link: a.link && b.link,
});
