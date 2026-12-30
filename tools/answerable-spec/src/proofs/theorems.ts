// AUTHORED-BY Claude Opus 5.6

/** The full names of the theorems that a Lean file states, outside comments. */
export function theoremsIn(source: string): string[] {
  const names: string[] = [];
  const open: { name: string; namespace: boolean }[] = [];
  const code = source.replace(/\/-[\s\S]*?-\//g, "").replace(/--.*$/gm, "");
  for (const line of code.split("\n")) {
    const [, kind, name = ""] =
      /^(?:@\[[^\]]*\] )?(?:private |protected )?(namespace|section|end|theorem)\b\s*([^\s:({[]*)/.exec(
        line,
      ) ?? [];
    if (kind === "namespace" || kind === "section")
      open.push({ name, namespace: kind === "namespace" });
    else if (kind === "end") open.pop();
    else if (kind === "theorem")
      names.push(
        [...open.filter((scope) => scope.namespace).map((scope) => scope.name), name].join("."),
      );
  }
  return names;
}
