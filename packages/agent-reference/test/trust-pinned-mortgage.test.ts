// AUTHORED-BY Codex GPT-6
import { expect, it } from "vitest";
import { confinementDifferences } from "../src/engine/confinement.js";
import { loadCase } from "../src/engine/load.js";
import { runScenario } from "../src/engine/run.js";
import type { Scenario } from "../src/engine/schema.js";

it("uses only scoped own-list keys, confines the mortgage, and withholds the stranger returned by the index", async () => {
  const { profile, scenario } = loadCase(new URL("../", import.meta.url).pathname, "mortgage-main");
  const baseline = (await runScenario(profile, { ...scenario, branches: [] }))[0]!.trace!;
  const entry = scenario.configurations.find((c) => c.id === "trust-pinned-list")!;
  entry.world.branches = scenario.branches
    .filter((branch) => branch.onlyUnder === entry.id)
    .filter((b) => b.id === "stranger");
  const paths = await runScenario(profile, scenario, { configuration: "trust-pinned-list" });
  expect(paths.every((p) => !p.blocked)).toBe(true);
  expect(confinementDifferences(baseline, paths[0]!.trace!, "trust")).toEqual([]);
  const main = paths[0]!.trace!.events;
  expect(
    main
      .flatMap((e) => e.resolution?.path ?? [])
      .some((p) => p.kind === "register" || p.kind === "root"),
  ).toBe(false);
  const events = paths.find((p) => p.path === "stranger")!.trace!.events;
  expect(
    events.some(
      (e) =>
        e.agent === "sams-agent" &&
        e.check === "source" &&
        e.reason === "source-unknown" &&
        e.verdict === "fail",
    ),
  ).toBe(true);
  expect(
    events.some(
      (e) =>
        e.agent === "sams-agent" && e.kind === "ask-principal" && e.reason === "source-unknown",
    ),
  ).toBe(true);
  expect(
    events.some(
      (e) => e.agent === "sams-agent" && e.kind === "store" && e.caption.includes("Willow"),
    ),
  ).toBe(false);
}, 180_000);
it("never consults a configured register when the own list is missing, expired, blocked or out of scope", async () => {
  const { TrustResolver } = await import("../src/trust/resolver.js");
  const { TrustStore } = await import("../src/mechanisms/trust.js");
  const root = {
    id: "urn:root",
    name: "Fictional root",
    delegates: [
      {
        id: "urn:register",
        name: "Fictional register",
        answersFor: "lenders",
        answerTtlMs: 60000,
        entries: [
          {
            party: "urn:lender",
            authorizedFor: ["urn:op"],
            claimTypes: ["mortgage.product"],
            status: "authorized" as const,
            id: "urn:entry",
          },
        ],
      },
    ],
  };
  for (const ownList of [
    [],
    [{ party: "urn:lender", tasks: ["urn:other"] }],
    [{ party: "urn:lender", tasks: ["urn:op"], expiresAt: "2026-01-01T00:00:00Z" }],
    [{ party: "urn:lender", tasks: ["urn:op"], block: true }],
  ]) {
    const resolver = new TrustResolver({
      principal: "Sam",
      trust: TrustStore.empty("urn:sam"),
      name: () => "A fictional lender",
      root,
      ownList,
      ownListOnly: true,
    });
    expect(
      resolver.resolveRecipient({
        party: "urn:lender",
        task: "urn:op",
        taskLabel: "this mortgage",
        at: "2026-11-13T09:00:00Z",
      }).outcome,
    ).not.toBe("accepted");
    expect(
      resolver.resolveSource({
        evaluator: "urn:agent",
        source: "urn:lender",
        claimType: "mortgage.product",
        at: "2026-11-13T09:00:00Z",
      }).outcome,
    ).not.toBe("accepted");
  }
});

it("requires an unexpired cached registration for an offline regulated-role restriction", async () => {
  const { TrustResolver } = await import("../src/trust/resolver.js");
  const { TrustStore } = await import("../src/mechanisms/trust.js");
  const task = "urn:role:lender";
  const party = "urn:lender";
  const at = "2026-11-13T09:00:00Z";
  const expiresAt = "2026-11-14T09:00:00Z";
  const root = "urn:root";
  const register = "urn:register";
  const pinnedRegistrations = [
    {
      id: "urn:entry",
      party,
      authorizedFor: [task],
      status: "authorized" as const,
      expiresAt,
      root,
      register,
    },
  ];
  const options = {
    principal: "Sam",
    trust: TrustStore.empty("urn:sam"),
    name: String,
    ownListOnly: true,
    ownList: [{ party, tasks: [task] }],
  };
  const input = { party, task, taskLabel: "lender", at, registeredRole: true };
  expect(new TrustResolver(options).resolveRecipient(input).outcome).toBe("no-route");
  const resolver = new TrustResolver({
    ...options,
    pinnedRegistrations,
  });
  expect(resolver.resolveRecipient(input)).toMatchObject({
    outcome: "accepted",
    expires: expiresAt,
  });
  expect(resolver.resolveRecipient({ ...input, at: expiresAt }).outcome).toBe("not-accepted");
  for (const blocked of [root, register]) {
    const blockedResolver = new TrustResolver({
      ...options,
      ownList: [...options.ownList, { party: blocked, tasks: [], block: true }],
      pinnedRegistrations,
    });
    const result = blockedResolver.resolveRecipient(input);
    expect(result.outcome).toBe("blocked");
    expect(result.path).toContainEqual(
      expect.objectContaining({
        kind: "own-list",
        says: expect.stringContaining(blocked),
      }),
    );
    expect(blockedResolver.resolveRecipient({ ...input, at: expiresAt }).outcome).toBe(
      "not-accepted",
    );
  }
});

it("excludes a blocked register before provisioning the offline mortgage snapshot", async () => {
  const { profile, scenario } = loadCase(new URL("../", import.meta.url).pathname, "mortgage-main");
  const configuration = scenario.configurations.find(({ id }) => id === "trust-pinned-list")!;
  configuration.world.branches = [];
  const trust = configuration.world.trust as Pick<Scenario["trust"], "ownLists">;
  const entries = trust.ownLists["sam-agent"];
  const register = scenario.trust.root?.delegates.find(
    ({ answersFor }) => answersFor === "lenders",
  );
  if (!entries || !register) throw new Error("Offline registration fixture is missing.");
  const block = { party: register.id, tasks: [], block: true };
  scenario.trust.ownLists["sam-agent"]!.push(block);
  entries.push(block);
  const consent = scenario.script.findIndex(({ id }) => id === "consent");
  if (consent < 0) throw new Error("Missing consent step.");
  scenario.script = scenario.script.slice(0, consent);
  const [path] = await runScenario(profile, scenario, {
    configuration: configuration.id,
    compare: false,
  });
  expect(path?.trace?.events).toContainEqual(
    expect.objectContaining({
      agent: "sams-agent",
      check: "data-terms",
      verdict: "fail",
      reason: "not-authorised",
      caption: expect.stringContaining("registration"),
    }),
  );
}, 180_000);
