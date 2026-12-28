// AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278)
// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Codex GPT-6
import { expect, it } from "vitest";
import { signCompact } from "../src/mechanisms/jws.js";
import { TrustStore } from "../src/mechanisms/trust.js";
import { testKey } from "../src/reference/keys.js";
import { presentFederation } from "../src/standins/federation.js";
import {
  PresentedFederationResolver,
  verifyFederationChain,
} from "../src/suites/trust-federation.js";
import type { OwnListEntry } from "../src/trust/resolver.js";
import { decodeCompactPayload } from "../src/wire/inspect.js";

it("checks every JWT signature, anchor, hop, expiry, hint, algorithm and effective policy", async () => {
  const [root, superior, lender, actor, attacker] = await Promise.all(
    ["root", "superior", "lender", "actor", "attacker"].map((x) => testKey(`federation/${x}`)),
  );
  const input = {
    anchor: { id: "https://federation.example/authority", key: root! },
    superior: { id: "https://federation.example/superior", key: superior! },
    subject: { id: "https://lender.example/", key: lender!, actorKey: actor! },
    purpose: "urn:purpose:residential",
    claimTypes: ["mortgage.product"],
    at: "2026-11-13T09:00:00.000Z",
  };
  const evidence = await presentFederation(input);
  const policy = {
    anchor: input.anchor.id,
    keys: [root!],
    subject: input.subject.id,
    purpose: input.purpose,
    claimTypes: input.claimTypes,
    expectedSubjectKey: lender!.kid,
  };
  expect((await verifyFederationChain(evidence, policy, input.at)).ok).toBe(true);
  for (let i = 0; i < evidence.length; i++) {
    const bad = evidence.map((e) => ({ ...e }));
    bad[i]!.value = bad[i]!.value.slice(0, -5) + "AAAAA";
    expect((await verifyFederationChain(bad, policy, input.at)).ok, `signature ${i}`).toBe(false);
  }
  expect((await verifyFederationChain(evidence.slice(1), policy, input.at)).ok).toBe(false);
  expect((await verifyFederationChain([...evidence].reverse(), policy, input.at)).ok).toBe(false);
  expect(
    (await verifyFederationChain(evidence, { ...policy, keys: [attacker!] }, input.at)).ok,
  ).toBe(false);
  expect(
    (
      await verifyFederationChain(
        evidence,
        { ...policy, expectedSubjectKey: attacker!.kid },
        input.at,
      )
    ).ok,
  ).toBe(false);
  for (const field of ["iss", "sub", "authority_hints", "jwks"]) {
    const bad = evidence.map((e) => ({ ...e })),
      payload = decodeCompactPayload(bad[3]!.value);
    payload[field] =
      field === "authority_hints"
        ? ["https://unrelated.example/"]
        : field === "jwks"
          ? { keys: [{ ...attacker!.publicJwk, kid: attacker!.kid }] }
          : "https://unrelated.example/";
    bad[3]!.value = await signCompact(lender!, "entity-statement+jwt", payload);
    expect((await verifyFederationChain(bad, policy, input.at)).ok, field).toBe(false);
  }
  expect(
    await verifyFederationChain(
      await presentFederation({ ...input, expired: true }),
      policy,
      input.at,
    ),
  ).toMatchObject({ ok: false, reason: "lookup-failed" });
  expect(
    await verifyFederationChain(
      await presentFederation({ ...input, businessOnly: true }),
      policy,
      input.at,
    ),
  ).toMatchObject({ ok: false, reason: "source-not-authoritative" });
  expect((await verifyFederationChain(evidence, policy, "2026-11-15T09:00:00Z")).ok).toBe(false);
});
it("expires a previously presented chain before another source or recipient decision", async () => {
  const [root, superior, lender, actor] = await Promise.all(
    ["root", "superior", "lender", "actor"].map((x) => testKey(`federation/expiry/${x}`)),
  );
  const at = "2026-11-13T09:00:00.000Z";
  const input = {
    anchor: { id: "https://federation.example/authority", key: root! },
    superior: { id: "https://federation.example/superior", key: superior! },
    subject: { id: "https://lender.example/", key: lender!, actorKey: actor! },
    purpose: "urn:purpose:residential",
    claimTypes: ["mortgage.product"],
    at,
  };
  const policy = {
    anchor: input.anchor.id,
    keys: [root!],
    subject: input.subject.id,
    purpose: input.purpose,
    claimTypes: input.claimTypes,
    expectedSubjectKey: lender!.kid,
  };
  const resolver = new PresentedFederationResolver(
    { principal: "Sam", trust: TrustStore.empty("urn:sam"), name: () => "The fictional lender" },
    policy,
  );
  expect((await resolver.present(await presentFederation(input), at)).ok).toBe(true);
  const mortgage = { party: policy.subject, task: "urn:mortgage", taskLabel: "a mortgage", at };
  expect(resolver.resolveRecipient(mortgage).outcome).toBe("accepted");
  expect(resolver.resolveRecipient({ ...mortgage, registeredRole: true }).outcome).toBe("no-route");
  expect(
    resolver.resolveSource({
      evaluator: "urn:sam-agent",
      source: policy.subject,
      claimType: "mortgage.product",
      at,
    }).outcome,
  ).toBe("accepted");
  expect(
    resolver.resolveSource({
      evaluator: "urn:sam-agent",
      source: policy.subject,
      claimType: "mortgage.product",
      at: "2026-11-15T09:00:00Z",
    }).outcome,
  ).toBe("unresolved");
  expect(
    resolver.resolveRecipient({
      party: policy.subject,
      task: "urn:mortgage",
      taskLabel: "a mortgage",
      at: "2026-11-15T09:00:00Z",
    }).outcome,
  ).toBe("unresolved");
});

