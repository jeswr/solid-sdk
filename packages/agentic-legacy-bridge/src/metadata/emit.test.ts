// AUTHORED-BY Claude Fable 5
// AUTHORED-BY Codex GPT-6.1-Sol
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildActionMetadata } from "./emit.js";
import { SENT_AT_PATTERN_HASH, SENT_AT_PATTERN_IRI } from "./patterns.js";

const SENDER = "https://jeswr.org/agent";

describe("buildActionMetadata (Rule 2 — the outbound sent-at descriptor)", () => {
  it.each([
    ["https://pod.example/日本語.ttl", "https://pod.example/%E6%97%A5%E6%9C%AC%E8%AA%9E.ttl"],
    ["https://bücher.example/é.ttl", "https://xn--bcher-kva.example/%C3%A9.ttl"],
    ["https://POD.example:443/replies/../reply.ttl", "https://pod.example/reply.ttl"],
  ])("emits a usable header for %s while preserving RDF IRIs", async (iri, pointer) => {
    const built = await buildActionMetadata({
      sentAt: "2026-07-05T09:12:00Z",
      podCopyUrl: iri,
      issuer: iri,
      sender: iri,
      derivedFrom: iri,
    });
    expect(new Headers(built.headers).get("X-Agentic-Reply")).toBe(pointer);
    expect(built.credential.issuer).toBe(iri);
    expect(built.credential.credentialSubject).toMatchObject({ sender: iri, wasDerivedFrom: iri });
  });

  it("builds the schema:Message descriptor pinned to the sent-at pattern", async () => {
    const built = await buildActionMetadata({
      sentAt: "2026-07-05T09:12:00Z",
      sender: SENDER,
      issuer: SENDER,
      inReplyTo: "urn:agentic:raw:abc123",
      derivedFrom: "urn:agentic:raw:abc123",
      mandateIri: "https://pod.example/mandates/m1",
      podCopyUrl: "https://pod.example/outbox/r1.ttl",
    });
    expect(built.signed).toBe(false);
    expect(built.credential.type).toEqual(["AgenticReply"]);
    expect(built.credential.issuer).toBe(SENDER);

    const subject = built.credential.credentialSubject as Record<string, unknown>;
    expect(subject.type).toBe("Message");
    expect(subject.dateSent).toBe("2026-07-05T09:12:00.000Z");
    expect(subject.sender).toBe(SENDER);
    expect(subject.wasAttributedTo).toBe(SENDER);
    expect(subject.inReplyTo).toBe("urn:agentic:raw:abc123");
    expect(subject.wasDerivedFrom).toBe("urn:agentic:raw:abc123");
    expect(subject.conformsTo).toEqual([
      { "@id": SENT_AT_PATTERN_IRI, protocolHash: SENT_AT_PATTERN_HASH },
    ]);
    expect(subject.qualifiedAssociation).toEqual({
      type: "Association",
      agent: SENDER,
      hadPlan: "https://pod.example/mandates/m1",
    });

    expect(built.headers["X-Agentic-Reply"]).toBe("https://pod.example/outbox/r1.ttl");
    expect(built.mimePart.contentType).toBe("application/ld+json");
    expect(JSON.parse(built.mimePart.body)).toEqual(built.credential);
  });

  it("throws on a missing / malformed / zone-ambiguous sentAt (our own datum — fail loud)", async () => {
    for (const sentAt of ["", "not a date", "2026-07-05T09:12:00", "2026-07-05"]) {
      await expect(buildActionMetadata({ sentAt })).rejects.toThrow(/sentAt/);
    }
  });

  it("omits unsafe optional fields (fail-closed) instead of emitting them", async () => {
    const built = await buildActionMetadata({
      sentAt: "2026-07-05T09:12:00Z",
      sender: "javascript:alert(1)",
      inReplyTo: "urn:agentic:raw:x> breakout",
      derivedFrom: "ftp://nope",
      mandateIri: "not a url",
      podCopyUrl: "data:text/html,x",
    });
    const subject = built.credential.credentialSubject as Record<string, unknown>;
    expect(subject.sender).toBeUndefined();
    expect(subject.inReplyTo).toBeUndefined();
    expect(subject.wasDerivedFrom).toBeUndefined();
    expect(subject.qualifiedAssociation).toBeUndefined();
    expect(built.headers["X-Agentic-Reply"]).toBeUndefined();
    // The load-bearing datum still lands.
    expect(subject.dateSent).toBe("2026-07-05T09:12:00.000Z");
  });

  it("honours the honest-signing seam (proof attached → signed + VC type)", async () => {
    const signed = await buildActionMetadata({
      sentAt: "2026-07-05T09:12:00Z",
      sign: (credential) => ({ ...credential, proof: { type: "DataIntegrityProof" } }),
    });
    expect(signed.signed).toBe(true);
    expect(signed.credential.type).toEqual(["VerifiableCredential", "AgenticReply"]);

    const dishonest = await buildActionMetadata({
      sentAt: "2026-07-05T09:12:00Z",
      sign: (credential) => credential, // no proof attached
    });
    expect(dishonest.signed).toBe(false);
    expect(dishonest.credential.type).toEqual(["AgenticReply"]);
  });

  it("script-escapes the inline block (no </script> breakout possible)", async () => {
    const built = await buildActionMetadata({ sentAt: "2026-07-05T09:12:00Z" });
    const inner = built.inlineHtml.replace(/^<script type="application\/ld\+json">\n/, "");
    expect(inner.endsWith("\n</script>")).toBe(true);
    expect(inner.slice(0, -"\n</script>".length)).not.toMatch(/[<>]/);
  });
});

describe("buildActionMetadata wire golden (sst-ild.12 phase 1: no byte changes)", () => {
  it("emits byte-identical JSON-LD for a fixed input", async () => {
    const built = await buildActionMetadata({
      sentAt: "2026-07-05T09:12:00Z",
      sender: "https://agent.example/#me",
      inReplyTo: "urn:agentic:raw:abc123",
    });
    const golden = readFileSync(
      new URL("../fixtures/wire/action-metadata.golden.txt", import.meta.url),
      "utf8",
    );
    expect(createHash("sha256").update(golden, "utf8").digest("hex")).toBe(
      "abd27c4923be1fc3d7db9e1c2ef1bbd0dd4469737aa641e7c92cbd4cd8d0f5f1",
    );
    expect(built.mimePart.body).toBe(golden);
    expect(golden).not.toContain("jeswr.org/ns/agentic");
  });
});
