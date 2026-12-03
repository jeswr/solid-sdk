// AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-pay)
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { deployReal } from "../scripts/deploy-real.mjs";

let app;
let staging;
let output;
let repo;
let workflows;
const args = ["--project", "errand-test", "--scope", "answerable"];

beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), "errand-deploy-"));
  app = join(repo, "apps", "agent-chat");
  workflows = join(repo, ".github", "workflows");
  mkdirSync(workflows, { recursive: true });
  staging = join(app, ".real-deploy");
  output = join(staging, ".vercel", "output");
  mkdirSync(output, { recursive: true });
  writeFileSync(join(output, "config.json"), '{"version":3}');
  writeFileSync(join(output, "builds.json"), '{"target":"preview","builds":[]}');
  vi.stubEnv("ERRAND_REAL_PROJECT_ID", "prj_test");
});

afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(repo, { recursive: true, force: true });
});

function vcli(projectId = "prj_test", projectName) {
  return vi.fn((command, options) => {
    expect(options.cwd).toBe(staging);
    if (command[0] === "link")
      writeFileSync(
        join(staging, ".vercel", "project.json"),
        JSON.stringify({ projectId, projectName }),
      );
  });
}

it.each(
  [[], args.slice(0, 2), args.slice(2), ["--project", "--prod", ...args.slice(2)]].map((input) => ({
    input,
  })),
)("requires an explicit valid project and scope before invoking Vercel (%j)", ({ input }) => {
  const run = vcli();
  expect(() => deployReal(input, { app, run })).toThrow(/project|scope/i);
  expect(run).not.toHaveBeenCalled();
});

it("refuses a staging link to the public project even when the requested name differs", () => {
  mkdirSync(join(app, ".vercel"));
  const publicLink = join(app, ".vercel", "project.json");
  writeFileSync(publicLink, '{"projectId":"prj_public"}');
  vi.stubEnv("ERRAND_REAL_PROJECT_ID", "prj_public");
  const run = vcli("prj_public");
  expect(() => deployReal(args, { app, run })).toThrow(/public app/i);
  expect(run).toHaveBeenCalledOnce();
  expect(readFileSync(publicLink, "utf8")).toBe('{"projectId":"prj_public"}');
});

it.each([
  "prj_firstWorkflow",
  "prj_secondWorkflow",
  "prj_nestedStep",
])("refuses the linked ID %s found in workflow files even when explicitly allowed", (projectId) => {
  writeFileSync(join(workflows, "first.yml"), 'env: {VERCEL_PROJECT_ID: "prj_firstWorkflow"}');
  writeFileSync(
    join(workflows, "second.yml"),
    `env:\n  VERCEL_PROJECT_ID: prj_secondWorkflow # public deploy\njobs:\n  deploy:\n    steps:\n      - env:\n          VERCEL_PROJECT_ID: 'prj_nestedStep'\n`,
  );
  vi.stubEnv("ERRAND_REAL_PROJECT_ID", projectId);
  const run = vcli(projectId);
  expect(() => deployReal(args, { app, run })).toThrow(/public app/i);
  expect(run.mock.calls.map(([command]) => command[0])).toEqual(["link"]);
});

it("refuses the public explorer's fixed ID without a matching workflow or local link", () => {
  const projectId = "prj_9r9z3AMuYPM8S5WtCRLG33i2EyIz";
  vi.stubEnv("ERRAND_REAL_PROJECT_ID", projectId);
  const run = vcli(projectId);
  expect(() => deployReal(args, { app, run })).toThrow(/public app/i);
  expect(run.mock.calls.map(([command]) => command[0])).toEqual(["link"]);
});

it("requires ERRAND_REAL_PROJECT_ID before linking", () => {
  vi.stubEnv("ERRAND_REAL_PROJECT_ID", undefined);
  const run = vcli();
  expect(() => deployReal(args, { app, run })).toThrow(/ERRAND_REAL_PROJECT_ID/);
  expect(run).not.toHaveBeenCalled();
});

it("refuses a linked ID different from ERRAND_REAL_PROJECT_ID", () => {
  const run = vcli("prj_wrongTest");
  expect(() => deployReal(args, { app, run })).toThrow(/ERRAND_REAL_PROJECT_ID/);
  expect(run.mock.calls.map(([command]) => command[0])).toEqual(["link"]);
});

it("refuses the explorer name declared by the workflow before linking", () => {
  writeFileSync(join(workflows, "answerable-explorer.yml"), 'name: "public-explorer"\n');
  const run = vcli();
  expect(() =>
    deployReal(["--project", "PUBLIC-explorer", ...args.slice(2)], { app, run }),
  ).toThrow(/public app/i);
  expect(run).not.toHaveBeenCalled();
});

it("refuses the linked explorer project name when the requested name differs", () => {
  writeFileSync(join(workflows, "answerable-explorer.yml"), "name: public-explorer\n");
  const run = vcli("prj_test", "public-explorer");
  expect(() => deployReal(args, { app, run })).toThrow(/public app/i);
  expect(run.mock.calls.map(([command]) => command[0])).toEqual(["link"]);
});

it("refuses staging Vercel metadata that points at the public app's metadata", () => {
  const publicVercel = join(app, ".vercel");
  mkdirSync(publicVercel);
  rmSync(join(staging, ".vercel"), { recursive: true });
  symlinkSync(publicVercel, join(staging, ".vercel"), "junction");
  const run = vcli();
  expect(() => deployReal(args, { app, run })).toThrow(/dedicated test-real/);
  expect(run).not.toHaveBeenCalled();
});

it.each([
  { flags: [] },
  { flags: ["--prod"] },
])("previews by default and requires --prod for production ($flags)", ({ flags }) => {
  vi.stubEnv("VERCEL_PROJECT_ID", "prj_public");
  vi.stubEnv("VERCEL_ORG_ID", "team_public");
  const run = vcli();
  deployReal([...args, ...flags], { app, run });
  expect(run.mock.calls.map(([command]) => command)).toEqual([
    ["link", ...args, "--yes"],
    ["deploy", "--prebuilt", "--scope", "answerable", ...flags],
  ]);
  for (const [, { env }] of run.mock.calls) {
    expect(env.VERCEL_PROJECT_ID).toBeUndefined();
    expect(env.VERCEL_ORG_ID).toBeUndefined();
  }
  expect(JSON.parse(readFileSync(join(output, "builds.json"), "utf8")).target).toBe(
    flags.length ? "production" : "preview",
  );
});
