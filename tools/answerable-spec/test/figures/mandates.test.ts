// AUTHORED-BY Codex GPT-6
import { describe, expect, it } from "vitest";
import { openContext } from "../../src/context.ts";
import { flowFaults } from "../../src/figures/flow-rules.ts";
import { type Flow, readFlows, readRules } from "../../src/figures/read.ts";
import { NS } from "../../src/names.ts";

const { data } = openContext();
const flows = readFlows(data);
const rules = readRules(data);

function fixture(name: string) {
  const flow = flows.get(`${NS}flow/${name}`);
  if (!flow) throw new Error(`No such flow: ${name}`);
  return flow;
}

function binding(flow: Flow, ...keys: string[]): Flow {
  return {
    ...flow,
    documents: flow.documents.map((doc) =>
      doc.id === `${flow.id}/mandate`
        ? {
            ...doc,
            references: keys.map((key) => ({ property: "namesKey", target: `${flow.id}/${key}` })),
          }
        : doc,
    ),
  };
}

const faults = (flow: Flow) => flowFaults(flow, rules).map(({ what }) => what);

describe("the mandate's binding to its agent", () => {
  const request = fixture("request-with-evidence");
  const claim = `${request.id}/claim`;
  const mandate = `${request.id}/mandate`;
  const keyOnly = binding(request, "claimants-agent-key");
  const reliedOn = {
    ...keyOnly,
    steps: keyOnly.steps.map((step) =>
      step.id === claim ? { ...step, reliesOn: [mandate] } : step,
    ),
  };

  it("resolves a 0.1 mandate by key for a message and a local action", () => {
    expect(faults(reliedOn)).toEqual([]);
    expect(faults(binding(fixture("approval-of-one-action"), "agent-key"))).toEqual([]);
  });

  const second = `${request.id}/second`;
  const twoKeys = {
    ...reliedOn,
    keys: new Map(request.keys).set(second, "Second key"),
    entities: request.entities.map((actor) =>
      actor.id === `${request.id}/claimants-agent`
        ? { ...actor, keys: [...actor.keys, second] }
        : actor,
    ),
  };

  it("requires one binding key even when the agent owns both keys", () => {
    expect(faults(binding(twoKeys, "claimants-agent-key", "second")).join()).toContain(
      "names more than one key",
    );
  });

  it("checks which of the agent's keys signed a message made under the mandate", () => {
    const resigned = {
      ...twoKeys,
      steps: twoKeys.steps.map((step) =>
        step.id === claim ? { ...step, signingKey: second } : step,
      ),
    };
    expect(faults(resigned).join()).toContain("is signed with another key than its mandate names");
  });

  it("resolves a binding key to one agent", () => {
    const shared = {
      ...keyOnly,
      entities: keyOnly.entities.map((actor) =>
        actor.id === `${request.id}/offices-agent`
          ? { ...actor, keys: [...actor.keys, `${request.id}/claimants-agent-key`] }
          : actor,
      ),
    };
    expect(faults(shared).join()).toContain("does not identify one agent by key");
  });

  it("checks the agent of a local action against the holder of the named key", () => {
    const local = binding(fixture("approval-of-one-action"), "agent-key");
    const changed = {
      ...local,
      steps: local.steps.map((step) =>
        step.type === "Action" ? { ...step, from: `${local.id}/team` } : step,
      ),
    };
    expect(faults(changed).join()).toContain("rests on a mandate that names another agent");
  });

  it("checks which principal the holder acts for", () => {
    expect(faults(binding(request, "offices-agent-key")).join()).toContain(
      "for whom The office's agent does not act",
    );
  });

  it("binds to an agent in the flow", () => {
    const local = fixture("approval-of-one-action");
    const changed = {
      ...local,
      entities: local.entities.map((actor) =>
        actor.id === `${local.id}/agent` ? { ...actor, roles: [] } : actor,
      ),
    };
    expect(faults(changed).join()).toContain("who is no agent");
  });

  it("requires a declared identifier for the agent in version 0.2", () => {
    const later = fixture("mortgage");
    expect(faults(later)).toEqual([]);
    const changed = {
      ...later,
      entities: later.entities.map((actor) =>
        actor.id === `${later.id}/sams-agent` ? { ...actor, identifiers: [] } : actor,
      ),
    };
    expect(faults(changed).join()).toContain("has no identifier");
  });
});
