// AUTHORED-BY Claude Opus 5.5
// sst-0bcc: zod 4.6 made `unrecognized_keys` continuable, so a union of strict objects now
// narrows to the one option that failed only on unknown keys. These tests pin what that
// means for the reason codes callers derive from `issues[].code`.
import { expect, it } from "vitest";
import { validateMessage } from "../src/core/schema.js";
import { CONFIG_ED25519 } from "../src/profile/configurations.js";
import { PILOT_PROFILE } from "../src/profile/vocabulary.js";

const AT = "2026-11-13T09:00:00Z";
function challenge(needs: unknown) {
  return {
    id: "urn:test:challenge-message",
    kind: "challenge",
    profile: PILOT_PROFILE,
    configuration: CONFIG_ED25519,
    conversation: "urn:test:conversation",
    from: { actor: "urn:test:bank" },
    to: { actor: "urn:test:agent" },
    createdAt: AT,
    expiresAt: "2026-11-13T10:00:00Z",
    body: { ref: "urn:test:invoke", reason: "assurance-insufficient", needs },
  };
}
const approvalNeeds = {
  id: "urn:test:challenge",
  nonce: "urn:test:nonce",
  expiresAt: "2026-11-13T09:05:00Z",
  approval: "urn:test:face-check",
  label: "face check",
};

it("accepts a challenge whose needs match one strict union option", () => {
  expect(validateMessage(challenge(approvalNeeds)).ok).toBe(true);
});

it("reports an unknown key inside a union option as an unsupported term", () => {
  const result = validateMessage(challenge({ ...approvalNeeds, extra: "x" }));
  expect(result).toMatchObject({ ok: false, reason: "unsupported-term" });
  expect(result.ok ? "" : result.detail).toMatch(/needs/);
});

it("still reports needs matching no option as malformed", () => {
  const { label: _label, ...missingLabel } = approvalNeeds;
  expect(validateMessage(challenge(missingLabel))).toMatchObject({
    ok: false,
    reason: "malformed",
  });
  expect(validateMessage(challenge("not an object"))).toMatchObject({
    ok: false,
    reason: "malformed",
  });
});
