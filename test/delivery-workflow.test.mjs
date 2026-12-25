// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { existsSync, readFileSync } from "node:fs";
import { matchesGlob } from "node:path";
import { load } from "js-yaml";
import { describe, expect, it, vi } from "vitest";
import { deliveryJobs } from "../scripts/gate-plan.mjs";
import { runCommand } from "./helpers/run-command.mjs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const gate = load(read(".github/workflows/gate.yml"));
const plan = (options = {}, ...files) =>
  deliveryJobs({
    changed: (paths) =>
      paths[0].startsWith(":(exclude)")
        ? files.some((file) => !paths.includes(`:(exclude)${file}`))
        : files.some((file) => paths.includes(file)),
    ...options,
  });

describe("delivery plan", () => {
  it("runs only the affected suites and includes non-Turbo inputs", () => {
    expect(plan()).toEqual([]);
    const relay = plan({ relay: true });
    expect(relay.map(({ name }) => name)).toEqual(["relay-redis", "relay-e2e"]);
    const suite = plan({ suite: true });
    expect(suite.map(({ name }) => name)).toEqual([
      "suite-smoke",
      "suite-live-1",
      "suite-live-2",
      "suite-live-3",
      "tasks-css",
    ]);
    for (const file of [
      ".github/workflows/gate.yml",
      "scripts/gate-plan.mjs",
      "scripts/delivery-report.mjs",
      "pnpm-lock.yaml",
    ])
      expect(plan({}, file)).toEqual([...relay, ...suite]);
  });

  it("runs the Pod Migrator's journeys when it or a package it uses changes", () => {
    expect(plan({ migrator: true })).toEqual([{ name: "migrator-live" }]);
    const { steps } = gate.jobs.delivery;
    const journeys = steps.find(({ run }) => run?.includes("test:e2e:live"));
    expect(journeys.if).toBe("matrix.name == 'migrator-live'");
    expect(journeys["working-directory"]).toBe("apps/pod-migrator");
    expect(steps.find(({ env }) => env?.APP).env.APP).toContain(
      "matrix.name == 'migrator-live' && '@jeswr/app-pod-migrator'",
    );
  });

  it("isolates Tasks CSS harness changes even when Turbo marks the Suite affected", () => {
    const harness = [
      "scripts/test-tasks-css.mjs",
      "tools/storage-conformance/package.json",
      "packages/agent-audit/test/css-process.mjs",
    ];
    const tasks = [{ name: "tasks-css" }];
    for (const file of harness) expect(plan({}, file)).toEqual(tasks);
    expect(plan({ suite: true }, harness[2])).toEqual(tasks);
    expect(plan({ suite: true }, ...harness)).toEqual(tasks);
    expect(plan({ relay: true }, harness[0])).toEqual([...plan({ relay: true }), ...tasks]);
    expect(plan({ suite: true }, ...harness, "apps/suite/package.json")).toEqual(
      plan({ suite: true }),
    );
    expect(plan({}, ...harness, "pnpm-lock.yaml")).toEqual(plan({ suite: true, relay: true }));
  });

  it("keeps whole regression files, welcome, shell and real CSS in bounded PR runs", () => {
    const [demo, { second: acp, ...half }, otherHalf] = plan({ suite: true });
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
    expect(demo.specs.split(" ").length).toBeLessThanOrEqual(10);
    for (const spec of demo.specs.split(" "))
      expect(existsSync(new URL(`../apps/suite/${spec}`, import.meta.url)), spec).toBe(true);
    // Every live journey runs: unfiltered, against its own production build.
    const live = { name: "suite-live", config: "playwright.live.config.ts" };
    expect(half).toEqual({ ...live, name: "suite-live-1", shard: "1/3" });
    expect(otherHalf).toEqual({ ...live, name: "suite-live-2", shard: "2/3", second: acp });
    for (const shard of ["1/3", "2/3", "3/3"])
      expect(plan({ full: true })).toContainEqual({
        ...live,
        name: `suite-live-${shard[0]}`,
        shard,
      });
    // On a phone's screen they run nightly: another full set of 15 minutes for each pull request.
    expect(plan({ full: true })).toContainEqual({ ...live, name: "suite-live-phone", phone: "1" });
    // The other access-control system runs the account set-ups only.
    expect(acp).toEqual({
      name: "suite-live-acp",
      access: "acp",
      specs: "e2e/live/accounts.spec.ts e2e/live/chat-access.spec.ts",
    });
    for (const spec of acp.specs.split(" "))
      expect(existsSync(new URL(`../apps/suite/${spec}`, import.meta.url)), spec).toBe(true);
  });

  it("runs the specs of the apps a pull request touches, on a desktop and on a phone", () => {
    const smoke = plan({ suite: true })[0];
    const browser = { all: false, specs: ["e2e/trips.spec.ts", "e2e/groups.spec.ts"] };
    // A few specs share one runner and one build of the Suite.
    expect(plan({ suite: true, browser })[0]).toEqual({
      ...smoke,
      specs: `${smoke.specs} e2e/trips.spec.ts`,
      second: {
        name: "suite-phone",
        project: "375-light",
        specs: "e2e/trips.spec.ts e2e/groups.spec.ts",
      },
    });
    const more = Array.from({ length: 16 }, (_, index) => `e2e/${index}.spec.ts`);
    const [demo, phone] = plan({ suite: true, browser: { all: false, specs: more } });
    expect(demo.second).toBeUndefined();
    expect(phone).toEqual({
      name: "suite-phone",
      config: "playwright.config.ts",
      project: "375-light",
      specs: more.join(" "),
    });
    // Nothing of the Suite's own changed: the smoke files alone.
    expect(plan({ suite: true, browser: { all: false, specs: [] } })).toEqual(
      plan({ suite: true }),
    );
  });

  it("splits every spec between runners when a pull request changes shared code", () => {
    const shards = (rows) =>
      rows.filter(({ name, shard }) => shard && !name.startsWith("suite-live"));
    const wide = plan({ suite: true, browser: { all: true, specs: ["e2e/trips.spec.ts"] } });
    expect(shards(wide).map(({ shard }) => shard)).toEqual(
      [1, 2, 3, 4, 5, 6].map((shard) => `${shard}/6`),
    );
    for (const row of shards(wide)) {
      expect(row.specs).toBeUndefined();
      expect(row.project).toBe("1280-light");
    }
    expect(wide.some(({ name }) => name === "suite-smoke")).toBe(false);
    expect(wide.some(({ name }) => name === "suite-phone")).toBe(true);
    const specs = Array.from({ length: 46 }, (_, index) => `e2e/${index}.spec.ts`);
    const many = plan({ suite: true, browser: { all: false, specs } });
    const phones = shards(many).filter(({ project }) => project === "375-light");
    expect(shards(many)).toEqual([...shards(wide), ...phones]);
    expect(phones.map(({ name, shard }) => [name, shard])).toEqual([
      ["suite-phone-1", "1/2"],
      ["suite-phone-2", "2/2"],
    ]);
    // A phone run of every spec waits for the night.
    const both = plan({ suite: true, browser: { all: true, specs } });
    expect(shards(both)).toEqual(shards(wide));
    const step = gate.jobs.delivery.steps.find(({ run }) => run?.includes("playwright test"));
    expect(step.env.SHARD).toBe(`\${{ matrix.shard }}`);
    expect(step.run).toContain('args+=("--shard=$SHARD")');
    // The shard would split the second set too. Both halves of the live journeys carry theirs.
    for (const row of shards([...wide, ...many, ...both])) expect(row.second).toBeUndefined();
  });

  it("runs a spec that reads a changed package when no page uses that package", () => {
    const browser = { all: false, specs: ["e2e/agent/accounts.spec.ts"] };
    expect(plan({ browser })).toMatchObject([
      { name: "suite-smoke", second: { name: "suite-phone", specs: browser.specs[0] } },
    ]);
  });

  it("compares pictures on a pull request that changes what they show", () => {
    const visual = { name: "suite-visual", config: "playwright.visual.config.ts" };
    expect(plan({ suite: true }, "packages/suite-ui/src")).toContainEqual(visual);
    expect(plan({ suite: true })).not.toContainEqual(visual);
    expect(plan({ full: true })).toContainEqual(visual);
    // They are rendered again in the image that compares them.
    const render = load(read(".github/workflows/visual-baselines.yml")).jobs.render;
    expect(gate.jobs.delivery.container).toContain(`'${render.container}'`);
  });

  it("runs every live journey nightly on each kind of server and in each browser", () => {
    const rows = plan({ full: true }).filter(
      ({ name, shard }) => name.startsWith("suite-live") && (!shard || shard === "1/3"),
    );
    expect(
      rows
        .filter(({ phone }) => !phone)
        .map(({ css = "7", access = "wac", pods = "suffix", browser = "chromium" }) => [
          css,
          access,
          pods,
          browser,
        ]),
    ).toEqual([
      ["7", "wac", "suffix", "chromium"],
      ["7", "acp", "suffix", "chromium"],
      ["7", "wac", "subdomain", "chromium"],
      ["8", "wac", "suffix", "chromium"],
      ["8", "acp", "suffix", "chromium"],
      ["7", "wac", "suffix", "firefox"],
      ["7", "wac", "suffix", "webkit"],
    ]);
    for (const row of rows) expect(row.specs).toBeUndefined();
    const browser = gate.jobs.delivery.steps.find(({ run }) => run?.includes("playwright test"));
    for (const [variable, key] of [
      ["SUITE_CSS_VERSION", "css"],
      ["SUITE_CSS_ACCESS", "access"],
      ["SUITE_CSS_PODS", "pods"],
      ["SUITE_LIVE_BROWSER", "browser"],
      ["SUITE_E2E_PHONE", "phone"],
    ])
      expect(browser.env[variable]).toBe(`\${{ matrix.${key} }}`);
  });

  it("runs unfiltered six-project coverage nightly and manually, plus both Home capability variants", () => {
    expect(gate.on.schedule[0].cron).toBeTruthy();
    expect(gate.jobs.plan.steps.at(-1).run).toContain("github.event_name == 'schedule'");
    expect(gate.jobs.plan.steps.at(-1).run).toContain("github.event_name == 'workflow_dispatch'");
    const rows = plan({ full: true });
    expect(new Set(rows.map(({ name }) => name)).size).toBe(rows.length);
    for (const config of ["playwright.config.ts", "playwright.css.config.ts"]) {
      const projects = rows.filter((row) => row.config === config && !row.specs);
      const whole = projects.filter(({ shard }) => !shard || shard === "1/2");
      for (const { shard, ...row } of whole.filter(({ shard }) => shard))
        expect(projects).toContainEqual({
          ...row,
          name: row.name.replace(/1$/, "2"),
          shard: "2/2",
        });
      expect(whole.map(({ project }) => project).sort()).toEqual([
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
    ).toEqual([{ accessRequests: false }, { accessRequests: true, grantExpiry: true }]);
    expect(rows.map(({ name }) => name)).toEqual(
      expect.arrayContaining(["relay-redis", "relay-e2e", "tasks-css"]),
    );
  });
});

describe("hosted services", () => {
  it("keeps their sign-in details away from pull requests and from every artifact", () => {
    const { on, jobs } = load(read(".github/workflows/pod-hosts.yml"));
    expect(Object.keys(on).sort()).toEqual(["schedule", "workflow_dispatch"]);
    expect(jobs.journeys.if).toContain("github.ref == 'refs/heads/main'");
    expect(jobs.journeys.environment).toMatch(/^pod-host-/);
    expect(jobs.journeys.steps.some(({ uses }) => uses?.includes("upload-artifact"))).toBe(false);
  });
});

describe("delivery gating", () => {
  const { delivery, gate: aggregate } = gate.jobs;
  const cleanup = `trap 'kill "$server" 2>/dev/null || true' EXIT`;

  it("restores the matching shard's Turbo cache before building app dependencies", () => {
    const restore = delivery.steps.find(({ uses }) => uses?.startsWith("actions/cache/restore@"));
    const build = delivery.steps.find(({ run }) => run?.includes("turbo run build"));
    expect(restore?.with.path).toBe(".turbo/cache");
    expect(delivery.steps.indexOf(restore)).toBeLessThan(delivery.steps.indexOf(build));
    expect(delivery.env.TURBO_CACHE_PREFIX).toContain(
      "startsWith(matrix.name, 'relay-') && 'turbo-rest-' || 'turbo-suite-1-'",
    );
    expect(restore.with["restore-keys"]).toBe(`\${{ env.TURBO_CACHE_PREFIX }}`);
    expect(restore.with.key).toBe(
      `\${{ env.TURBO_CACHE_PREFIX }}\${{ github.sha }}-\${{ github.run_id }}`,
    );
  });

  it("uses the Suite's pinned Playwright image and bundled Chromium only for visual checks", () => {
    const version = JSON.parse(read("apps/suite/package.json")).devDependencies["@playwright/test"];
    const visual = plan({ full: true }).find((row) => row.config === "playwright.visual.config.ts");
    expect(delivery.container).toBe(
      `\${{ matrix.name == '${visual.name}' && 'mcr.microsoft.com/playwright:v${version}-noble' || '' }}`,
    );
    const install = delivery.steps.find(({ run }) => run?.includes("playwright install"));
    expect(install.if).toBe(`matrix.config && matrix.name != '${visual.name}'`);
    expect(delivery.steps.find(({ run }) => run?.includes("playwright test")).shell).toBe("bash");
  });

  it("preserves the browser result when the server already exited", () => {
    const browser = delivery.steps.find(({ run }) => run?.includes("playwright test"));
    const trap = browser.run.match(/^\s*(trap .* EXIT)$/m)?.[1];
    expect(trap).toBe(cleanup);
    for (const status of [0, 17]) {
      const script = `kill() { return 1; }\nserver=123\n${trap}\nexit ${status}`;
      expect(runCommand("bash", ["-ec", script]).status).toBe(status);
    }
  });

  it.each([
    ["dedicated CI runner", "true", undefined, undefined],
    ["shared local host", undefined, undefined, "--max-old-space-size=3072"],
    ["explicit local options", undefined, "--max-old-space-size=4096", undefined],
  ])("uses the shell dev server heap policy for %s", async (_, ci, options, override) => {
    vi.resetModules();
    vi.stubEnv("CI", ci);
    vi.stubEnv("NODE_OPTIONS", options);
    // The config allocates a port only when the parent has not supplied one.
    vi.stubEnv("SUITE_CSS_PORT", "3000");
    try {
      const { default: config } = await import("../apps/suite/playwright.css.config.ts");
      const server = config.webServer.find(({ command }) => command.startsWith("next dev "));
      expect(server.env.SUITE_E2E).toBe("1");
      // Playwright merges these settings over the existing environment.
      expect(server.env.NODE_OPTIONS).toBe(override);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("fails the final gate on failed, cancelled or unexpectedly skipped planned jobs", () => {
    expect(aggregate.needs).toContain("delivery");
    const step = aggregate.steps.at(-1);
    expect(step.env.DELIVERY).toContain("needs.delivery.result");
    expect(step.env.PLANNED_DELIVERY).toContain("needs.plan.outputs.delivery");
    const status = (result, planned, shards = {}) =>
      runCommand("bash", ["-ec", step.run], {
        env: {
          ...process.env,
          PLAN: "success",
          SHARD: "success",
          NATIVE: "success",
          COVERAGE: "success",
          PLANNED_NATIVE: "true",
          PLANNED_SUITE: "true",
          PLANNED_SHARDS: "true",
          DELIVERY: result,
          PLANNED_DELIVERY: planned,
          ...shards,
        },
      }).status;
    expect(status("success", "true")).toBe(0);
    expect(status("skipped", "false")).toBe(0);
    // Only a manual run of some of the jobs plans no shard.
    const noShards = { SHARD: "skipped", PLANNED_SHARDS: "false" };
    expect(status("success", "true", noShards)).toBe(0);
    expect(status("success", "true", { SHARD: "skipped" })).toBe(1);
    for (const result of ["skipped", "failure", "cancelled"])
      expect(status(result, "true")).toBe(1);
  });

  it("runs and reports both sets of a shared runner, and fails when either does", () => {
    const { run } = delivery.steps.find((step) => step.run?.includes("playwright test"));
    const record = delivery.steps.find((step) => step.run?.includes("delivery-report.mjs")).run;
    const script = run.slice(run.indexOf("args=()"), run.indexOf('if [[ "$CONFIG"'));
    const sets = run.slice(run.indexOf("scenarios() {"));
    // `pnpm` and `node` print what they were given, and fail for the set named in FAILS.
    const stub = `() { echo "$SUITE_CSS_ACCESS $*"; if [[ "$*" == *"$FAILS"* ]]; then return 1; fi; }`;
    const bash = (body, env) =>
      runCommand("bash", ["-eo", "pipefail", "-c", `pnpm${stub}\nnode${stub}\n${body}`], {
        cwd: new URL("..", import.meta.url).pathname,
        env: {
          ...process.env,
          CONFIG: "playwright.live.config.ts",
          CHECK: "suite-live",
          PROJECT: "",
          SPECS: "",
          SHARD: "",
          SECOND: "suite-live-acp",
          SECOND_PROJECT: "",
          SECOND_SPECS: "test/gate-plan.test.mjs",
          SECOND_ACCESS: "acp",
          SUITE_CSS_ACCESS: "",
          LIMIT_MS: "1",
          RUNNER_TEMP: "/tmp",
          GITHUB_STEP_SUMMARY: "/dev/null",
          FAILS: "nothing",
          ...env,
        },
      });
    const both = bash(script + sets);
    expect(both.status).toBe(0);
    const [first, next] = both.stdout.trim().split("\n");
    expect(first).toMatch(/^exec playwright test/);
    expect(first).not.toContain("gate-plan.test.mjs");
    expect(next).toMatch(/^acp exec playwright test .*test\/gate-plan\.test\.mjs/);
    expect(next).toContain("--output=../../artifacts/playwright/suite-live-acp");
    const alone = bash(script + sets, { SECOND: "" });
    expect(alone.stdout.trim().split("\n")).toHaveLength(1);
    for (const Fails of ["gate-plan.test.mjs", "exec playwright"]) {
      const failed = bash(script + sets, { FAILS: Fails });
      expect(failed.status).toBe(1);
      expect(failed.stdout.trim().split("\n")).toHaveLength(2);
    }
    expect(bash(script + sets, { SPECS: "e2e/gone.spec.ts" }).status).toBe(1);
    for (const [Fails, status] of [
      ["nothing", 0],
      ["results.json", 1],
      ["second.json", 1],
    ]) {
      const reported = bash(record, { FAILS: Fails });
      expect(reported.status).toBe(status);
      expect(reported.stdout.trim().split("\n")).toHaveLength(2);
    }
  });

  it("lets a newer push to main replace a waiting run, and never stops one that has begun", () => {
    expect(gate.concurrency.group).toContain("(github.event_name == 'push' && 'main')");
    expect(gate.concurrency["cancel-in-progress"]).toBe(
      "${{ github.event_name == 'pull_request' }}",
    );
  });

  it("runs independent checks once and retains evidence even on failure", () => {
    expect(delivery.strategy["fail-fast"]).toBe(false);
    expect(delivery.strategy.matrix.include).toContain("fromJSON(needs.plan.outputs.delivery)");
    expect(delivery.if).toContain("needs.plan.outputs.delivery != '[]'");
    const steps = delivery.steps;
    const commands = steps.map(({ run }) => run).join("\n");
    expect(commands).toContain("pnpm install --frozen-lockfile");
    expect(commands).toContain('playwright install "${deps[@]}" "$BROWSER"');
    expect(commands).toContain("--retries=0");
    expect(commands).toContain("--update-snapshots=none");
    expect(commands).toContain("--reporter=list,json");
    expect(commands).toContain("--global-timeout=");
    expect(steps.find(({ run }) => run?.includes("playwright test")).env.MATRIX).toBe("1");
    expect(commands).toContain("node scripts/test-tasks-css.mjs");
    expect(commands.replace(cleanup, "")).not.toMatch(/\|\||--pass-with-no-tests|--last-failed/);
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

  it("runs the writer Vitest file for a Home-only change on a PR, and every night", () => {
    const extension = load(read(".github/workflows/extension.yml"));
    expect(
      extension.on.pull_request.paths.some((path) =>
        matchesGlob("apps/suite/src/apps/home/lib/templates/index.ts", path),
      ),
    ).toBe(true);
    expect(extension.on.schedule).toHaveLength(1);
    const commands = extension.jobs.e2e.steps.map(({ run }) => run).join("\n");
    expect(commands).toMatch(
      /app-extension\^\.\.\.[\s\S]*app-extension exec vitest run --coverage.enabled=false test\/class-shapes-writers\.test\.ts/,
    );
  });
});
