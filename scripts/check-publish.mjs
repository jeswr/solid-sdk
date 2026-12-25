#!/usr/bin/env node
// AUTHORED-BY Claude Opus 5.6
//
// Packs every publishable package (not private) and checks the tarball the way a consumer
// sees it: `publint --strict` for the manifest, and `attw` (Are the types wrong?) for type
// resolution under Node's ESM and CommonJS rules. Needs built `dist/` directories, so
// `pnpm run check:publish` builds first and the check is not part of `lint:root`.
//
//   node scripts/check-publish.mjs [package-directory...] [--jobs=2] [--root <workspace>]
//
// The tools are dev dependencies of `packages/guarded-fetch`; nothing is downloaded.

import { execFile } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs, promisify } from "node:util";

const here = join(dirname(fileURLToPath(import.meta.url)), "..");
const tools = join(here, "packages", "guarded-fetch", "node_modules", ".bin");
const run = promisify(execFile);

/**
 * Checks that a package may skip, by directory, tool and reason. An exception for a check that
 * passes fails the run, so the list can only shrink.
 */
export const EXCEPTIONS = {
  "create-solid-demo": {
    attw: "It is a command with no code to import, and attw needs an entry point.",
  },
};

const CODE = /\.(?:[cm]?[jt]sx?)$/;
const targetsOf = (value) =>
  typeof value === "string"
    ? [value]
    : value && typeof value === "object"
      ? Object.values(value).flatMap(targetsOf)
      : [];

/**
 * The entry points that attw cannot judge: stylesheets, Turtle and other files that are not code.
 * A pattern such as `./shapes/*` is expanded against `files`, as attw expands it.
 */
export function assetEntryPoints(exports, files) {
  if (!exports || typeof exports !== "object" || Array.isArray(exports)) return [];
  const names = [];
  for (const [name, value] of Object.entries(exports)) {
    if (!name.startsWith(".")) continue;
    const targets = targetsOf(value);
    if (!targets.length || targets.some((target) => CODE.test(target))) continue;
    if (!name.includes("*")) {
      names.push(name);
      continue;
    }
    for (const target of targets) {
      const [before, after = ""] = target.split("*");
      for (const file of files) {
        if (!file.startsWith(before) || !file.endsWith(after) || CODE.test(file)) continue;
        if (file.length < before.length + after.length) continue;
        names.push(name.replace("*", file.slice(before.length, file.length - after.length)));
      }
    }
  }
  return [...new Set(names)];
}

/** Runs one tool. A tool that cannot start is an error of this script, not a finding. */
async function check(tool, args, cwd) {
  try {
    await run(join(tools, tool), args, { cwd, maxBuffer: 256 * 1024 * 1024 });
    return undefined;
  } catch (error) {
    if (typeof error.code !== "number") throw error;
    return `${error.stdout}${error.stderr}`.trim() || `${tool} ended with code ${error.code}`;
  }
}

export async function checkPackage(directory, scratch) {
  const manifest = JSON.parse(readFileSync(join(directory, "package.json"), "utf8"));
  mkdirSync(scratch, { recursive: true });
  const packing = await run("pnpm", ["pack", "--json", "--pack-destination", scratch], {
    cwd: directory,
    maxBuffer: 64 * 1024 * 1024,
  }).catch((error) => error);
  if (packing.code !== undefined)
    return { pack: `${packing.stdout}${packing.stderr}`.trim() || packing.message };
  const packed = JSON.parse(packing.stdout.slice(packing.stdout.indexOf("{")));
  const files = packed.files.map((file) => `./${file.path}`);
  const assets = assetEntryPoints(manifest.exports, files);
  return {
    publint: await check("publint", ["--strict", packed.filename], scratch),
    attw: await check(
      "attw",
      [
        packed.filename,
        "--profile",
        "node16",
        "--ignore-rules",
        "cjs-resolves-to-esm",
        ...(assets.length ? ["--exclude-entrypoints", ...assets] : []),
      ],
      scratch,
    ),
  };
}

/** Turns results into messages; an empty list means that everything passed. */
export function problemsOf(name, results, exceptions = EXCEPTIONS) {
  const problems = [];
  for (const [tool, output] of Object.entries(results)) {
    const reason = exceptions[name]?.[tool];
    if (output && !reason) problems.push(`packages/${name}: ${tool} failed\n${output}`);
    if (!output && reason)
      problems.push(
        `packages/${name}: ${tool} passes now; remove its exception in check-publish.mjs`,
      );
  }
  return problems;
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { root: { type: "string" }, jobs: { type: "string", default: "2" } },
  });
  if (!existsSync(join(tools, "publint")) || !existsSync(join(tools, "attw")))
    throw new Error("publint and attw are not installed; run pnpm install");
  const packages = join(resolve(values.root ?? here), "packages");
  const manifestOf = (name) => join(packages, name, "package.json");
  const publishable = readdirSync(packages)
    .filter((name) => existsSync(manifestOf(name)))
    .filter((name) => JSON.parse(readFileSync(manifestOf(name), "utf8")).private !== true)
    .sort();
  const unknown = positionals.filter((name) => !publishable.includes(name));
  if (unknown.length) throw new Error(`Not a publishable package: ${unknown.join(", ")}`);
  const names = positionals.length ? positionals : publishable;
  if (!names.length) throw new Error(`No publishable package in ${packages}`);

  const scratch = mkdtempSync(join(tmpdir(), "check-publish-"));
  const problems = [];
  const queue = [...names];
  let done = 0;
  try {
    const worker = async () => {
      for (let name = queue.shift(); name; name = queue.shift()) {
        const found = problemsOf(
          name,
          await checkPackage(join(packages, name), join(scratch, name)),
        );
        problems.push(...found);
        console.log(`[${++done}/${names.length}] ${name}: ${found.length ? "failed" : "ok"}`);
      }
    };
    await Promise.all(Array.from({ length: Math.max(1, Number(values.jobs) || 1) }, worker));
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
  if (problems.length) {
    console.error(`\n${problems.join("\n\n")}`);
    process.exitCode = 1;
  } else console.log(`Publish check passed (${names.length} packages).`);
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url))
  await main();
