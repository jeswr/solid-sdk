// AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-pay)
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { deployReal } from "../scripts/deploy-real.mjs";

let app;
let staging;
let output;
let link;
let repo;
let workflows;
const args = ["--scope", "answerable"];

beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), "errand-deploy-"));
  app = join(repo, "apps", "agent-chat");
  workflows = join(repo, ".github", "workflows");
  mkdirSync(workflows, { recursive: true });
  staging = join(app, ".real-deploy");
  output = join(staging, ".vercel", "output");
  link = join(staging, ".vercel", "project.json");
  mkdirSync(output, { recursive: true });
  writeFileSync(join(output, "config.json"), '{"version":3}');
  writeFileSync(join(output, "builds.json"), '{"target":"preview","builds":[]}');
  vi.stubEnv("ERRAND_REAL_PROJECT_ID", "prj_test");
  vi.stubEnv("ERRAND_REAL_ORG_ID", "team_test");
});

afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(repo, { recursive: true, force: true });
});

it.each(
  [[], ["--scope"], ["--scope", "invalid/team"], [...args, "--project", "errand-test"]].map(
    (input) => ({
      input,
    }),
  ),
)("requires an explicit valid scope and rejects name-based linking (%j)", ({ input }) => {
  const run = vi.fn();
  expect(() => deployReal(input, { app, run })).toThrow(/scope/i);
  expect(run).not.toHaveBeenCalled();
  expect(existsSync(link)).toBe(false);
});

it.each([
  false,
  true,
])("refuses the public project and leaves no staging link (existing link: %s)", (existingLink) => {
  mkdirSync(join(app, ".vercel"));
  const publicLink = join(app, ".vercel", "project.json");
  writeFileSync(publicLink, '{"projectId":"prj_public"}');
  if (existingLink) writeFileSync(link, '{"projectId":"prj_public"}');
  vi.stubEnv("ERRAND_REAL_PROJECT_ID", "prj_public");
  const run = vi.fn();
  expect(() => deployReal(args, { app, run })).toThrow(/public app/i);
  expect(run).not.toHaveBeenCalled();
  expect(existsSync(link)).toBe(false);
  expect(readFileSync(publicLink, "utf8")).toBe('{"projectId":"prj_public"}');
});

it.each([
  "prj_firstWorkflow",
  "prj_secondWorkflow",
  "prj_nestedStep",
  "prj_yamlWorkflow",
])("refuses ID %s found in workflow files even when configured explicitly", (projectId) => {
  writeFileSync(join(workflows, "first.yml"), 'env: {VERCEL_PROJECT_ID: "prj_firstWorkflow"}');
  writeFileSync(
    join(workflows, "second.yml"),
    `env:\n  VERCEL_PROJECT_ID: prj_secondWorkflow # public deploy\njobs:\n  deploy:\n    steps:\n      - env:\n          VERCEL_PROJECT_ID: 'prj_nestedStep'\n`,
  );
  writeFileSync(join(workflows, "third.yaml"), "env: {VERCEL_PROJECT_ID: prj_yamlWorkflow}");
  vi.stubEnv("ERRAND_REAL_PROJECT_ID", projectId);
  const run = vi.fn();
  expect(() => deployReal(args, { app, run })).toThrow(/public app/i);
  expect(run).not.toHaveBeenCalled();
  expect(existsSync(link)).toBe(false);
});

it("refuses the public explorer's fixed ID without a matching workflow or local link", () => {
  const projectId = "prj_9r9z3AMuYPM8S5WtCRLG33i2EyIz";
  vi.stubEnv("ERRAND_REAL_PROJECT_ID", projectId);
  const run = vi.fn();
  expect(() => deployReal(args, { app, run })).toThrow(/public app/i);
  expect(run).not.toHaveBeenCalled();
  expect(existsSync(link)).toBe(false);
});

it("requires ERRAND_REAL_PROJECT_ID before linking", () => {
  vi.stubEnv("ERRAND_REAL_PROJECT_ID", undefined);
  const run = vi.fn();
  expect(() => deployReal(args, { app, run })).toThrow(/ERRAND_REAL_PROJECT_ID/);
  expect(run).not.toHaveBeenCalled();
  expect(existsSync(link)).toBe(false);
});

it.each([
  undefined,
  "answerable",
  "team_",
  "team_test\n",
])("requires a valid ERRAND_REAL_ORG_ID before linking (%j)", (orgId) => {
  vi.stubEnv("ERRAND_REAL_ORG_ID", orgId);
  const run = vi.fn();
  expect(() => deployReal(args, { app, run })).toThrow(/ERRAND_REAL_ORG_ID/);
  expect(run).not.toHaveBeenCalled();
  expect(existsSync(link)).toBe(false);
});

it("removes the staging link when the deploy step throws", () => {
  const failure = new Error("Vercel deploy failed");
  const run = vi.fn(() => {
    expect(JSON.parse(readFileSync(link, "utf8"))).toEqual({
      projectId: "prj_test",
      orgId: "team_test",
    });
    throw failure;
  });
  expect(() => deployReal(args, { app, run })).toThrow(failure);
  expect(run).toHaveBeenCalledOnce();
  expect(existsSync(link)).toBe(false);
});

it("refuses staging Vercel metadata that points at the public app's metadata", () => {
  const publicVercel = join(app, ".vercel");
  mkdirSync(publicVercel);
  rmSync(join(staging, ".vercel"), { recursive: true });
  symlinkSync(publicVercel, join(staging, ".vercel"), "junction");
  const run = vi.fn();
  expect(() => deployReal(args, { app, run })).toThrow(/dedicated test-real/);
  expect(run).not.toHaveBeenCalled();
});

it.each([
  { flags: [] },
  { flags: ["--prod"] },
])("previews by default and requires --prod for production ($flags)", ({ flags }) => {
  vi.stubEnv("VERCEL_PROJECT_ID", "prj_public");
  vi.stubEnv("VERCEL_ORG_ID", "team_public");
  const run = vi.fn((_command, { cwd, env }) => {
    expect(cwd).toBe(staging);
    expect(env.VERCEL_PROJECT_ID).toBeUndefined();
    expect(env.VERCEL_ORG_ID).toBeUndefined();
    expect(JSON.parse(readFileSync(link, "utf8"))).toEqual({
      projectId: "prj_test",
      orgId: "team_test",
    });
    expect(JSON.parse(readFileSync(join(output, "builds.json"), "utf8")).target).toBe(
      flags.length ? "production" : "preview",
    );
  });
  deployReal([...args, ...flags], { app, run });
  expect(run.mock.calls.map(([command]) => command)).toEqual([
    ["deploy", "--prebuilt", ...args, ...flags],
  ]);
});
