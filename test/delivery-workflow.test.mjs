// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { existsSync, readFileSync } from "node:fs";
import { matchesGlob } from "node:path";
import { load } from "js-yaml";
import { describe, expect, it } from "vitest";
import { deliveryJobs } from "../scripts/gate-plan.mjs";
import { runCommand } from "./helpers/run-command.mjs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const gate = load(read(".github/workflows/gate.yml"));
const plan = (options = {}, path) =>
  deliveryJobs({
    changed: (paths) => paths.includes(path),
    ...options,
  });

describe("delivery plan", () => {
  it("runs only the affected suites and includes non-Turbo inputs", () => {
    expect(plan()).toEqual([]);
    const relay = plan({ relay: true });
    expect(relay.map(({ name }) => name)).toEqual(["relay-redis", "relay-e2e"]);
    const suite = plan({ suite: true });
    expect(suite.map(({ name }) => name)).toEqual(["suite-smoke", "shell-css-smoke", "tasks-css"]);
    for (const file of [
      "scripts/test-tasks-css.mjs",
      "tools/storage-conformance/package.json",
      "packages/agent-audit/test/css-process.mjs",
    ])
      expect(plan({}, file)).toEqual(suite);
    for (const file of [
      ".github/workflows/gate.yml",
      "scripts/gate-plan.mjs",
      "scripts/delivery-report.mjs",
      "pnpm-lock.yaml",
    ])
      expect(plan({}, file)).toEqual([...relay, ...suite]);
  });

  it("keeps whole regression files, welcome, shell and real CSS in bounded PR runs", () => {
    const [demo, css] = plan({ suite: true });
    expect(demo.config).toBe("playwright.config.ts");
    expect(demo.project).toBe("1280-light");
    for (const file of [
      "tasks/tasks-complete",
      "tasks/tasks-reminders",
      "tasks/tasks-frame",
      "calendar/views",
      "health/knowledge",
      "welcome/welcome",
      "shell/sign-in",
    ])
      expect(demo.specs.split(" ")).toContain(`e2e/${file}.spec.ts`);
    expect(css.config).toBe("playwright.css.config.ts");
    expect(css.specs).toContain("e2e/shell-css/sign-in.spec.ts");
    for (const row of [demo, css]) {
      expect(row.specs.split(" ").length).toBeLessThanOrEqual(10);
      for (const spec of row.specs.split(" "))
        expect(existsSync(new URL(`../apps/suite/${spec}`, import.meta.url)), spec).toBe(true);
    }
  });

  it("runs unfiltered six-project coverage nightly and manually, plus both Home capability variants", () => {
    expect(gate.on.schedule[0].cron).toBeTruthy();
    expect(gate.jobs.plan.steps.at(-1).run).toContain("github.event_name == 'schedule'");
    expect(gate.jobs.plan.steps.at(-1).run).toContain("github.event_name == 'workflow_dispatch'");
    const rows = plan({ full: true });
    expect(new Set(rows.map(({ name }) => name)).size).toBe(rows.length);
    for (const config of ["playwright.config.ts", "playwright.css.config.ts"]) {
      const projects = rows.filter((row) => row.config === config && !row.specs);
      expect(projects.map(({ project }) => project).sort()).toEqual([
        "1280-dark",
        "1280-light",
        "375-dark",
        "375-light",
        "768-dark",
        "768-light",
      ]);
    }
    const visual = rows.find(({ config }) => config === "playwright.visual.config.ts");
    expect(visual).toBeDefined();
    expect(visual.specs || visual.project).toBeFalsy();
    expect(
      rows
        .filter(({ specs }) => specs === "e2e/home/requests.spec.ts")
        .map(({ caps }) => JSON.parse(caps)),
    ).toEqual([{ accessRequests: true }, { accessRequests: true, grantExpiry: true }]);
    expect(rows.map(({ name }) => name)).toEqual(
      expect.arrayContaining(["relay-redis", "relay-e2e", "tasks-css"]),
    );
  });
});

