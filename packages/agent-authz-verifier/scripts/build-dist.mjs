// AUTHORED-BY Claude Fable 5
// AUTHORED-BY Codex GPT-6
/**
 * build-dist — produce the committed, self-contained `dist/` for GitHub-branch
 * installs under `ignore-scripts=true`.
 *
 * WHY a bundler (esbuild) instead of plain `tsc`:
 *
 * `@jeswr/agent-authz-verifier` composes two OFF-NPM git deps —
 * `@jeswr/solid-vc` and `@jeswr/solid-odrl` (which itself pulls the off-npm
 * `@jeswr/rdf-serialize`). A consumer running
 * `npm install github:jeswr/agent-authz-verifier#main` under the suite's
 * `ignore-scripts=true` invariant will NOT run our `prepare`. Both git deps DO
 * commit a self-contained `dist/`, but to make OUR install artifact robust
 * regardless of how those deps were resolved we INLINE every `@jeswr/*` package
 * into `dist/index.js`. Everything npm-published (n3, jose, rdf-canonize,
 * multiformats, @rdfjs/*, content-type, jsonld-context-parser, canonicalize) stays
 * EXTERNAL — resolved from npm by the consumer (single shared copy + normal
 * dedupe/audit).
 *
 * Externalisation contract (the load-bearing part):
 *   - INLINED  (bundled into dist): the `@jeswr/*` git deps only —
 *       `@jeswr/solid-vc`, `@jeswr/solid-odrl`, and their off-npm transitives
 *       (`@jeswr/rdf-serialize`, `@jeswr/guarded-fetch`, `@jeswr/fetch-rdf`).
 *   - EXTERNAL (resolved from npm by the consumer): every other dependency,
 *       computed from `package.json` so adding an npm dep automatically keeps it
 *       external (the inline-only-@jeswr contract holds without editing a list),
 *       plus the known transitive externals the inlined RDF stack pulls in.
 *
 * `tsc` still emits the `.d.ts` declarations; esbuild owns the JS. The committed
 * `dist/` is kept in sync with `src/` by `scripts/check-dist-fresh.mjs`.
 */
// biome-ignore lint/style/useNodejsImportProtocol: agent imports allow only bare package names or relative paths
import { execFileSync } from "child_process";
import { build } from "esbuild";
// biome-ignore lint/style/useNodejsImportProtocol: agent imports allow only bare package names or relative paths
import { readFileSync, rmSync } from "fs";
// biome-ignore lint/style/useNodejsImportProtocol: agent imports allow only bare package names or relative paths
import { dirname, isAbsolute, join, resolve } from "path";
// biome-ignore lint/style/useNodejsImportProtocol: agent imports allow only bare package names or relative paths
import { fileURLToPath } from "url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outdir = join(root, "dist");

/** The off-npm `@jeswr/*` packages we INLINE (everything else stays external). */
const INLINE = new Set([
  "@jeswr/solid-vc",
  "@jeswr/solid-odrl",
  "@jeswr/rdf-serialize",
  "@jeswr/guarded-fetch",
  "@jeswr/fetch-rdf",
]);

/**
 * Known transitive externals the inlined `@jeswr/*` code (and the RDF stack) pull
 * in but that are not direct `package.json` deps — kept external (all npm-published).
 */
const EXTERNAL_TRANSITIVE = [
  "@rdfjs/dataset",
  "@rdfjs/data-model",
  "@rdfjs/environment",
  "@rdfjs/namespace",
  "@rdfjs/term-map",
  "@rdfjs/term-set",
  "@rdfjs/to-ntriples",
  "rdf-data-factory",
  "multiformats/bases/base58",
];

/**
 * The full EXTERNAL set: every `package.json` dependency + devDependency EXCEPT
 * the inlined `@jeswr/*` packages, plus the known transitive externals. Computed
 * from `package.json` so adding an npm dep automatically keeps it external.
 */
function externals() {
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  const declared = [
    ...Object.keys(pkg.dependencies ?? {}),
    ...Object.keys(pkg.devDependencies ?? {}),
  ].filter((name) => !INLINE.has(name));
  return [...new Set([...declared, ...EXTERNAL_TRANSITIVE])];
}

async function main(buildDir = outdir) {
  // 1. Clean target then bundle the runtime JS (esbuild owns dist/index.js).
  rmSync(buildDir, { recursive: true, force: true });
  await build({
    entryPoints: [join(root, "src", "index.ts")],
    outfile: join(buildDir, "index.js"),
    bundle: true,
    format: "esm",
    platform: "node",
    target: "node24",
    // Inline ONLY the @jeswr/* git deps; keep the npm-published deps external.
    external: externals(),
    sourcemap: true,
    legalComments: "none",
    logLevel: "warning",
  });

  // 2. Emit the .d.ts declarations (declaration-only — esbuild already wrote JS).
  execFileSync(
    "node",
    [
      join(root, "node_modules", "typescript", "bin", "tsc"),
      "-p",
      join(root, "tsconfig.build.json"),
      "--outDir",
      buildDir,
    ],
    { cwd: root, stdio: ["ignore", "ignore", "inherit"] },
  );
}

const argDir = process.argv[2];
await main(argDir ? (isAbsolute(argDir) ? argDir : resolve(process.cwd(), argDir)) : outdir);
