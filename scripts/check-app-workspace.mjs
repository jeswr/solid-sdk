#!/usr/bin/env node
// AUTHORED-BY Codex GPT-5
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const { values } = parseArgs({ options: { root: { type: "string" } } });
const repoRoot = resolve(values.root ?? join(dirname(fileURLToPath(import.meta.url)), ".."));
const appsDir = join(repoRoot, "apps");
const dependencyFields = [
  "dependencies",
  "devDependencies",
  "peerDependencies",
  "optionalDependencies",
];
const forbiddenLockfiles = [
  "package-lock.json",
  "pnpm-lock.yaml",
  "yarn.lock",
  "npm-shrinkwrap.json",
];

const readManifest = (path) => JSON.parse(readFileSync(path, "utf8"));
const childDirectories = (path) =>
  readdirSync(path, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();

const failures = [];
const suite = readManifest(join(repoRoot, "suite.json"));
const workspacePackageNames = new Set();
const unscoped = new Set([
  "create-solid-app",
  "create-solid-demo",
  "n8n-nodes-solid",
  "solid-agent-notify",
]);
const inventory = new Set();
for (const name of suite.packages) {
  if (inventory.has(name)) failures.push(`suite.json packages: duplicate ${name}`);
  inventory.add(name);
}
for (const group of ["packages", "tools"]) {
  const parent = join(repoRoot, group);
  if (group === "tools" && !existsSync(parent)) continue;
  for (const slug of childDirectories(parent)) {
    const path = `${group}/${slug}/package.json`;
    const { name } = readManifest(join(repoRoot, path));
    const expected = group === "packages" && unscoped.has(slug) ? slug : `@jeswr/${slug}`;
    if (name !== expected) failures.push(`${path} name is ${name}; expected ${expected}`);
    if (group === "packages") workspacePackageNames.add(name);
    // suite.json also lists the two conformance tools. The guide is documentation only.
    if (group === "tools" && slug === "guide-examples") continue;
    if (!inventory.delete(name))
      failures.push(`${path} (${name}) missing from suite.json packages`);
  }
}
for (const name of inventory) failures.push(`suite.json packages: no manifest for ${name}`);

const applications = new Map();
for (const { slug, name, kind } of suite.applications) {
  if (applications.has(slug)) failures.push(`suite.json applications: duplicate ${slug}`);
  if (kind !== "application")
    failures.push(`suite.json applications: ${slug} must have kind application`);
  applications.set(slug, name);
}
for (const slug of childDirectories(appsDir)) {
  const appDir = join(appsDir, slug);
  const rootManifestPath = join(appDir, "package.json");
  if (!existsSync(rootManifestPath)) {
    failures.push(`apps/${slug} has no root package.json`);
    continue;
  }

  const rootManifest = readManifest(rootManifestPath);
  if (applications.get(slug) !== rootManifest.name)
    failures.push(
      `apps/${slug}/package.json must be listed as ${rootManifest.name} in suite.json applications`,
    );
  applications.delete(slug);
  const expectedName = slug === "app-store" ? "@jeswr/app-store" : `@jeswr/app-${slug}`;
  if (rootManifest.name !== expectedName) {
    failures.push(
      `apps/${slug}/package.json name is ${rootManifest.name ?? "missing"}; expected ${expectedName}`,
    );
  }

  const manifestPaths = [rootManifestPath];
  const webManifestPath = join(appDir, "web", "package.json");
  if (existsSync(webManifestPath)) manifestPaths.push(webManifestPath);

  for (const manifestPath of manifestPaths) {
    const manifest = readManifest(manifestPath);
    const relativePath = manifestPath.slice(repoRoot.length + 1);
    if (manifest.private !== true) failures.push(`${relativePath} must set private: true`);

    for (const field of dependencyFields) {
      for (const [name, range] of Object.entries(manifest[field] ?? {})) {
        if (workspacePackageNames.has(name) && range !== "workspace:*") {
          failures.push(`${relativePath} ${field}.${name} must be workspace:*, found ${range}`);
        }
      }
    }
  }

  for (const relativeDirectory of ["", "web"]) {
    for (const lockfile of forbiddenLockfiles) {
      const relativePath = join("apps", slug, relativeDirectory, lockfile);
      if (existsSync(join(repoRoot, relativePath))) {
        failures.push(`${relativePath} is forbidden; use the root pnpm lockfile`);
      }
    }
  }
}
for (const slug of applications.keys())
  failures.push(`suite.json applications: no apps/${slug}/package.json`);

if (failures.length > 0) {
  console.error(
    `App workspace guard failed:\n${failures.map((failure) => `- ${failure}`).join("\n")}`,
  );
  process.exit(1);
}

console.log("App workspace guard passed.");
