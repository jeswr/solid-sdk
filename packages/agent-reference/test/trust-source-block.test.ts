// AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.275)
import { expect, it, vi } from "vitest";
import { TrustStore } from "../src/mechanisms/trust.js";
import { type RegisterEntry, TrustResolver } from "../src/trust/resolver.js";

const owner = "urn:test:owner";
const source = "urn:test:source";
const claimTypes = ["loan.status", "loan.balance"];
const entry: RegisterEntry = {
  id: "urn:test:registration",
  party: source,
  authorizedFor: [],
  claimTypes,
  status: "authorized",
};
const register = {
  id: "urn:test:register",
  name: "Loan register",
  answersFor: "lenders",
  answerTtlMs: 60_000,
  entries: [entry],
};
const options = {
  principal: "Sam",
  trust: TrustStore.empty(owner),
  root: { id: "urn:test:root", name: "Loan root", delegates: [register] },
  name: String,
  traceLinked: true,
};
const block = { party: source, tasks: ["urn:test:loan"], block: true };
const lookup = {
  evaluator: "urn:test:agent",
  source,
  claimType: "loan.status",
  at: "2026-11-20T12:00:00Z",
};

it.each(claimTypes)("applies a party-wide block despite register authority for %s", (claimType) => {
  const resolver = new TrustResolver({ ...options, ownList: [block] });
  const resolution = resolver.resolveSource({ ...lookup, claimType });

  expect(resolution.outcome).toBe("blocked");
  expect(resolution.path).toEqual([
    { at: "Sam's own list", kind: "own-list", says: "The principal blocked this source." },
  ]);
  expect(resolution.rule).toBeUndefined();
  expect(resolver.traceBasis(resolution)).toEqual({ owner, entry: block });
});

it("does not consult admitted register answers for a blocked source", () => {
  const readAnswers = vi.fn(() => [{ register: register.id, entry, signedAt: lookup.at }]);
  const resolver = new TrustResolver({
    ...options,
    ownList: [block],
    answeredRegisters: [register.id],
  });
  resolver.bindAnswers(readAnswers);

  expect(resolver.resolveSource(lookup).outcome).toBe("blocked");
  expect(readAnswers).not.toHaveBeenCalled();
});

it("accepts the register entry when the principal blocked a different source", () => {
  const resolver = new TrustResolver({
    ...options,
    ownList: [{ ...block, party: "urn:test:other-source" }],
  });
  const resolution = resolver.resolveSource(lookup);

  expect(resolution.outcome).toBe("accepted");
  expect(resolution.path.map(({ kind }) => kind)).toEqual(["own-list", "root", "register"]);
  expect(resolution.rule).toEqual({ id: entry.id });
});

it("blocks a source even when a scoped local authority rule accepts it", async () => {
  const trust = await TrustStore.load({
    version: 1,
    owner,
    keys: [],
    sourceAuthority: [
      { id: "urn:test:local-rule", version: "1", source, claimTypes, subjects: "any" },
    ],
  });
  expect(trust.assessSource(lookup).outcome).toBe("accepted");
  const resolver = new TrustResolver({ ...options, trust, ownList: [block] });

  expect(resolver.resolveSource(lookup).outcome).toBe("blocked");
});

it("keeps own-list-only decisions with a register configured", () => {
  const pinnedOptions = { ...options, ownListOnly: true };
  const blocked = new TrustResolver({ ...pinnedOptions, ownList: [block] }).resolveSource(lookup);
  const unknown = new TrustResolver(pinnedOptions).resolveSource(lookup);

  expect(blocked.outcome).toBe("blocked");
  expect(blocked.path).toEqual([
    { at: "Sam's own list", kind: "own-list", says: "The principal blocked this source." },
  ]);
  expect(unknown.outcome).toBe("no-route");
  expect(unknown.path.map(({ kind }) => kind)).toEqual(["own-list"]);
});
