// AUTHORED-BY Claude Opus 5.6
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { spawnSync } from "child_process";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { fileURLToPath } from "url";
import { expect, it } from "vitest";
// @ts-expect-error Standalone Node scripts are deliberately JavaScript.
import { scenarioTimeout, startRun, within } from "../scripts/scenario-progress.mjs";

const run = (...args: string[]) => {
  const script = fileURLToPath(new URL("../scripts/run-scenarios.mjs", import.meta.url));
  const { status, stdout, stderr } = spawnSync(process.execPath, [script, ...args], {
    encoding: "utf8",
  });
  return { status, stdout, stderr };
};

it("limits each configuration to ten minutes, except while recording", () => {
  expect(scenarioTimeout([])).toBe(600_000);
  expect(scenarioTimeout([], { recording: true })).toBe(0);
  expect(scenarioTimeout(["--scenario-timeout=90"], { recording: true })).toBe(90_000);
  expect(scenarioTimeout(["--scenario-timeout=0"])).toBe(0);
  for (const bad of ["", " ", "soon", "-1", "Infinity", "99999999"])
    expect(() => scenarioTimeout([`--scenario-timeout=${bad}`])).toThrow(/number of seconds/);
});

it("prints one numbered line for each configuration, in the order they end", () => {
  const lines: string[] = [];
  let clock = 0;
  const progress = startRun(3, { log: (line: string) => lines.push(line), now: () => clock });
  const first = progress.begin({ id: "first" });
  const second = progress.begin({ id: "second", configuration: "attested" });
  const third = progress.begin({ id: "third" });
  clock = 1500;
  second.finished();
  clock = 4000;
  expect(first.overran(4000)).toContain("longer than the limit of 4 s");
  first.finished("the worker exited");
  third.finished("refused");
  expect(lines).toEqual([
    "[1/3] second (attested): done in 1.5 s",
    "[2/3] first (baseline): stopped after 4.0 s",
    "[3/3] third (baseline): failed after 4.0 s",
  ]);
});

it("rejects work that outlasts its limit and passes on everything else", async () => {
  const never = new Promise(() => {});
  await expect(within(never, 5, () => "too slow")).rejects.toThrow("too slow");
  await expect(within(Promise.resolve(1), 5_000, () => "too slow")).resolves.toBe(1);
  await expect(within(Promise.reject(new Error("own")), 0, () => "too slow")).rejects.toThrow(
    "own",
  );
});

// A stuck scenario used to hold the whole run in silence.
it("names the scenario that ran over the limit and ends the run", () => {
  const single = run(
    "--scenario=age-check",
    "--configuration=baseline",
    "--scenario-timeout=0.001",
  );
  expect(single.status).toBe(1);
  expect(single.stdout).toMatch(/\[1\/1\] age-check \(baseline\): stopped after/);
  expect(single.stderr).toContain("age-check (baseline): took longer than the limit");

  const pool = run("--scenario=mortgage-replay", "--jobs=2", "--scenario-timeout=0.001");
  expect(pool.status).toBe(1);
  expect(pool.stdout).toMatch(/mortgage-replay \(baseline\): stopped after/);
  expect(pool.stderr).toContain("mortgage-replay (baseline): took longer than the limit");
});
