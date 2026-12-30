// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { check, type Source } from "./release.ts";

interface Options {
  out: string;
  check?: boolean;
  lock?: string;
  "update-lock"?: boolean;
}

/** Compare every file, including the lock, without executing the generated JavaScript. */
function compare(out: string, fresh: string) {
  const names = new Set(readdirSync(out));
  for (const name of readdirSync(fresh)) {
    if (!names.delete(name)) throw new Error(`Missing ${join(out, name)}`);
    if (!readFileSync(join(out, name)).equals(readFileSync(join(fresh, name))))
      throw new Error(`${join(out, name)} has changed. Run pnpm run codegen.`);
  }
  if (names.size) throw new Error(`Unexpected files in ${out}: ${[...names].join(", ")}`);
}

/** Build from the verified release and bindings, using the package's own locked generator. */
export async function generate(dir: string, options: Options, source?: Source) {
  if (options.check && (options["update-lock"] || options.lock !== undefined))
    throw new Error("--check cannot change the lock or use a different one");
  const configs = ["codegen.config.json", "codegen/codegen.config.json"].filter((name) =>
    existsSync(join(dir, name)),
  );
  if (configs.length !== 1) throw new Error("Expected one codegen.config.json here or in codegen/");
  const upstream = source ? await Promise.all([source(".ttl"), source(".shacl.ttl")]) : undefined;
  const inputs = check(dir, upstream);
  const temp = mkdtempSync(join(tmpdir(), "concord-model-"));
  try {
    const ontology = join(temp, "ontology.ttl");
    const shapes = join(temp, "shapes.ttl");
    writeFileSync(ontology, inputs.ontology);
    writeFileSync(shapes, inputs.shapes);
    const out = resolve(dir, options.out);
    const dest = options.check ? join(temp, "generated") : out;
    // An in-place build lets the generator verify its previous manifest and input lock as usual.
    const args = [
      "node_modules/@jeswr/federation-codegen/dist/cli.js",
      "gen",
      "--ontology",
      ontology,
      "--shapes",
      shapes,
      "--config",
      ...configs,
      "--out",
      dest,
    ];
    if (options.lock !== undefined) args.push("--lock", options.lock);
    if (options["update-lock"]) args.push("--update-lock");
    execFileSync(process.execPath, args, { cwd: dir, stdio: "inherit" });
    if (options.check) compare(out, dest);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}
