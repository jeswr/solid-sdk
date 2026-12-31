// AUTHORED-BY Codex GPT-6
import type { DatasetCore } from "@rdfjs/types";
import { DatasetWrapper, TermWrapper } from "@rdfjs/wrapper";
import { DataFactory } from "n3";

/** Only for comparing references. Requests always use the original, scoped address. */
export function mediaPath(value: string): string {
  const url = new URL(value);
  try {
    return url.origin + decodeURIComponent(url.pathname);
  } catch {
    return url.origin + url.pathname;
  }
}

class MediaDocument extends DatasetWrapper {
  *paths() {
    // A card may display only the first value, or skip an incomplete record.
    // Both IRI and literal URLs occur in imported libraries.
    for (const term of this.matchObjectsOf(TermWrapper)) {
      if (
        (term.termType === "NamedNode" || term.termType === "Literal") &&
        URL.canParse(term.value)
      )
        yield mediaPath(term.value);
    }
  }
}

/** Index the candidates once, even when checking thousands of Trash records. */
export function matchMediaFiles(files: Iterable<string>) {
  const wanted = Map.groupBy(files, mediaPath);
  return function* matches(dataset: DatasetCore) {
    for (const path of new MediaDocument(dataset, DataFactory).paths())
      yield* wanted.get(path) ?? [];
  };
}

export function mediaReferences(files: Iterable<string>) {
  const matches = matchMediaFiles(files);
  const used = new Set<string>();
  return {
    add(dataset: DatasetCore, ignore?: (url: string) => boolean) {
      for (const url of matches(dataset)) if (!ignore?.(url)) used.add(url);
    },
    has: (url: string) => used.has(url),
  };
}

/** A range or a page cannot prove the absence of references. */
export function completeRepresentation(response: Response): boolean {
  return (
    response.status === 200 &&
    !response.headers.has("content-range") &&
    !/\brel\s*=\s*(?:"[^"]*\bnext\b|next\b)/iu.test(response.headers.get("link") ?? "")
  );
}
