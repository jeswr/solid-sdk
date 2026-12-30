// AUTHORED-BY Codex GPT-6.2 Sol
import { expect, it } from "vitest";
import { TrustStore } from "../src/mechanisms/trust.js";
import { Cast, mandateOf } from "../src/scenarios/common.js";
import { introduce, pinIssuer } from "../src/setup.js";

it("binds introduced keys to the reviewed actor and party", async () => {
  const cast = new Cast(() => new Date("2026-10-19T08:00:00Z"));
  const local = await cast.add(
    { name: "local", actor: "urn:test:local-actor", party: "urn:test:local-party" },
    mandateOf("deny-all", []),
    [],
  );
  const peer = await cast.add(
    { name: "peer", actor: "urn:test:peer-actor", party: "urn:test:peer-party" },
    mandateOf("deny-all", []),
    [],
  );
  const card = {
    ...peer.card,
    actorKey: { ...peer.card.actorKey, subject: local.identity.actor, party: local.identity.party },
    partyKey: { ...peer.card.partyKey, subject: local.identity.party },
  };
  const now = () => new Date("2026-10-19T08:00:00Z");
  const options = { now, defaultLifetimeDays: 2 };
  expect(() => introduce(local.trust, card)).toThrow(/defaultLifetimeDays/);
  expect(() => pinIssuer(local.trust, "urn:issuer", peer.actorKey)).toThrow(/defaultLifetimeDays/);
  for (const defaultLifetimeDays of [0, -1, 1.5, Infinity, NaN])
    expect(() => introduce(local.trust, card, undefined, { now, defaultLifetimeDays })).toThrow(
      /defaultLifetimeDays/,
    );

  const expiry = "2026-10-21T08:00:00.000Z";
  const earlier = "2026-10-20T09:00:00+01:00";
  const dated = {
    ...card,
    partyKey: { ...card.partyKey, validUntil: earlier },
    actorKey: { ...card.actorKey, validUntil: "2026-11-01T08:00:00Z" },
  };
  const capped = introduce(local.trust, dated, undefined, options);
  expect(capped.keys.map((k) => k.validUntil)).toEqual([undefined, earlier, expiry]);
  expect(introduce(local.trust, dated, undefined, { now }).keys.at(-1)?.validUntil).toBe(
    dated.actorKey.validUntil,
  );
  const issuer = pinIssuer(local.trust, "urn:issuer", dated.partyKey, undefined, options);
  expect(issuer.keys.at(-1)?.validUntil).toBe(earlier);
  expect(
    pinIssuer(local.trust, "urn:issuer", peer.actorKey, undefined, options).keys.at(-1)?.validUntil,
  ).toBe(expiry);
  const trust = await TrustStore.load(
    introduce(local.trust, card, { party: peer.ownerKey.kid, actor: peer.actorKey.kid }, options),
  );
  for (const key of trust.data.keys.slice(1)) {
    expect(key.validUntil).toBe(expiry);
    expect(trust.resolver(key.role, undefined, now().toISOString())(key.kid)).toBeDefined();
    expect(trust.resolver(key.role, undefined, expiry)(key.kid)).toBeUndefined();
  }
  const legacy = await TrustStore.load({
    ...trust.data,
    keys: trust.data.keys.map(({ validUntil: _, ...key }) => key),
  });
  expect(
    legacy.resolver("actor", undefined, now().toISOString())(peer.actorKey.kid),
  ).toBeUndefined();
  expect(legacy.resolver("party")(peer.ownerKey.kid)).toBeUndefined();
  expect(legacy.resolver("party")(local.ownerKey.kid)).toBeDefined();
  expect(trust.data.keys.find(({ kid }) => kid === peer.actorKey.kid)).toMatchObject({
    role: "actor",
    subject: peer.identity.actor,
    party: peer.identity.party,
  });
  expect(trust.data.keys.find(({ kid }) => kid === peer.ownerKey.kid)).toMatchObject({
    role: "party",
    subject: peer.identity.party,
  });
});
