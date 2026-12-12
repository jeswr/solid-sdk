#!/usr/bin/env node
// AUTHORED-BY Claude Fable 5
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
/**
 * check-lockfile-transport.mjs — the #78 guard, adapted to pnpm-lock.yaml.
 *
 * Package-manager lockfile regeneration can rewrite a git dependency's resolved URL to
 * the SSH transport (git+ssh://), which breaks clean-checkout installs (no SSH key in
 * CI/consumers). Cloud relocks can also leave scp-style GitHub paths in repo fields,
 * or prepend git+https:// to them without replacing the colon after the host.
 * Runs as part of `pnpm run lint`.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const { values } = parseArgs({ options: { root: { type: "string" } } });
const repoRoot = resolve(values.root ?? join(dirname(fileURLToPath(import.meta.url)), ".."));
const lockfiles = ["pnpm-lock.yaml", "package-lock.json"]
  .map((f) => join(repoRoot, f))
  .filter((p) => existsSync(p));

let bad = false;
for (const lf of lockfiles) {
  const lines = readFileSync(lf, "utf8").split("\n");
  lines.forEach((line, i) => {
    // A numeric HTTPS port is valid. In a bare scp path even a numeric owner is a repo path.
    if (
      /git\+ssh:\/\/|(?<!https:\/\/)git@github\.com:|https:\/\/git@github\.com:(?!\d+\/)/i.test(
        line,
      )
    ) {
      console.error(
        `${lf}:${i + 1}: SSH or scp-style Git transport in lockfile — use an HTTPS pin`,
      );
      bad = true;
    }
  });
}
if (bad) process.exit(1);
console.log(`check:lockfile-transport OK (${lockfiles.length} lockfile(s) scanned)`);
