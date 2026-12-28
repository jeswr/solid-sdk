// AUTHORED-BY Claude Opus 5.6
import { OptionalFrom } from "@rdfjs/wrapper";
import type { Resource } from "@solid/object";

/**
 * The size of a file as its folder writes it, only to be compared. Community Solid Server writes
 * it as text, which `Resource.size` refuses by throwing.
 */
export const listedSize = (file: Resource): string | undefined =>
  OptionalFrom.subjectPredicate(file, "http://www.w3.org/ns/posix/stat#size", (term) => term.value);