describe("delivery gating", () => {
  const { delivery, gate: aggregate } = gate.jobs;
  it("fails the final gate on failed, cancelled or unexpectedly skipped planned jobs", () => {
    expect(aggregate.needs).toContain("delivery");
    const step = aggregate.steps.at(-1);
    expect(step.env.DELIVERY).toContain("needs.delivery.result");
    expect(step.env.PLANNED_DELIVERY).toContain("needs.plan.outputs.delivery");
    const status = (result, planned) =>
      runCommand("bash", ["-ec", step.run], {
        env: {
          ...process.env,
          PLAN: "success",
          SHARD: "success",
          NATIVE: "success",
          COVERAGE: "success",
          PLANNED_NATIVE: "true",
          PLANNED_SUITE: "true",
          DELIVERY: result,
          PLANNED_DELIVERY: planned,
        },
      }).status;
    expect(status("success", "true")).toBe(0);
    expect(status("skipped", "false")).toBe(0);
    for (const result of ["skipped", "failure", "cancelled"])
      expect(status(result, "true")).toBe(1);
  });

  it("runs independent checks once and retains evidence even on failure", () => {
    expect(delivery.strategy["fail-fast"]).toBe(false);
    expect(delivery.strategy.matrix.include).toContain("fromJSON(needs.plan.outputs.delivery)");
    expect(delivery.if).toContain("needs.plan.outputs.delivery != '[]'");
    const steps = delivery.steps;
    const commands = steps.map(({ run }) => run).join("\n");
    expect(commands).toContain("pnpm install --frozen-lockfile");
    expect(commands).toContain("playwright install --with-deps chromium");
    expect(commands).toContain("--retries=0");
    expect(commands).toContain("--update-snapshots=none");
    expect(commands).toContain("--reporter=list,json");
    expect(commands).toContain("--global-timeout=");
    expect(steps.find(({ run }) => run?.includes("playwright test")).env.MATRIX).toBe("1");
    expect(commands).toContain("node scripts/test-tasks-css.mjs");
    expect(commands).not.toMatch(/\|\||--pass-with-no-tests|--last-failed/);
    expect(steps.some((step) => step["continue-on-error"])).toBe(false);
    expect(steps.find(({ run }) => run?.includes("delivery-report.mjs")).if).toContain("always()");
    expect(steps.find(({ uses }) => uses?.startsWith("actions/upload-artifact@")).if).toContain(
      "always()",
    );
  });

  it("provides redis-server on PATH for the required contract and isolates push e2e", () => {
    const commands = delivery.steps.map(({ run }) => run).join("\n");
    expect(commands).toMatch(
      /apt-get install .*redis-server[\s\S]*redis-server --version[\s\S]*run test:redis-live/,
    );
    expect(commands).toContain("run test:e2e");
    const { scripts } = JSON.parse(read("apps/notification-relay/package.json"));
    expect(scripts.test).toBe("pnpm run test:unit");
    expect(scripts["test:unit"]).not.toContain("e2e");
    expect(scripts["test:redis-live"]).toContain("RELAY_REQUIRE_LIVE_REDIS=1");
  });

  it("runs the writer Vitest file for a Home-only change on a PR or push", () => {
    const extension = load(read(".github/workflows/extension.yml"));
    for (const event of ["pull_request", "push"])
      expect(
        extension.on[event].paths.some((path) =>
          matchesGlob("apps/suite/src/apps/home/lib/templates/index.ts", path),
        ),
      ).toBe(true);
    const commands = extension.jobs.e2e.steps.map(({ run }) => run).join("\n");
    expect(commands).toMatch(
      /app-extension\^\.\.\.[\s\S]*app-extension exec vitest run --coverage.enabled=false test\/class-shapes-writers\.test\.ts/,
    );
  });
});
