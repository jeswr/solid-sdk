// AUTHORED-BY Claude Opus 5.6
import { expect, it } from "vitest";
import { decisionCovers, shownProposalDigest } from "./shown-proposal.js";
import { exampleRecords } from "./testing.js";

const proposal = exampleRecords["action-proposal"];
const decision = {
  approves: proposal.id,
  termsDigest: proposal.intent.termsDigest,
  shownDigest: shownProposalDigest(proposal),
  decision: "approve" as const,
};

it("covers a proposal only as it was shown, and a denial whatever was shown", () => {
  expect(decisionCovers(decision, proposal)).toBe(true);
  expect(decisionCovers(decision, { ...proposal, state: "approved" })).toBe(true);
  for (const changed of [
    { ...proposal, renderedPreview: "Another text" },
    { ...proposal, validUntil: "2099-01-01T00:00:00.000Z" },
    { ...proposal, intent: { ...proposal.intent, parameters: { summary: "Other" } } },
  ]) {
    expect(decisionCovers(decision, changed)).toBe(false);
    expect(decisionCovers({ ...decision, decision: "deny" }, changed)).toBe(true);
  }
  const { shownDigest: _shown, ...unstated } = decision;
  expect(decisionCovers(unstated, proposal)).toBe(false);
  expect(decisionCovers({ ...unstated, decision: "deny" }, proposal)).toBe(true);
  expect(decisionCovers({ ...decision, approves: "urn:other" }, proposal)).toBe(false);
  expect(decisionCovers({ ...decision, decision: "maybe" as "approve" }, proposal)).toBe(false);
});
