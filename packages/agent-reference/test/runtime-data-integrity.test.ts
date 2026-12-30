// AUTHORED-BY Codex GPT-6
import { expect, it } from "vitest";
import { validateMessage } from "../src/core/schema.js";
import { SCHEDULE_OP } from "../src/domains/scheduling.js";
import { loadCase } from "../src/engine/load.js";
import { runScenario } from "../src/engine/run.js";
import { schedulingMandate } from "../src/mandates.js";
import { TrustStore } from "../src/mechanisms/trust.js";
import { MessageNode } from "../src/model/message-nodes.js";
import { CONFIG_AUTHENTICITY_DI, CONFIG_ED25519 } from "../src/profile/configurations.js";
import { PILOT_PROFILE } from "../src/profile/vocabulary.js";
import { Cast, craftSigned } from "../src/scenarios/common.js";
import { writeMessagePacket } from "../src/wire/message-packet.js";
import { encodeMessageProof, verifyRecordedMessage } from "../src/wire/recorded-message.js";

const decisionsOf = (trace: import("../src/trace/types.js").TraceFile) =>
  trace.events.map(({ agent, part, kind, check, verdict, reason, outcome }) => ({
    agent,
    part,
    kind,
    check,
    verdict,
    reason,
    outcome,
  }));
for (const name of ["mortgage-main", "mortgage-core"])
  it(`${name} has identical decisions with JWS and Data Integrity`, async () => {
    const root = new URL("../", import.meta.url).pathname;
    const input = loadCase(root, name);
    const baseline = await runScenario(input.profile, input.scenario);
    const alternative = await runScenario(input.profile, input.scenario, {
      configuration: "authenticity-data-integrity",
    });
    expect(alternative.filter((path) => baseline.some((p) => p.path === path.path))).toHaveLength(
      baseline.length,
    );
    for (const path of alternative.filter((path) => baseline.some((p) => p.path === path.path))) {
      expect(path.blocked).toBeUndefined();
      expect(path.trace).toBeDefined();
      const original = baseline.find((p) => p.path === path.path)!;
      expect(decisionsOf(path.trace!)).toEqual(decisionsOf(original.trace!));
      const packets = path.trace!.events.flatMap((e) => (e.packet ? [e.packet] : []));
      expect(packets.length).toBeGreaterThan(0);
      expect(packets.some((p) => p.jsonld?.includes("eddsa-rdfc-2022"))).toBe(true);
      expect(packets.every((p) => p.jsonld && p.context && p.rdf && p.attachments)).toBe(true);
    }
  }, 180_000);

it.each([
  [CONFIG_AUTHENTICITY_DI, "compact", false],
  [CONFIG_AUTHENTICITY_DI, "document", true],
  [CONFIG_ED25519, "compact", true],
])("under %s a %s message counts live and from the record: %s", async (configuration, form, counts) => {
  const at = "2026-11-13T09:00:00.000Z";
  const cast = new Cast(() => new Date(at));
  const alice = { name: "alice", party: "https://alice.example/#me", actor: "urn:alice:agent" };
  const bob = { name: "bob", party: "https://bob.example/#me", actor: "urn:bob:agent" };
  const sender = await cast.add(alice, schedulingMandate([]), [SCHEDULE_OP.id]);
  await cast.add(bob, schedulingMandate([alice.party]), [SCHEDULE_OP.id]);
  cast.introduce("alice", "bob");
  const parsed = validateMessage({
    profile: PILOT_PROFILE,
    configuration,
    id: "urn:msg:describe",
    conversation: "urn:task:describe",
    kind: "describe",
    from: { actor: alice.actor, onBehalfOf: alice.party },
    to: { actor: bob.actor, party: bob.party },
    createdAt: at,
    expiresAt: "2026-11-13T09:05:00.000Z",
    body: {},
  });
  if (!parsed.ok) throw new Error("not a message");
  const key = sender.actorKey;
  const compact = await craftSigned(sender, parsed.message);
  const packet = await writeMessagePacket(MessageNode.toNode(parsed.message), {
    suite: "data-integrity",
    key,
    created: at,
    verificationMethod: `urn:awp:key:${key.kid}`,
  });
  const wire = form === "compact" ? compact : packet;
  const { runtime: receiver } = await cast.runtime("bob", [], [], [configuration]);
  expect(await receiver.receive(wire)).toMatchObject(
    counts
      ? { disposition: "accepted" }
      : { disposition: "rejected", reason: "configuration-mismatch" },
  );
  const proof = form === "compact" ? compact.jws : encodeMessageProof(packet);
  const read = await verifyRecordedMessage(proof, await TrustStore.load(cast.trust.get("bob")), at);
  expect(read?.message.id).toBe(counts ? parsed.message.id : undefined);
  const { runtime: own } = await cast.runtime("alice", [], [], [configuration]);
  expect((await own.selfCheck(wire)).ok).toBe(counts);
  const verified = await own
    .outboundVerifier()
    .verifyOwnEnvelope(form === "compact" ? compact.jws : packet);
  expect(verified.ok).toBe(counts);
});
