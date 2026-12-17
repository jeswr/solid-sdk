// AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-pay)
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { JSON_SCHEMA, load } from "js-yaml";

const EXPLORER_ID = "prj_9r9z3AMuYPM8S5WtCRLG33i2EyIz";

function localProjectId(path) {
  if (!lstatSync(path, { throwIfNoEntry: false })) return;
  try {
    const { projectId } = JSON.parse(readFileSync(path, "utf8"));
    if (typeof projectId === "string" && projectId.trim() === projectId && projectId)
      return projectId;
  } catch {
    // Report the invalid link without echoing the file.
  }
  throw new Error("Could not verify the Vercel project link.");
}

function publicProjectIds(app) {
  const directory = resolve(app, "../../.github/workflows");
  const ids = new Set([EXPLORER_ID]);
  try {
    for (const filename of readdirSync(directory)) {
      if (!filename.endsWith(".yml") && !filename.endsWith(".yaml")) continue;
      const workflow = load(readFileSync(join(directory, filename), "utf8"), {
        schema: JSON_SCHEMA,
      });
      // A workflow can assign the project at the workflow, job or step level.
      const visited = new Set();
      const pending = [workflow];
      while (pending.length) {
        const item = pending.pop();
        if (!item || typeof item !== "object" || visited.has(item)) continue;
        visited.add(item);
        if (typeof item.VERCEL_PROJECT_ID === "string") ids.add(item.VERCEL_PROJECT_ID.trim());
        for (const value of Object.values(item)) pending.push(value);
      }
    }
  } catch {
    throw new Error("Could not verify the public Vercel projects from the deployment workflows.");
  }
  const local = localProjectId(join(app, ".vercel", "project.json"));
  if (local) ids.add(local);
  return ids;
}

export function deployReal(
  args,
  {
    app = fileURLToPath(new URL("../", import.meta.url)),
    run = (command, options) => execFileSync("vercel", command, { ...options, stdio: "inherit" }),
  } = {},
) {
  const usage = "Use --scope <team>, with optional --prod.";
  let values;
  try {
    ({ values } = parseArgs({
      args,
      options: {
        scope: { type: "string" },
        prod: { type: "boolean" },
      },
    }));
  } catch {
    throw new Error(usage);
  }
  const { scope, prod } = values;
  const slug = /^[a-z0-9][a-z0-9_.-]*$/i;
  if (!scope || !slug.test(scope)) throw new Error(usage);
  const { ERRAND_REAL_PROJECT_ID: projectId, ERRAND_REAL_ORG_ID: orgId } = process.env;
  if (!projectId || projectId.trim() !== projectId || !/^prj_[a-zA-Z0-9_-]+$/.test(projectId))
    throw new Error("Set ERRAND_REAL_PROJECT_ID to the approved test-real Vercel project ID.");
  if (!orgId || orgId.trim() !== orgId || !/^team_[a-zA-Z0-9_-]+$/.test(orgId))
    throw new Error("Set ERRAND_REAL_ORG_ID to the Vercel team ID for --scope.");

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

  // Clear links left by earlier deploy attempts before verifying this target.
  rmSync(link, { force: true });
  if (publicProjectIds(app).has(projectId))
    throw new Error(
      "The test-real staging directory must use a project separate from the public app.",
    );

  const env = { ...process.env };
  delete env.VERCEL_PROJECT_ID;
  delete env.VERCEL_ORG_ID;

  const target = prod ? "production" : "preview";
  writeFileSync(builds, `${JSON.stringify({ target, builds: [] })}\n`);
  try {
    writeFileSync(link, `${JSON.stringify({ projectId, orgId })}\n`, { flag: "wx" });
    run(["deploy", "--prebuilt", "--scope", scope, ...(prod ? ["--prod"] : [])], { cwd, env });
  } catch (error) {
    rmSync(link, { force: true });
    throw error;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    deployReal(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  }
}
