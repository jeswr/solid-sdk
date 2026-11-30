// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-24)
import { expect, it } from "vitest";
import { digestOf } from "../src/core/canonical.js";
import { type OwnerMandate, signMandate } from "../src/mechanisms/mandate.js";
import { signStatement, TYP } from "../src/mechanisms/statements.js";
import { controlsFixture, operation, principal, required } from "./helpers/runtime-controls.js";

it("refuses to grant a newer saved mandate paired with the previous representation at startup", async () => {
  const f = await controlsFixture();
  const { actorKey, mandateJws, ownerKey } = f.receiver;
  const mandate = JSON.parse(
    Buffer.from(required(mandateJws.split(".")[1]), "base64url").toString(),
  ) as OwnerMandate;
  const proof = await signStatement(ownerKey, TYP.representation, {
    type: "RepresentationStatement",
    id: "urn:representation:saved",
    party: principal.party,
    actor: principal.actor,
    actorKid: actorKey.kid,
    mandateId: mandate.id,
    mandateVersion: mandate.version,
    operations: [operation.id],
    validFrom: mandate.validFrom,
    validUntil: mandate.validUntil,
    issuedAt: f.now().toISOString(),
  });
  const grants = () =>
    f.ledger
      .entries()
      .map(({ record }) => record)
      .filter(({ type, kind }) => type === "grant" && kind === "owner-mandate");
  const original = await f.make({ mandateRepresentationJws: proof });
  expect(original.activeMandateDigest()).toBe(digestOf(mandate));
  const savedGrants = grants();
  expect(savedGrants).toMatchObject([{ representationDigest: digestOf(proof) }]);

  const newer = await signMandate(ownerKey, { ...mandate, version: mandate.version + 1 });
  const restored = await f.make({
    mandateJws: newer,
    mandateRepresentationJws: proof,
  });
  expect(restored.activeMandateDigest()).toBeUndefined();
  expect(grants()).toEqual(savedGrants);
});
