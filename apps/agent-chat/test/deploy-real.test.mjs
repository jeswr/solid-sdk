// AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-pay)
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { deployReal } from "../scripts/deploy-real.mjs";

let app;
let staging;
let output;
const args = ["--project", "errand-test", "--scope", "answerable"];

beforeEach(() => {
  app = mkdtempSync(join(tmpdir(), "errand-deploy-"));
  staging = join(app, ".real-deploy");
  output = join(staging, ".vercel", "output");
  mkdirSync(output, { recursive: true });
  writeFileSync(join(output, "config.json"), '{"version":3}');
  writeFileSync(join(output, "builds.json"), '{"target":"preview","builds":[]}');
});

afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(app, { recursive: true, force: true });
});

function vcli(projectId = "prj_test") {
  return vi.fn((command, options) => {
    expect(options.cwd).toBe(staging);
    if (command[0] === "link")
      writeFileSync(join(staging, ".vercel", "project.json"), JSON.stringify({ projectId }));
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
  const run = vcli("prj_public");
  expect(() => deployReal(args, { app, run })).toThrow(/public app/i);
  expect(run).toHaveBeenCalledOnce();
  expect(readFileSync(publicLink, "utf8")).toBe('{"projectId":"prj_public"}');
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
