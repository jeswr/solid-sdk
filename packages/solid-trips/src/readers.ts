// AUTHORED-BY Claude Opus 5.6
import type { Readers } from "./types.js";

/** Only the owner. */
export const NOBODY: Readers = Object.freeze({ people: Object.freeze([]), link: false });
/** Whether everyone in `some` is in `all` too. */
export const includes = (all: Readers, some: Readers): boolean =>
  all.link || (!some.link && some.people.every((person) => all.people.includes(person)));
/** Those in `all` who are not in `some`. */
export const without = (all: Readers, some: Readers): Readers =>
  some.link
    ? NOBODY
    : { people: all.people.filter((person) => !some.people.includes(person)), link: all.link };
/** Those who are in both. */
export const both = (a: Readers, b: Readers): Readers => ({
  people: [
    ...new Set([
      ...a.people.filter((person) => b.link || b.people.includes(person)),
      ...(a.link ? b.people : []),
    ]),
  ],
  link: a.link && b.link,
});
