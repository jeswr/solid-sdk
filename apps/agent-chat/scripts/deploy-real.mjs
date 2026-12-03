// AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-pay)
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

function linkedProject(path, optional = false) {
  if (!lstatSync(path, { throwIfNoEntry: false }) && optional) return;
  try {
    const { projectId } = JSON.parse(readFileSync(path, "utf8"));
    if (typeof projectId === "string" && projectId.trim() === projectId && projectId)
      return projectId;
  } catch {
    // Report the invalid link without echoing the file.
  }
  throw new Error("Could not verify the Vercel project link.");
}

export function deployReal(
  args,
  {
    app = fileURLToPath(new URL("../", import.meta.url)),
    run = (command, options) => execFileSync("vercel", command, { ...options, stdio: "inherit" }),
  } = {},
) {
  const usage = "Use --project <name> and --scope <team>, with optional --prod.";
  let values;
  try {
    ({ values } = parseArgs({
      args,
      options: {
        project: { type: "string" },
        scope: { type: "string" },
        prod: { type: "boolean" },
      },
    }));
  } catch {
    throw new Error(usage);
  }
  const { project, scope, prod } = values;
  const slug = /^[a-z0-9][a-z0-9_.-]*$/i;
  if (!project || !scope || !slug.test(project) || !slug.test(scope)) throw new Error(usage);

  const cwd = join(app, ".real-deploy");
  const vercel = join(cwd, ".vercel");
  const output = join(vercel, "output");
  const config = join(output, "config.json");
  const builds = join(output, "builds.json");
  const link = join(vercel, "project.json");
  if (
    [cwd, vercel, output, builds, link].some((path) =>
      lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink(),
    ) ||
    !existsSync(config) ||
    !existsSync(builds)
  )
    throw new Error("Run build:real to create a dedicated test-real prebuilt deployment first.");

  const publicProjectId = linkedProject(join(app, ".vercel", "project.json"), true);
  const env = { ...process.env };
  delete env.VERCEL_PROJECT_ID;
  delete env.VERCEL_ORG_ID;
  run(["link", "--project", project, "--scope", scope, "--yes"], { cwd, env });
  if (linkedProject(link) === publicProjectId)
    throw new Error("The test-real staging directory is linked to the public app project.");

  const target = prod ? "production" : "preview";
  writeFileSync(builds, `${JSON.stringify({ target, builds: [] })}\n`);
  run(["deploy", "--prebuilt", "--scope", scope, ...(prod ? ["--prod"] : [])], { cwd, env });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    deployReal(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  }
}
