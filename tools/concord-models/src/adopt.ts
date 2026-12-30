// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const oldScript =
  /^node node_modules\/@jeswr\/federation-codegen\/dist\/cli\.js gen --ontology codegen\/(?:concord\/)?ontology\.ttl --shapes codegen\/shapes\.ttl --config (?:codegen\/)?codegen\.config\.json --out src\/generated$/;
const newScript =
  "node node_modules/@jeswr/concord-models/src/cli.ts federation-codegen --out src/generated";

function pnpm(cwd: string, args: string[]) {
  execFileSync("pnpm", args, { cwd, stdio: "inherit" });
}

/** Change exactly one script, only for a confirmed match. Leave all release and model files alone. */
export function adopt(concord: string, dir: string, run = pnpm): boolean {
  const file = join(dir, "package.json");
  const read = () => readFileSync(file, "utf8");
  const before = read();
  const { scripts, devDependencies } = JSON.parse(before);
  const script = scripts?.codegen;
  if (script === newScript) return false;
  if (!existsSync(join(dir, "codegen/concord.json"))) throw new Error(`No Concord pin in ${dir}`);
  for (const tool of ["@jeswr/concord-models", "@jeswr/federation-codegen"]) {
    if (devDependencies?.[tool] !== "workspace:*") throw new Error(`${file} needs ${tool}`);
  }
  const oldLine = `"codegen": "${script}"`;
  const newLine = `"codegen": "${newScript}"`;
  if (!oldScript.test(script) || before.split(oldLine).length !== 2)
    throw new Error(`Unrecognised codegen script in ${file}`);

  run(join(concord, "packages/core"), ["run", "solid-model", "--package", dir, "--check"]);
  if (read() !== before) throw new Error(`${file} changed during the check`);
  writeFileSync(file, before.replace(oldLine, newLine));
  try {
    run(dir, ["run", "lint"]);
    run(dir, ["run", "typecheck"]);
    run(dir, ["run", "test", "--maxWorkers=1"]);
    return true;
  } catch (error) {
    const current = read();
    if (current.split(newLine).length === 2) writeFileSync(file, current.replace(newLine, oldLine));
    throw error;
  }
}

if (import.meta.main) {
  const [concord, ...dirs] = process.argv.slice(2);
  if (!concord || !dirs.length)
    throw new Error("Use adopt.ts <Concord checkout> <SDK package> ...");
  for (const dir of dirs) {
    try {
      const changed = adopt(resolve(concord), resolve(dir));
      console.log(changed ? `Moved ${dir}` : `Already moved ${dir}`);
    } catch (error) {
      console.error(`${dir}: ${error instanceof Error ? error.message : error}`);
      process.exitCode = 1;
    }
  }
}
