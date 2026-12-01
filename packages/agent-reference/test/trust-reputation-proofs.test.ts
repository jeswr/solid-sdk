// AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278 fix round 1)
// AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278)
// AUTHORED-BY Codex GPT-6
import { expect, it } from "vitest";
import { signStatement } from "../src/mechanisms/statements.js";
import { TrustStore } from "../src/mechanisms/trust.js";
import { testKey } from "../src/reference/keys.js";
import { issueAgentRating } from "../src/standins/reputation.js";
import { ReputationResolver } from "../src/suites/trust-reputation.js";
import type { OwnListEntry } from "../src/trust/resolver.js";
import { decodeCompactPayload } from "../src/wire/inspect.js";

it("requires the accepted service, signed score, exact actor key, lifetime and principal threshold", async () => {
  const key = await testKey("reputation/service"),
    at = "2026-11-13T09:00:00.000Z",
    source = "urn:rating-service",
    party = "urn:lender",
    actor = "urn:lender-agent",
    kid = "independently-held-actor-thumbprint";
  const trust = await TrustStore.load({
    version: 1,
    owner: "urn:sam",
    keys: [
      { kid: key.kid, alg: key.alg, publicJwk: key.publicJwk, role: "issuer", subject: source },
    ],
    sourceAuthority: [
      {
        id: "urn:rating-policy",
        version: "1",
        source,
        claimTypes: ["agent.reputation"],
        subjects: [actor],
      },
    ],
  });
  const make = (
    registered = true,
    service = source,
    ownList: OwnListEntry[] = registered ? [{ party, tasks: ["urn:mortgage"] }] : [],
  ) =>
    new ReputationResolver(
      {
        principal: "Sam",
        trust,
        name: String,
        ownList,
        traceLinked: true,
        root: registered
          ? {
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
                      party,
                      id: "urn:entry",
                      authorizedFor: ["urn:mortgage"],
                      claimTypes: ["mortgage.product"],
                      status: "authorized",
                    },
                  ],
                },
              ],
            }
          : undefined,
      },
      { service, minimum: 0.8, targets: [{ party, actor, kid }] },
      trust,
      "urn:sam-agent",
    );
  const rating = await issueAgentRating(key, {
    service: source,
    party,
    actor,
    kid,
    score: 0.93,
    at,
  });
  const question = { evaluator: "urn:sam-agent", source: party, claimType: "mortgage.product", at };
  const ownList: OwnListEntry[] = [{ party, tasks: ["urn:mortgage"] }];
  const valid = make(true, source, ownList);
  await valid.present([rating], at, () => {});
  expect(valid.resolveSource(question).outcome).toBe("accepted");
  const unregistered = make(false);
  await unregistered.present([rating], at, () => {});
  expect(unregistered.resolveSource(question).outcome).not.toBe("accepted");
  for (const attack of [
    "score",
    "actor",
    "subjectKey",
    "issuer",
    "issuedAt",
    "validUntil",
    "signature",
  ]) {
    const value = decodeCompactPayload(rating.value);
    if (attack === "score") value.score = 0.79;
    if (attack === "actor") value.actor = "urn:another-agent";
    if (attack === "subjectKey") value.subjectKey = "another-key";
    if (attack === "issuer") value.issuer = "urn:another-service";
    if (attack === "issuedAt") value.issuedAt = "2027-01-01T00:00:00Z";
    if (attack === "validUntil") value.validUntil = at;
    const forged = {
      ...rating,
      value:
        attack === "signature"
          ? rating.value.slice(0, -5) + "AAAAA"
          : await signStatement(key, "awp-agent-reputation+jws", value),
    };
    const verifier = make();
    await verifier.present([forged], at, () => {});
    expect(verifier.resolveSource(question).outcome, attack).not.toBe("accepted");
  }
  const none = make();
  expect(none.resolveSource(question).outcome).not.toBe("accepted");
  const unknown = make(true, "urn:unaccepted-service");
  await unknown.present([rating], at, () => {});
  expect(unknown.resolveSource(question).outcome).not.toBe("accepted");
  expect(valid.resolveSource({ ...question, at: "2026-11-15T09:00:00Z" }).outcome).not.toBe(
    "accepted",
  );

  const recipient = { party, task: "urn:mortgage", taskLabel: "a mortgage", at };
  expect(valid.resolveRecipient(recipient).outcome).toBe("accepted");
  const block = { party: source, tasks: [], block: true };
  ownList.push(block);
  for (const resolution of [valid.resolveSource(question), valid.resolveRecipient(recipient)]) {
    expect(resolution).toMatchObject({
      outcome: "blocked",
      path: [{ at: "Sam's own list", kind: "own-list", says: `${source} is blocked.` }],
    });
    expect(valid.traceBasis(resolution)?.entry).toBe(block);
  }
  expect(valid.resolveRecipient({ ...recipient, party: "urn:unlisted" }).outcome).toBe("no-route");

  const initiallyBlocked = make(true, source, ownList);
  const recorded: { type: string }[] = [];
  await initiallyBlocked.present([rating], at, (event) => recorded.push(event));
  expect(recorded).toContainEqual(
    expect.objectContaining({
      type: "reputation-refused",
      service: source,
      reason: "source-not-authoritative",
      ownListEntry: block,
      resolution: expect.objectContaining({
        path: [{ at: "Sam's own list", kind: "own-list", says: `${source} is blocked.` }],
      }),
    }),
  );
  expect(recorded).not.toContainEqual(expect.objectContaining({ type: "reputation-checked" }));
  ownList.pop();
  // A score presented during the block never entered the cache.
  expect(initiallyBlocked.resolveSource(question).outcome).toBe("not-accepted");
  expect(valid.resolveSource(question).outcome).toBe("accepted");
});
