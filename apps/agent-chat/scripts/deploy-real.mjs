// AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-pay)
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { JSON_SCHEMA, load } from "js-yaml";

const EXPLORER_ID = "prj_9r9z3AMuYPM8S5WtCRLG33i2EyIz";

function linkedProject(path, optional = false) {
  if (!lstatSync(path, { throwIfNoEntry: false }) && optional) return;
  try {
    const { projectId, projectName } = JSON.parse(readFileSync(path, "utf8"));
    if (typeof projectId === "string" && projectId.trim() === projectId && projectId)
      return { projectId, projectName: typeof projectName === "string" ? projectName : undefined };
  } catch {
    // Report the invalid link without echoing the file.
  }
  throw new Error("Could not verify the Vercel project link.");
}

function publicProjects(app) {
  const directory = resolve(app, "../../.github/workflows");
  const ids = new Set([EXPLORER_ID]);
  const names = new Set();
  try {
    for (const filename of readdirSync(directory)) {
      if (!filename.endsWith(".yml")) continue;
      const workflow = load(readFileSync(join(directory, filename), "utf8"), {
        schema: JSON_SCHEMA,
      });
      const explorer = filename === "answerable-explorer.yml";
      if (explorer && typeof workflow?.name === "string")
        names.add(workflow.name.trim().toLowerCase());
      // A workflow can assign the project at the workflow, job or step level.
      const visited = new Set();
      const pending = [workflow];
      while (pending.length) {
        const item = pending.pop();
        if (!item || typeof item !== "object" || visited.has(item)) continue;
        visited.add(item);
        if (typeof item.VERCEL_PROJECT_ID === "string") ids.add(item.VERCEL_PROJECT_ID.trim());
        if (explorer && typeof item.VERCEL_PROJECT_NAME === "string")
          names.add(item.VERCEL_PROJECT_NAME.trim().toLowerCase());
        for (const value of Object.values(item)) pending.push(value);
      }
    }
  } catch {
    throw new Error("Could not verify the public Vercel projects from the deployment workflows.");
  }
  const local = linkedProject(join(app, ".vercel", "project.json"), true);
  if (local) ids.add(local.projectId);
  return { ids, names };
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
  const expected = process.env.ERRAND_REAL_PROJECT_ID;
  if (!expected || expected.trim() !== expected || !/^prj_[a-z0-9_-]+$/i.test(expected))
    throw new Error("Set ERRAND_REAL_PROJECT_ID to the approved test-real Vercel project ID.");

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

  const { ids, names } = publicProjects(app);
  const publicProject =
    "The test-real staging directory must use a project separate from the public app.";
  if (names.has(project.toLowerCase())) throw new Error(publicProject);
  const env = { ...process.env };
  delete env.VERCEL_PROJECT_ID;
  delete env.VERCEL_ORG_ID;
  run(["link", "--project", project, "--scope", scope, "--yes"], { cwd, env });
  const { projectId, projectName } = linkedProject(link);
  if (ids.has(projectId) || (projectName && names.has(projectName.toLowerCase())))
    throw new Error(publicProject);
  if (projectId !== expected)
    throw new Error("The linked Vercel project does not match ERRAND_REAL_PROJECT_ID.");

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
