// AUTHORED-BY Claude Opus 5.6
// A strict reader for Xcode's OpenStep project files, enough to prove one is well formed and to
// follow its references. Anything outside the grammar throws.

export type PbxValue = string | PbxValue[] | { [key: string]: PbxValue };
export type PbxObject = { [key: string]: PbxValue };

export function parsePbxproj(source: string): PbxObject {
  let at = 0;
  const fail = (what: string): never => {
    throw new Error(`project.pbxproj line ${source.slice(0, at).split("\n").length}: ${what}`);
  };
  const skip = () => {
    for (;;) {
      const gap = /^(?:\s+|\/\/[^\n]*|\/\*[\s\S]*?\*\/)/.exec(source.slice(at, at + 4096));
      if (!gap) return;
      at += gap[0].length;
    }
  };
  const take = (token: string) => {
    skip();
    if (source[at] !== token) fail(`expected ${token}`);
    at++;
  };
  const next = () => {
    skip();
    return source[at];
  };
  const word = (): string => {
    skip();
    const quoted = /"((?:[^"\\]|\\[\s\S])*)"/y;
    const plain = /[\w./$-]+/y;
    const pattern = source[at] === '"' ? quoted : plain;
    pattern.lastIndex = at;
    const match = pattern.exec(source);
    if (!match) return fail("expected a string");
    at += match[0].length;
    return match[1] ?? match[0];
  };
  const value = (): PbxValue => {
    if (next() === "{") return dictionary();
    if (next() !== "(") return word();
    take("(");
    const items: PbxValue[] = [];
    while (next() !== ")") {
      items.push(value());
      if (next() !== ")") take(",");
    }
    take(")");
    return items;
  };
  const dictionary = (): PbxObject => {
    const entries: PbxObject = Object.create(null);
    take("{");
    while (next() !== "}") {
      const key = word();
      if (key in entries) fail(`duplicate key ${key}`);
      take("=");
      entries[key] = value();
      take(";");
    }
    take("}");
    return entries;
  };
  const root = dictionary();
  skip();
  if (at !== source.length) fail("content after the project");
  return root;
}

/** The objects table, with every id in a target's build phases resolved to its file's path. */
export function buildPhases(project: PbxObject): Record<string, Record<string, string[]>> {
  const objects = project.objects as Record<string, PbxObject>;
  const get = (id: PbxValue | undefined): PbxObject => {
    const found = objects[id as string];
    if (!found) throw new Error(`project.pbxproj refers to a missing object ${String(id)}`);
    return found;
  };
  const paths = (ref: PbxObject): string[] =>
    ref.isa === "PBXVariantGroup"
      ? (ref.children as string[]).flatMap((child) => paths(get(child)))
      : [String(ref.path ?? ref.name)];
  const targets: Record<string, Record<string, string[]>> = {};
  for (const target of Object.values(objects)) {
    if (target.isa !== "PBXNativeTarget") continue;
    const phases: Record<string, string[]> = {};
    for (const id of target.buildPhases as string[]) {
      const phase = get(id);
      phases[phase.isa as string] = (phase.files as string[]).flatMap((file) => {
        const entry = get(file);
        return entry.fileRef ? paths(get(entry.fileRef)) : [];
      });
    }
    targets[target.name as string] = phases;
  }
  return targets;
}

/** Every file reference inside a group, as `Group/path`. */
export function groupedFiles(project: PbxObject): string[] {
  const objects = project.objects as Record<string, PbxObject>;
  const walk = (id: string, prefix: string): string[] => {
    const node = objects[id];
    if (!node) throw new Error(`project.pbxproj group holds a missing object ${id}`);
    const here = node.path ? `${prefix}${String(node.path)}` : prefix.replace(/\/$/, "");
    if (!node.children) return [here];
    return (node.children as string[]).flatMap((child) => walk(child, here ? `${here}/` : ""));
  };
  const root = objects[project.rootObject as string];
  return walk(root?.mainGroup as string, "");
}
