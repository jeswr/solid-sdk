#!/usr/bin/env node
// AUTHORED-BY Claude Opus 5.6
//
// Security flag guard (bead sst-3bc9). `securityCritical` decides which packages get adversarial
// review and are never merged automatically, so a manifest that leaves it out would silently opt
// out. Every publishable package (`packages/*/package.json`) must state it:
//
// 1. `securityCritical` is present and is the boolean `true` or `false` (not a string);
// 2. it is `true` when the package's name says it handles sign-in, tokens, trust, guarding or
//    bridging (see CRITICAL_WORDS). Any other package may be `true`, and is reviewed on its merits;
// 3. a package-level `suite.json` that repeats the flag agrees with the manifest.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

/** Whole words of a package name (between hyphens) that make the flag mandatory. */
const CRITICAL_WORDS =
  /(?:^|[/-])(?:o?auth|auth[nz]|webauthn|authentication|reauth|credentials?|dpop|openid|oidc|tokens?|trust|guard(?:ed)?|bridge)(?=-|$)/;

function readJson(path) {
  try {
    const value = JSON.parse(readFileSync(path, "utf8"));
    return value !== null && typeof value === "object" ? value : undefined;
  } catch {
    return undefined;
  }
}

/** Return one human-readable problem per violation, sorted, for the workspace at `root`. */
export function checkSecurityCritical(root) {
  const problems = [];
  const packages = readdirSync(join(root, "packages"), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => `packages/${entry.name}`)
    // A directory without a manifest is not a workspace package (a leftover node_modules, say).
    .filter((directory) => existsSync(join(root, directory, "package.json")));
  let critical = 0;
  for (const directory of packages) {
    const manifest = readJson(join(root, directory, "package.json"));
    if (!manifest) {
      problems.push(`${directory}: package.json is not readable JSON`);
      continue;
    }
    const flag = manifest.securityCritical;
    if (typeof flag !== "boolean") {
      problems.push(`${directory}: package.json must set "securityCritical" to true or false`);
      continue;
    }
    if (flag) critical++;
    const name = [directory, manifest.name].find(
      (value) => typeof value === "string" && CRITICAL_WORDS.test(value),
    );
    if (!flag && name) {
      problems.push(
        `${directory}: "securityCritical" must be true, because the package name says it handles sign-in, tokens, trust, guarding or bridging`,
      );
    }
    const suite = readJson(join(root, directory, "suite.json"));
    if (suite?.securityCritical !== undefined && suite.securityCritical !== flag) {
      problems.push(`${directory}: suite.json and package.json disagree on "securityCritical"`);
    }
  }
  return { packages: packages.length, critical, problems: problems.sort() };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: { root: { type: "string" } } });
  const root = resolve(values.root ?? fileURLToPath(new URL("../", import.meta.url)));
  let result;
  try {
    result = checkSecurityCritical(root);
  } catch (error) {
    console.error(`Security flag guard failed: ${error.message}`);
    process.exit(1);
  }
  const { packages, critical, problems } = result;
  if (problems.length) {
    console.error("Security flag guard failed:");
    for (const problem of problems) console.error(`  - ${problem}`);
    process.exit(1);
  }
  console.log(`Security flag guard passed (${packages} packages, ${critical} security-critical).`);
}