it.each([
  "anchor",
  "superior",
] as const)("vetoes a valid federation route through a blocked %s", async (role) => {
  const [root, superior, lender, actor] = await Promise.all(
    ["root", "superior", "lender", "actor"].map((x) => testKey(`federation/block/${x}`)),
  );
  const at = "2026-11-13T09:00:00.000Z";
  const input = {
    anchor: { id: "https://federation.example/authority", key: root! },
    superior: { id: "https://federation.example/superior", key: superior! },
    subject: { id: "https://lender.example/", key: lender!, actorKey: actor! },
    purpose: "urn:purpose:residential",
    claimTypes: ["mortgage.product"],
    at,
  };
  const ownList: OwnListEntry[] = [];
  const resolver = new PresentedFederationResolver(
    {
      principal: "Sam",
      trust: TrustStore.empty("urn:sam"),
      name: String,
      ownList,
      traceLinked: true,
    },
    {
      anchor: input.anchor.id,
      keys: [root!],
      subject: input.subject.id,
      purpose: input.purpose,
      claimTypes: input.claimTypes,
      expectedSubjectKey: lender!.kid,
    },
  );
  const evidence = await presentFederation(input);
  const source = () =>
    resolver.resolveSource({
      evaluator: "urn:sam-agent",
      source: input.subject.id,
      claimType: "mortgage.product",
      at,
    });
  const recipient = (party = input.subject.id) =>
    resolver.resolveRecipient({
      party,
      task: "urn:mortgage",
      taskLabel: "a mortgage",
      at,
    });
  expect(await resolver.present(evidence, at)).toMatchObject({ ok: true });
  expect(source().outcome).toBe("accepted");
  expect(recipient().outcome).toBe("accepted");
  const entry = { party: input[role].id, tasks: [], block: true };
  ownList.push(entry);
  for (const blocked of [source(), recipient()]) {
    expect(blocked).toMatchObject({
      outcome: "blocked",
      path: [{ at: "Sam's own list", kind: "own-list", says: `${entry.party} is blocked.` }],
    });
    expect(resolver.traceBasis(blocked)?.entry).toBe(entry);
  }
  expect(await resolver.present(evidence, at)).toMatchObject({
    ok: false,
    reason: "source-not-authoritative",
  });
  expect(recipient("urn:unlisted").outcome).toBe("no-route");
});

it("counts the delegations between the anchor and the subject against the principal's limit", async () => {
  const [root, superior, lender, actor] = await Promise.all(
    ["root", "superior", "lender", "actor"].map((x) => testKey(`federation/${x}`)),
  );
  const at = "2026-11-13T09:00:00.000Z";
  const evidence = await presentFederation({
    anchor: { id: "https://federation.example/authority", key: root! },
    superior: { id: "https://federation.example/superior", key: superior! },
    subject: { id: "https://lender.example/", key: lender!, actorKey: actor! },
    purpose: "urn:purpose:residential",
    claimTypes: ["mortgage.product"],
    at,
  });
  const verify = (maxHops?: number) =>
    verifyFederationChain(
      evidence,
      {
        anchor: "https://federation.example/authority",
        keys: [root!],
        subject: "https://lender.example/",
        purpose: "urn:purpose:residential",
        claimTypes: ["mortgage.product"],
        expectedSubjectKey: lender!.kid,
        ...(maxHops === undefined ? {} : { maxHops }),
      },
      at,
    );
  const delegations = evidence.length - 2;
  expect((await verify()).ok).toBe(true);
  expect((await verify(delegations)).ok).toBe(true);
  const over = await verify(delegations - 1);
  expect(over).toMatchObject({ ok: false, reason: "lookup-failed", path: [] });
  expect(over.detail).toContain("more delegations than the principal accepts");
});
