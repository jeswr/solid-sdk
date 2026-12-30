// AUTHORED-BY Claude Opus 5.6
import { existsSync, globSync, readFileSync } from "node:fs";
import { join, matchesGlob } from "node:path";
import { fileURLToPath } from "node:url";
import { parseRdfSync } from "@jeswr/fetch-rdf";
import type { Store } from "n3";
import type { Context } from "./model.ts";
import { FORMAL, VOCAB } from "./names.ts";

export const ROOT = fileURLToPath(new URL("../../../", import.meta.url));

const PUBLISHED = ["answerable", "answerable-registries", "answerable-profiles"];

/** `changed` replaces the text of files, so that a test can break one. */
export function openContext(root = ROOT, changed: Record<string, string> = {}): Context {
  const read = (path: string) => changed[path] ?? readFileSync(join(root, path), "utf8");
  const list = (pattern: string) =>
    [
      ...new Set([
        ...globSync(pattern, { cwd: root }).map((path) => path.split("\\").join("/")),
        ...Object.keys(changed).filter((path) => matchesGlob(path, pattern)),
      ]),
    ].sort();
  const union = (paths: string[]): Store => {
    const [first, ...rest] = paths;
    const store: Store = parseRdfSync(first === undefined ? "" : read(first));
    for (const path of rest) store.addQuads([...parseRdfSync(read(path))]);
    return store;
  };
  let data: Store | undefined;
  let shapes: Store | undefined;
  return {
    read,
    list,
    exists: (path) => path in changed || existsSync(join(root, path)),
    get data() {
      data ??= union([
        ...PUBLISHED.map((name) => `${VOCAB}/${name}.ttl`),
        ...list(`${FORMAL}/**/*.ttl`).filter((path) => !path.endsWith(".shacl.ttl")),
      ]);
      return data;
    },
    // The shapes beside formal/README.md hold two documents to their own rules, and
    // agent-reference applies them. They would refuse the clauses of every other document.
    get shapes() {
      shapes ??= union(list(`${FORMAL}/*/**/*.shacl.ttl`));
      return shapes;
    },
  };
}
