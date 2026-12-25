#!/usr/bin/env node
// AUTHORED-BY Claude Opus 4.8
//
// check:lockfile-transport — recurrence guard for the #78 bug class.
//
// `npm install` (npm 11.x / hosted-git-info) silently REWRITES `@jeswr` github:
// dependency `resolved` URLs in package-lock.json back to the SSH transport
// (`git+ssh://git@github.com/...`). That form requires an SSH key, so `npm ci`
// then fails in CI / Vercel / any fresh environment without one. #78 rewrote
// every lockfile to the HTTPS transport; this guard stops a stray `npm install`
// from quietly re-breaking them. A create-solid-app scaffold ships @jeswr/app-shell
// + @jeswr/solid-elements as pinned git+https deps, so this guard is baked into
// every generated app's `npm run lint`.
//
// It FAILS (exit 1) if any committed package-lock.json under THIS app contains an
// SSH git transport. stdlib-only Node ESM, no dependency, so it is safe under
// ignore-scripts=true.
//
// With --fix it rewrites those addresses to HTTPS instead and passes: run it after any
// `npm install` that changes package-lock.json.
//
// Usage: node scripts/check-lockfile-transport.mjs [--fix]

import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

// Anchor the scan at THIS APP's own root — deliberately NOT by walking up to the
// nearest `.git`. A scaffolded app is frequently created INSIDE an existing
// checkout / monorepo (e.g. `cd ~/projects && create-solid-app my-app`, where
// `~/projects` is itself a git repo); a `.git`-anchored scan would then escape this
// app and flag unrelated parent/sibling lockfiles, failing `npm run lint` on files
// the app doesn't own. The script lives at `<app>/scripts/`, so the app root is its
// parent dir; we confirm by checking that dir actually holds this app's
// `package.json`, and ONLY fall back to `process.cwd()` if the expected layout is
// absent (never walking upward). The scan then descends from the app root, so it
// still covers the app's root + any nested lockfiles while never reaching outside.
function findAppRoot(scriptDir) {
  const parent = dirname(scriptDir); // `<app>/scripts` -> `<app>`
  if (existsSync(join(parent, "package.json"))) return parent;
  // Defensive fallback (atypical layout): the cwd the npm script runs from is the
  // app root. Never walk UP past it, so a surrounding monorepo is never scanned.
  return process.cwd();
}

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = findAppRoot(SCRIPT_DIR);

// Directories we never descend into when discovering lockfiles.
const SKIP_DIRS = new Set([
  "node_modules",
  ".git",
  ".next",
  "dist",
  "build",
  "out",
  "coverage",
  ".vercel",
  ".turbo",
]);

// The forbidden transports. hosted-git-info rewrites to `git+ssh://git@github`
// or the scp-like `ssh://git@github`; match both. (We only flag GitHub here,
// which is where every @jeswr github: dep lives — the #78 surface.)
const FORBIDDEN = [/git\+ssh:\/\/git@github/, /(^|["@/])ssh:\/\/git@github/];

/** Recursively collect every package-lock.json under `dir` (skipping SKIP_DIRS). */
function findLockfiles(dir, acc) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return acc;
  }
  for (const e of entries) {
    if (e.isDirectory()) {
      if (SKIP_DIRS.has(e.name) || e.name.startsWith(".")) continue;
      findLockfiles(join(dir, e.name), acc);
    } else if (e.isFile() && e.name === "package-lock.json") {
      acc.push(join(dir, e.name));
    }
  }
  return acc;
}

const lockfiles = findLockfiles(ROOT, []);

if (lockfiles.length === 0) {
  console.log("check:lockfile-transport — no package-lock.json found (nothing to guard).");
  process.exit(0);
}

const FIX = process.argv.includes("--fix");
const SSH_ADDRESS = /(?:git\+)?ssh:\/\/git@github\.com[/:]/g;

let bad = 0;
let fixed = 0;
for (const file of lockfiles) {
  let text;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    continue;
  }
  if (FIX) {
    const next = text.replace(SSH_ADDRESS, "git+https://github.com/");
    if (next !== text) {
      writeFileSync(file, next);
      text = next;
      fixed++;
    }
  }
  const offending = text
    .split("\n")
    .map((line, i) => ({ line: line.trim(), n: i + 1 }))
    .filter(({ line }) => FORBIDDEN.some((re) => re.test(line)));
  if (offending.length > 0) {
    bad++;
    console.error(`\n✖ ${relative(ROOT, file)} uses an SSH git transport (breaks \`npm ci\`):`);
    for (const { line, n } of offending) console.error(`    line ${n}: ${line}`);
  }
}

if (bad > 0) {
  console.error(
    `\ncheck:lockfile-transport — ${bad} lockfile(s) contain an SSH git transport.\n` +
      "  Run `npm run fix:lockfile-transport` and commit the result. (`npm install`\n" +
      "  rewrites the @jeswr GitHub addresses to SSH, and `npm ci` then fails in CI\n" +
      "  and on Vercel, where there is no SSH key: the #78 bug class.)",
  );
  process.exit(1);
}

if (fixed > 0) console.log(`fix:lockfile-transport — moved ${fixed} lockfile(s) back to HTTPS.`);
console.log(
  `check:lockfile-transport — OK (${lockfiles.length} lockfile(s) checked, no SSH git transport).`,
);
process.exit(0);
