// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Claude Opus 5.6 (sst-ans.338)
import { describe, expect, it, vi } from "vitest";
import {
  APPLY,
  acceptedRoot,
  CLAIM,
  later,
  PURPOSE,
  robinRoot,
  START,
  TrustWorld,
  WEB,
} from "../src/standins/trust-roots-world.js";
import { signKeyChange, withVerified } from "../src/trust/roots/continuity.js";
import { loadRoots } from "../src/trust/roots/entry.js";
import type { RootQuestion, RootResolution } from "../src/trust/roots/question.js";
import type { RetainedPath } from "../src/trust/roots/resolver.js";
import { ROOT_PROFILE, tightened } from "../src/trust/roots/settings.js";
import { deferred } from "./helpers/deferred.js";

const brief = ({ verdict, reason }: RootResolution) => (reason ? `${verdict} ${reason}` : verdict);
const says = ({ authority }: RootResolution) => authority.path.map((step) => step.says);
const once = (world: TrustWorld, question: RootQuestion = world.ask("bank")) =>
  world.resolver().resolve(question);

describe("a lookup from an accepted root", () => {
  it.each([
    false,
    true,
  ])("reuses only the acceptance that is down (two acceptances: %s)", async (two) => {
    const world = await TrustWorld.create();
    const selected = acceptedRoot({ root: WEB.register, kind: "register" });
    world.accept(...(two ? [{ ...selected, approval: "urn:approval:first" }] : []), selected);
    world.set({ domain: { reuseInOutage: true } });
    const lookup = world.web.begin(WEB.sam);
    const replies = vi.fn(lookup.replies);
    if (two) replies.mockResolvedValueOnce([]);
    vi.spyOn(world.web, "begin").mockReturnValue({ ...lookup, replies });
    const resolver = world.resolver();
    const question = world.ask("bank");
    expect((await resolver.resolve(question)).verdict).toBe("pass");
    world.web.outage(WEB.register, "down");
    const again = await resolver.resolve({ ...question, askAgain: true });
    if (two) expect(brief(again)).toBe("indeterminate lookup-failed");
    else expect(again).toMatchObject({ verdict: "pass", reused: { lookup: "down" } });
  });

  it("retains the acceptance that supplied the answer after an absent route", async () => {
    const world = await TrustWorld.create();
    const first = acceptedRoot({ approval: "urn:approval:first" });
    const selected = acceptedRoot();
    world.accept(first, selected);
    const lookup = world.web.begin(WEB.sam);
    const replies = vi.fn(lookup.replies).mockResolvedValueOnce([]);
    vi.spyOn(world.web, "begin").mockReturnValue({ ...lookup, replies });
    const resolver = world.resolver();
    const question = world.ask("bank");
    const result = await resolver.resolve(question);
    expect(result.verdict).toBe("pass");
    const retained = resolver.retain(question, result);
    expect(retained?.root).toEqual(selected);
    expect(resolver.current(question, result, retained).verdict).toBe("pass");
    world.accept(selected);
    expect(resolver.current(question, result, retained).ended).toBe("route-changed");
    world.accept(first);
    expect(resolver.current(question, result, retained).ended).toBe("root-removed");
  });

  it("follows the root to the register and takes the party's key from its answer", async () => {
    const world = await TrustWorld.create();
    const answer = await once(world);
    expect(brief(answer)).toBe("pass");
    expect(answer.authority.path.map(({ at, says }) => [at, says])).toEqual([
      [WEB.root, "accepted"],
      [WEB.root, "key"],
      [WEB.root, "delegates"],
      [WEB.register, "authorized"],
    ]);
    expect(answer.authority.root).toEqual({
      id: WEB.root,
      kind: "root-authority",
      key: world.key("root").kid,
    });
    expect(answer.identity?.method).toMatchObject({
      identifier: WEB.bank,
      role: "party",
      kid: world.key("bank").kid,
      publicJwk: world.key("bank").publicJwk,
    });
    // The reply's expiry comes before the root's.
    expect(answer.expires).toBe(later(START, 86_400));
    // The party's own address is not asked when the register already named the key.
    expect(world.web.requests.map(({ at }) => at)).toEqual([
      "https://national-root.example/",
      WEB.root,
      WEB.register,
    ]);
  });

  it("takes an agent's key from the agent's own address and does not say whom it acts for", async () => {
    const world = await TrustWorld.create();
    const answer = await once(world, world.ask("bankAgent"));
    expect(brief(answer)).toBe("pass");
    expect(answer.identity?.method).toMatchObject({ identifier: WEB.bankAgent, role: "actor" });
    expect(answer.identity?.method).not.toHaveProperty("party");
  });

  it("accepts a direct party for what the principal accepted and nothing else", async () => {
    const world = await TrustWorld.create();
    world.accept(robinRoot());
    expect(brief(await once(world, world.ask("robin")))).toBe("pass");
    expect(brief(await once(world, world.ask("robinAgent", { actions: [APPLY] })))).toBe("pass");
    for (const wider of [
      { purpose: "urn:purpose:other" },
      { claimTypes: [CLAIM, "balance"] },
      { actions: ["urn:operation:pay"] },
      { claimTypes: [], actions: [] },
    ])
      expect(brief(await once(world, world.ask("robin", wider)))).toBe("fail source-unknown");
    // A direct party vouches for itself only.
    expect(brief(await once(world))).toBe("fail source-unknown");
  });

  it("asks the principal only where the domain profile lets them decide", async () => {
    const world = await TrustWorld.create();
    world.accept();
    expect(brief(await once(world))).toBe("fail source-unknown");
    world.set({ domain: { principalDecides: true } });
    expect(brief(await once(world))).toBe("ask-principal source-unknown");
    expect(world.web.requests).toEqual([]);
  });

  it("ends with the root's own expiry, at that instant", async () => {
    const world = await TrustWorld.create();
    world.accept(acceptedRoot({ expiresAt: later(START, 60) }));
    const resolver = world.resolver();
    expect((await resolver.resolve(world.ask("bank"))).expires).toBe(later(START, 60));
    world.pass(60);
    expect(brief(await resolver.resolve(world.ask("bank")))).toBe("fail source-unknown");
  });
});

describe("the root and the key", () => {
  it("lets the operator name the root's only key, which narrows and never replaces the address", async () => {
    const world = await TrustWorld.create();
    world.accept(acceptedRoot({ onlyKey: world.key("root").kid }));
    expect(brief(await once(world))).toBe("pass");
    world.accept(acceptedRoot({ onlyKey: world.key("other").kid }));
    expect(brief(await once(world))).toBe("fail evidence-invalid");
    // The named key alone is not enough: the address must show it too.
    await world.web.publish(WEB.root, [{ key: world.key("new"), for: "assertionMethod" }]);
    world.accept(acceptedRoot({ onlyKey: world.key("root").kid }));
    expect(brief(await once(world))).toBe("fail evidence-invalid");
  });

  it("does not take a key in another role, of another controller or with another algorithm", async () => {
    const world = await TrustWorld.create();
    world.accept(robinRoot());
    const agent = (kid: string) => once(world, world.ask("robinAgent", { kid }));
    // The party's key, used by its agent.
    expect(brief(await agent(world.key("robin").kid))).toBe("fail unknown-key");
    await world.web.publish(WEB.robinAgent, [
      { key: world.key("robinAgent"), for: "authentication" },
      { key: world.key("other"), for: "assertionMethod" },
    ]);
    expect(brief(await agent(world.key("other").kid))).toBe("fail sender-key-mismatch");
    // A party's key cannot be asked for under another identifier.
    expect(brief(await once(world, world.ask("robin", { identifier: WEB.robinAgent })))).toBe(
      "fail sender-key-mismatch",
    );
    // A document that lists a key whose controller is someone else.
    const theirs = await TrustWorld.create();
    await theirs.web.publish(WEB.robinAgent, [{ key: theirs.key("new"), for: "authentication" }]);
    const document = await theirs.web.begin(WEB.robin).document("https://robin.example/agent");
    world.web.serve(
      "https://robin.example/agent",
      (document?.body ?? "").replace(/controller> <[^>]*>/, `controller> <${WEB.bankAgent}>`),
    );
    expect(brief(await agent(world.key("new").kid))).toBe("fail unknown-key");
  });

  it("refuses P-256 and other algorithms that the profile does not allow", async () => {
    const world = await TrustWorld.create();
    world.accept(robinRoot());
    const { publicKey } = await crypto.subtle.generateKey(
      { name: "ECDSA", namedCurve: "P-256" },
      true,
      ["sign", "verify"],
    );
    const { exportJWK, calculateJwkThumbprint } = await import("jose");
    const publicJwk = await exportJWK(publicKey);
    const kid = await calculateJwkThumbprint(publicJwk);
    await world.web.publish(WEB.robin, [
      { key: world.key("robin"), for: "assertionMethod" },
      { key: { kid, alg: "ES256", publicJwk } as never, for: "assertionMethod" },
    ]);
    expect(brief(await once(world, world.ask("robin")))).toBe("pass");
    expect(brief(await once(world, world.ask("robin", { kid })))).toBe("fail unknown-key");
  });

  it("does not read a key that a document places at another address", async () => {
    const world = await TrustWorld.create();
    world.accept(robinRoot());
    const document = await world.web.begin(WEB.robin).document("https://robin.example/");
    world.web.serve(
      "https://robin.example/",
      (document?.body ?? "").replaceAll("https://robin.example/#key-1", "https://10.0.0.1/#key-1"),
    );
    world.web.requests.length = 0;
    expect(brief(await once(world, world.ask("robin")))).toBe("fail evidence-invalid");
    expect(world.web.requests.map(({ at }) => at)).toEqual(["https://robin.example/"]);
  });

  it("honours the window that the register states for the key", async () => {
    const world = await TrustWorld.create();
    await world.says("register", "bank", { keysUntil: later(START, 120) });
    const resolver = world.resolver();
    expect((await resolver.resolve(world.ask("bank"))).expires).toBe(later(START, 120));
    world.pass(120);
    expect(brief(await resolver.resolve(world.ask("bank")))).toBe("fail unknown-key");
  });
});

describe("what a register can say", () => {
  it.each([
    ["no status", "register", "bank", { status: null }, "fail source-not-authoritative"],
    [
      "a suspended party",
      "register",
      "bank",
      { status: "suspended" },
      "fail source-not-authoritative",
    ],
    [
      "a withdrawn party",
      "register",
      "bank",
      { status: "withdrawn" },
      "fail source-not-authoritative",
    ],
    [
      "a withdrawn delegation",
      "root",
      "register",
      { status: "withdrawn" },
      "fail status-withdrawn",
    ],
    [
      "a delegation without a status",
      "root",
      "register",
      { status: null },
      "fail source-not-authoritative",
    ],
    [
      "another kind of claim",
      "register",
      "bank",
      { claimTypes: ["balance"] },
      "fail source-not-authoritative",
    ],
    [
      "another purpose",
      "register",
      "bank",
      { purposes: ["urn:purpose:other"] },
      "fail source-not-authoritative",
    ],
    [
      "a policy that leaves the claim out",
      "root",
      "register",
      { restrict: { purposes: [PURPOSE], claimTypes: [] } },
      "fail source-unknown",
    ],
  ] as const)("%s", async (_name, issuer, about, more, expected) => {
    const world = await TrustWorld.create();
    await world.says(issuer, about, more);
    expect(brief(await once(world))).toBe(expected);
  });

  it("calls an expired answer a failed lookup and a badly signed one invalid evidence", async () => {
    const world = await TrustWorld.create();
    await world.says("register", "bank", { signedAt: later(START, -100), expiresAt: START });
    expect(brief(await once(world))).toBe("indeterminate lookup-failed");
    await world.says("register", "bank", { by: world.key("other") });
    expect(brief(await once(world))).toBe("fail evidence-invalid");
    // Signed by the right key, in someone else's name.
    await world.says("register", "bank", { issuer: WEB.register });
    world.web.present(WEB.register, WEB.bank, [
      ...(await world.web.begin(WEB.sam).replies(WEB.root, WEB.bank)),
    ]);
    expect(brief(await once(world))).toBe("fail evidence-invalid");
  });

  it("lets the last word count, and a withdrawal win between two of one instant", async () => {
    const world = await TrustWorld.create();
    const old = world.reply("register", "bank", {
      status: "withdrawn",
      signedAt: later(START, -60),
    });
    await world.web.reply(WEB.bank, world.reply("register", "bank"), old);
    expect(brief(await once(world))).toBe("pass");
    await world.web.reply(
      WEB.bank,
      world.reply("register", "bank"),
      world.reply("register", "bank", { status: "withdrawn" }),
    );
    expect(brief(await once(world))).toBe("fail source-not-authoritative");
  });

  it("does not choose between two answers that contradict each other", async () => {
    const world = await TrustWorld.create();
    await world.web.reply(WEB.bank, world.reply("root", "register"), world.reply("root", "body"));
    expect(brief(await once(world))).toBe("indeterminate indeterminate-policy");
    // The later of two delegations is the root's present word.
    await world.says("body", "bank");
    await world.web.reply(
      WEB.bank,
      world.reply("root", "register", { signedAt: later(START, -60) }),
      world.reply("root", "body"),
    );
    expect((await once(world)).authority.path.at(-1)?.at).toBe(WEB.body);
  });
});

describe("attacks on the path", () => {
  it("stops before a fourth reply, and never asks for it", async () => {
    const world = await TrustWorld.create();
    await world.says("register", "body");
    await world.says("body", "bank");
    expect(brief(await once(world))).toBe("pass");
    await world.says("body", "fourth");
    await world.says("fourth", "bank");
    world.web.requests.length = 0;
    const answer = await once(world);
    expect(brief(answer)).toBe("indeterminate lookup-failed");
    expect(says(answer).at(-1)).toBe("too-many-replies");
    expect(world.web.requests.map(({ at }) => at)).not.toContain(WEB.fourth);
  });

  it("refuses a delegation wider than the one above it, even where it covers the question", async () => {
    const world = await TrustWorld.create();
    await world.says("body", "bank");
    await world.says("register", "body", { claimTypes: [CLAIM, "balance"] });
    const answer = await once(world);
    expect(brief(answer)).toBe("fail evidence-invalid");
    expect(says(answer).at(-1)).toBe("wider-than-received");
    // The root may be accepted for less than it delegates. The principal's scope still holds.
    await world.says("root", "register", { claimTypes: [CLAIM, "balance"] });
    expect(brief(await once(world))).toBe("pass");
    expect(brief(await once(world, world.ask("bank", { claimTypes: ["balance"] })))).toBe(
      "fail source-unknown",
    );
  });

  it("does not go round in a circle or let an issuer answer for itself", async () => {
    const world = await TrustWorld.create();
    await world.says("register", "root");
    expect(brief(await once(world))).toBe("fail evidence-invalid");
    await world.says("register", "register");
    expect(brief(await once(world))).toBe("fail evidence-invalid");
  });

  it("uses no key that came with the question", async () => {
    const world = await TrustWorld.create();
    const { kid, publicJwk } = world.key("other");
    const question = {
      ...world.ask("bank", { kid }),
      jwk: publicJwk,
      jku: "https://attacker.example/keys",
    };
    expect(brief(await once(world, question))).toBe("fail unknown-key");
    expect(world.web.requests.every(({ at }) => !at.includes("attacker"))).toBe(true);
  });

  it("applies the principal's blocks to the party, the key and every step", async () => {
    const world = await TrustWorld.create();
    const { policy } = world.settings;
    const blockedKey = (name: "root" | "register" | "bank") => ({
      ...policy,
      blockedKeys: [{ kid: world.key(name).kid, from: START }],
    });
    for (const party of [WEB.bank, WEB.register, WEB.root]) {
      world.set({ policy: { ...policy, ownList: [{ party, tasks: [], block: true }] } });
      expect(brief(await once(world))).toBe("fail prohibited");
    }
    world.set({ policy: blockedKey("bank") });
    expect(brief(await once(world))).toBe("fail prohibited");
    world.set({ policy: blockedKey("root") });
    expect(brief(await once(world))).toBe("fail prohibited");
    // Nothing that a blocked key signed is believed.
    world.set({ policy: blockedKey("register") });
    expect((await once(world)).verdict).toBe("fail");
  });
});

describe("the order of routes (TA-10)", () => {
  const second = acceptedRoot({
    root: WEB.body,
    kind: "register",
    approval: "urn:approval:sector-body",
  });
  it("goes on when the first has no entry, and not when it is down", async () => {
    const world = await TrustWorld.create();
    world.accept(acceptedRoot(), second);
    await world.says("body", "bank");
    world.web.present(WEB.root, WEB.bank, []);
    expect((await once(world)).authority.root?.id).toBe(WEB.body);
    world.web.outage(WEB.root, "down");
    expect(brief(await once(world))).toBe("indeterminate lookup-failed");
  });
  it("lets the weaker route refuse while the stronger one is down", async () => {
    const world = await TrustWorld.create();
    world.accept(acceptedRoot(), second);
    await world.says("body", "bank", { status: "withdrawn" });
    world.web.outage(WEB.register, "down");
    expect(brief(await once(world))).toBe("fail source-not-authoritative");
  });
  it("withholds a cached pass when a later register conflicts during an outage", async () => {
    const world = await TrustWorld.create();
    world.accept(acceptedRoot(), second);
    world.set({ domain: { reuseInOutage: true } });
    const resolver = world.resolver();
    const question = world.ask("bank");
    expect(brief(await resolver.resolve(question))).toBe("pass");
    world.web.outage(WEB.root, "down");
    await world.web.reply(
      WEB.bank,
      world.reply("body", "bank"),
      world.reply("body", "bank", { keys: [world.key("new")] }),
    );
    const conflict = "indeterminate indeterminate-policy";
    expect.soft(brief(await resolver.resolve({ ...question, askAgain: true }))).toBe(conflict);
    expect(brief(await resolver.resolve(question))).toBe(conflict);
  });

  it("does not go past a first route that shows bad evidence", async () => {
    const world = await TrustWorld.create();
    world.accept(acceptedRoot(), second);
    await world.says("body", "bank");
    await world.says("root", "register", { by: world.key("other") });
    expect(brief(await once(world))).toBe("fail evidence-invalid");
  });
});

describe("using an answer again (TA-6 to TA-8)", () => {
  const { askAgainSeconds, reuseSeconds } = ROOT_PROFILE;
  const warm = async () => {
    const world = await TrustWorld.create();
    const resolver = world.resolver();
    const ask = (more?: Partial<RootQuestion>) => resolver.resolve(world.ask("bank", more));
    expect(brief(await ask())).toBe("pass");
    world.web.requests.length = 0;
    return { world, ask, resolver };
  };
  const offline = (world: TrustWorld, why: "down" | "limited" = "down") => {
    for (const host of [WEB.root, WEB.register]) world.web.outage(host, why);
  };

  it("asks nobody while an entry is fresh, and says so", async () => {
    const { world, ask } = await warm();
    world.pass(askAgainSeconds - 1);
    const again = await ask();
    expect(brief(again)).toBe("pass");
    expect(again.reused).toEqual({ verifiedAt: START });
    expect(again.expires).toBe(later(START, reuseSeconds));
    expect(world.web.requests).toEqual([]);
    world.pass(1);
    expect((await ask()).reused).toBeUndefined();
    expect(world.web.requests).toHaveLength(3);
  });

  it.each([
    { purpose: "urn:purpose:other" },
    { claimTypes: [CLAIM, "balance"] },
    { actions: [APPLY] },
    { role: "issuer" },
    { askAgain: true },
  ] as const)("asks again for %j", async (more) => {
    const { world, ask } = await warm();
    expect((await ask(more)).reused).toBeUndefined();
    if (!("purpose" in more || "claimTypes" in more)) expect(world.web.requests).not.toEqual([]);
  });

  it("asks again when the principal changed a root or a block", async () => {
    const { world, ask } = await warm();
    world.accept(acceptedRoot({ approval: "urn:approval:renewed" }));
    expect((await ask()).reused).toBeUndefined();
    world.accept();
    expect(brief(await ask())).toBe("fail source-unknown");
    world.accept(acceptedRoot());
    world.set({
      policy: {
        ...world.settings.policy,
        blockedKeys: [{ kid: world.key("bank").kid, from: START }],
      },
    });
    expect(brief(await ask())).toBe("fail prohibited");
  });

  it("stops in an outage once the entry must be asked about, unless the domain profile allows it", async () => {
    const { world, ask } = await warm();
    offline(world);
    expect(brief(await ask())).toBe("pass");
    world.pass(askAgainSeconds);
    expect(brief(await ask())).toBe("indeterminate lookup-failed");
    world.set({ domain: { reuseInOutage: true } });
    expect((await ask()).reused).toEqual({ verifiedAt: START, lookup: "down" });
    // One hour is the end, whatever the profile allows.
    world.pass(reuseSeconds - askAgainSeconds - 1);
    expect(brief(await ask())).toBe("pass");
    world.pass(1);
    expect(brief(await ask())).toBe("indeterminate lookup-failed");
  });

  it("has nothing to use when it is cold", async () => {
    const world = await TrustWorld.create();
    world.set({ domain: { reuseInOutage: true } });
    offline(world);
    const answer = await once(world);
    expect(brief(answer)).toBe("indeterminate lookup-failed");
    expect(says(answer)).toEqual(["accepted", "unreachable"]);
    expect(answer.identity).toBeUndefined();
  });

  it("keeps using a held key when a limit is reached, so a flood in its name changes nothing", async () => {
    const { world, ask } = await warm();
    world.pass(askAgainSeconds);
    offline(world, "limited");
    expect((await ask()).reused).toEqual({ verifiedAt: START, lookup: "limited" });
    // Questions with the party's name and another key do not push the held entry out.
    for (const name of ["new", "other"] as const) await ask({ kid: world.key(name).kid });
    await ask({ purpose: "urn:purpose:other" });
    expect(brief(await ask())).toBe("pass");
  });

  it("does not use an entry of one route while another route is down", async () => {
    const { world, ask } = await warm();
    world.set({ domain: { reuseInOutage: true } });
    world.pass(askAgainSeconds);
    world.web.outage(WEB.register, "down");
    expect(brief(await ask())).toBe("pass");
  });

  it("remembers a withdrawal in an outage, and after an older answer is shown again", async () => {
    const { world, ask } = await warm();
    world.set({ domain: { reuseInOutage: true } });
    const before = await world.web.begin(WEB.sam).replies(WEB.register, WEB.bank);
    world.pass(askAgainSeconds);
    await world.says("register", "bank", { status: "withdrawn" });
    expect(brief(await ask())).toBe("fail source-not-authoritative");
    offline(world);
    expect(brief(await ask())).toBe("indeterminate lookup-failed");
    for (const host of [WEB.root, WEB.register]) world.web.outage(host, undefined);
    world.web.present(WEB.register, WEB.bank, before);
    const replayed = await ask();
    expect(brief(replayed)).toBe("indeterminate lookup-failed");
    expect(says(replayed).at(-1)).toBe("superseded");
  });

  it("ends entries for every purpose when the register drops the key", async () => {
    const world = await TrustWorld.create();
    const other = "urn:purpose:other";
    world.accept(acceptedRoot({ purposes: [PURPOSE, other] }));
    const purposes = [PURPOSE, other];
    await world.says("root", "register", { purposes });
    await world.says("register", "bank", { purposes });
    const resolver = world.resolver();
    for (const purpose of purposes)
      expect(brief(await resolver.resolve(world.ask("bank", { purpose })))).toBe("pass");
    world.pass(1);
    await world.says("register", "bank", { purposes, keys: [world.key("new")] });
    const ask = (purpose: string, askAgain = false) =>
      resolver.resolve(world.ask("bank", { purpose, askAgain }));
    expect(brief(await ask(PURPOSE, true))).toBe("fail unknown-key");
    offline(world);
    expect(brief(await ask(other))).toBe("indeterminate lookup-failed");
  });

  it("ends a route when the root names another register", async () => {
    const { world, ask } = await warm();
    world.pass(1);
    await world.says("root", "body");
    await world.says("body", "bank");
    // Another question brings the news. The first entry rests on the old delegation.
    expect(brief(await ask({ actions: [APPLY] }))).toBe("pass");
    offline(world);
    expect(brief(await ask())).toBe("indeterminate lookup-failed");
  });

  it("keeps two principals in one process apart", async () => {
    const world = await TrustWorld.create();
    const robins = loadRoots(
      { version: 1, principal: WEB.robin, roots: [acceptedRoot({ addedBy: WEB.robin })] },
      WEB.robin,
    );
    const [sam, robin] = [world.resolver(), world.resolver(undefined, WEB.robin, robins)];
    expect(brief(await sam.resolve(world.ask("bank")))).toBe("pass");
    world.web.requests.length = 0;
    expect((await robin.resolve(world.ask("bank"))).reused).toBeUndefined();
    expect(world.web.requests).toHaveLength(3);
    await expect(world.resolver(undefined, WEB.robin).resolve(world.ask("bank"))).rejects.toThrow(
      /another principal/,
    );
  });

  it("starts a queued lookup with current policy even after a rejection", async () => {
    const world = await TrustWorld.create();
    const resolver = world.resolver();
    const question = world.ask("bank");
    vi.spyOn(world.web, "begin").mockImplementationOnce(() => {
      world.set({
        policy: {
          ...world.settings.policy,
          ownList: [{ party: WEB.bank, tasks: [], block: true }],
        },
      });
      throw new Error("failed to start");
    });
    const first = resolver.resolveForIntegrity(question);
    const second = resolver.resolve(question);
    await expect(first).rejects.toThrow("failed to start");
    expect(brief(await second)).toBe("fail prohibited");
  });

  it("does not keep an answer that was overtaken while its lookup ran", async () => {
    const world = await TrustWorld.create();
    const resolver = world.resolver();
    const first = resolver.resolve(world.ask("bank"));
    await Promise.resolve();
    world.accept(acceptedRoot({ approval: "urn:approval:renewed" }));
    expect(brief(await first)).toBe("indeterminate lookup-failed");
  });

  it("never lengthens a limit", () => {
    expect(tightened({ reuseSeconds: 7200, fetches: 3 })).toMatchObject({
      reuseSeconds: 3600,
      fetches: 3,
      replies: 3,
    });
    expect(() => tightened({ reuseSeconds: 0 })).toThrow(RangeError);
  });
});

describe("a key that changes (TA-18)", () => {
  const known = async () => {
    const world = await TrustWorld.create();
    world.accept(robinRoot());
    const { verdict, identity } = await once(world, world.ask("robin"));
    expect(verdict).toBe("pass");
    if (!identity?.method) throw new Error("expected a key");
    world.set({ continuity: withVerified([], [identity.method], ROOT_PROFILE, world.at) });
    world.pass(3600);
    await world.web.publish(WEB.robin, [{ key: world.key("new"), for: "assertionMethod" }]);
    const change = {
      identifier: WEB.robin,
      role: "party",
      to: world.key("new").kid,
      signedAt: world.at,
    } as const;
    const ask = (changes: readonly string[] = []) =>
      once(world, world.ask("robin", { kid: world.key("new").kid, changes }));
    return { world, ask, change };
  };

  it("holds a taken-over address for the principal, with both fingerprints and no key", async () => {
    const { world, ask } = await known();
    expect(brief(await ask())).toBe("fail source-unknown");
    world.set({ domain: { principalDecides: true } });
    const answer = await ask();
    expect(brief(answer)).toBe("ask-principal source-unknown");
    expect(answer.change).toEqual({
      identifier: WEB.robin,
      role: "party",
      found: world.key("new").kid,
      known: [{ kid: world.key("robin").kid, lastVerified: START }],
    });
    expect(answer.identity).not.toHaveProperty("method");
  });

  it("lets the principal's answer explain that one change, for one evaluation", async () => {
    const world = await TrustWorld.create();
    const [root, old] = [world.key("root"), world.key("other")];
    const known = (identifier: string, role: "root" | "actor", key: typeof root) => ({
      identifier,
      role,
      kid: key.kid,
      alg: key.alg,
      publicJwk: key.publicJwk,
      lastVerified: START,
    });
    const agent = known(WEB.bankAgent, "actor", old);
    const earlier = [known(WEB.root, "root", root), agent];
    world.set({ domain: { principalDecides: true }, continuity: earlier });
    const resolver = world.resolver();
    const question = world.ask("bankAgent");
    const asked = await resolver.resolveForIntegrity(question);
    expect(asked).toMatchObject({ verdict: "ask-principal", change: { role: "actor" } });
    const approved = resolver.approveChange(question, asked);
    expect(approved).toMatchObject({ verdict: "pass", change: asked.change });
    const now = () => brief(resolver.current(question, approved));
    expect(now()).toBe("pass");

    // The key becomes known only with an admission.
    const actors = (admitted: boolean) => {
      const { continuity } = resolver.admission([{ question, result: approved }], admitted);
      return continuity?.filter(({ role }) => role === "actor").map(({ kid }) => kid);
    };
    expect(actors(false)).toEqual([old.kid]);
    expect(actors(true)).toEqual([old.kid, question.kid]);

    // Another key on the path changed, or the principal answered about other earlier keys.
    world.set({ continuity: [known(WEB.root, "root", old), agent] });
    expect(now()).toBe("indeterminate lookup-failed");
    world.set({ continuity: [earlier[0]!, { ...agent, lastVerified: later(START, -60) }] });
    expect(now()).toBe("indeterminate lookup-failed");
    world.set({ continuity: earlier, domain: {} });
    expect(now()).toBe("fail source-unknown");
    world.set({ domain: { principalDecides: true } });
    expect(now()).toBe("pass");
    // The answer is worth nothing to the next lookup.
    expect(brief(await resolver.resolveForIntegrity(question))).toBe(
      "ask-principal source-unknown",
    );
  });

  it("takes a change that the earlier key signed", async () => {
    const { world, ask, change } = await known();
    expect(brief(await ask([await signKeyChange(world.key("robin"), change)]))).toBe("pass");
  });

  it("does not take one that is signed by, about or for anything else", async () => {
    const { world, ask, change } = await known();
    const robin = world.key("robin");
    const bad = [
      await signKeyChange(world.key("new"), change),
      await signKeyChange(robin, { ...change, to: world.key("other").kid }),
      await signKeyChange(robin, { ...change, role: "actor" }),
      await signKeyChange(robin, { ...change, signedAt: later(world.at, 60) }),
    ];
    expect(brief(await ask(bad))).toBe("fail source-unknown");
    const good = await signKeyChange(robin, change);
    const { policy } = world.settings;
    world.set({ policy: { ...policy, blockedKeys: [{ kid: robin.kid, from: START }] } });
    expect(brief(await ask([good]))).toBe("fail source-unknown");
  });

  it("takes a register's signed answer as the explanation, and asks about a changed root", async () => {
    const world = await TrustWorld.create();
    const { identity, authority } = await once(world);
    if (!identity?.method || !authority.root?.key) throw new Error("expected keys");
    const root = { ...world.key("root"), identifier: WEB.root, role: "root" as const };
    world.set({ continuity: withVerified([], [identity.method, root], ROOT_PROFILE, world.at) });
    world.pass(1);
    await world.says("register", "bank", { keys: [world.key("new")] });
    const question = world.ask("bank", { kid: world.key("new").kid });
    expect(brief(await once(world, question))).toBe("pass");
    await world.web.publish(WEB.root, [{ key: world.key("other"), for: "assertionMethod" }]);
    await world.says("root", "register", { by: world.key("other") });
    const answer = await once(world, question);
    expect(brief(answer)).toBe("fail source-unknown");
    expect(answer.change?.role).toBe("root");
    // The operator who names the new key has explained it.
    world.accept(acceptedRoot({ onlyKey: world.key("other").kid }));
    expect(brief(await once(world, question))).toBe("pass");
  });

  it("never supplies a key from the record", async () => {
    const { world } = await known();
    expect(brief(await once(world, world.ask("robin")))).toBe("fail unknown-key");
  });

  it("treats a party as new once the record is over", async () => {
    const { world, ask } = await known();
    world.pass(ROOT_PROFILE.continuityDays * 86_400);
    world.accept(robinRoot({ expiresAt: "2030-01-01T00:00:00.000Z" }));
    expect(brief(await ask())).toBe("pass");
  });
});

describe("register-chain 0.2", () => {
  it("counts signed replies even when the issuer sends several in one response", async () => {
    const world = await TrustWorld.create();
    await world.web.reply(
      WEB.bank,
      world.reply("root", "register", { signedAt: later(START, -2) }),
      world.reply("root", "register", { signedAt: later(START, -1) }),
      world.reply("root", "register"),
    );
    const result = await world.resolver({ ...ROOT_PROFILE, replies: 6 }).resolve(world.ask("bank"));
    expect(brief(result)).toBe("indeterminate lookup-failed");
    expect(says(result).at(-1)).toBe("too-many-replies");
    expect(world.web.requests.map(({ at }) => at)).not.toContain(WEB.register);
  });

  it("enforces the fixed limit even if a caller tries to raise it", async () => {
    const world = await TrustWorld.create();
    await world.says("register", "body");
    await world.says("body", "fourth");
    await world.says("fourth", "bank");
    const result = await world.resolver({ ...ROOT_PROFILE, replies: 6 }).resolve(world.ask("bank"));
    expect(brief(result)).toBe("indeterminate lookup-failed");
    expect(world.web.requests.map(({ at }) => at)).not.toContain(WEB.fourth);
  });

  it("refuses an undefined status on a signed answer, even if it lists the expected key", async () => {
    const world = await TrustWorld.create();
    await world.says("register", "bank", { status: "pending" as never });
    const result = await once(world);
    expect(brief(result)).toBe("fail source-not-authoritative");
    expect(result.authority.path.at(-1)).toMatchObject({
      at: WEB.register,
      signedBy: world.key("register").kid,
      evidence: expect.any(String),
    });
  });

  it("checks the stated scope before applying a restriction that could hide a wider delegation", async () => {
    const world = await TrustWorld.create();
    await world.says("register", "body", {
      purposes: [PURPOSE, "urn:purpose:other"],
      restrict: { purposes: [PURPOSE], claimTypes: [CLAIM] },
    });
    await world.says("body", "bank");
    expect(brief(await once(world))).toBe("fail evidence-invalid");
    expect(world.web.requests.map(({ at }) => at)).not.toContain(WEB.body);
  });

  it("never follows a delegation beyond the policy that narrowed the one above it", async () => {
    const world = await TrustWorld.create();
    await world.says("root", "register", {
      claimTypes: [CLAIM, "balance"],
      restrict: { purposes: [PURPOSE], claimTypes: [CLAIM] },
    });
    await world.says("register", "body", { claimTypes: [CLAIM, "balance"] });
    expect(brief(await once(world))).toBe("fail evidence-invalid");
  });

  it("keeps both signed answers in the path when they conflict", async () => {
    const world = await TrustWorld.create();
    await world.web.reply(
      WEB.bank,
      world.reply("register", "bank"),
      world.reply("register", "bank", { keys: [world.key("other")] }),
    );
    const result = await once(world);
    expect(brief(result)).toBe("indeterminate indeterminate-policy");
    const conflicts = result.authority.path.filter(({ says }) => says === "contradictory");
    expect(new Set(conflicts.map(({ evidence }) => evidence)).size).toBe(2);
    expect(conflicts.every(({ signedBy }) => signedBy === world.key("register").kid)).toBe(true);
  });

  it("does not count a withdrawal outside the received scope against the requested claim", async () => {
    const world = await TrustWorld.create();
    await world.says("register", "bank", { status: "withdrawn", claimTypes: ["balance"] });
    expect(brief(await once(world))).toBe("fail source-not-authoritative");
    expect(says(await once(world)).at(-1)).toBe("outside-scope");
  });
});

describe("what a lookup remembers", () => {
  it("shows the questions, the signed path and the end of reuse on the first check", async () => {
    const world = await TrustWorld.create();
    const question = world.ask("bank");
    const result = await world.resolver().resolve(question);
    expect(result.authority).toMatchObject({
      question: {
        party: WEB.bank,
        purpose: PURPOSE,
        claimTypes: [CLAIM],
        actions: [],
      },
    });
    expect(result.identity).toMatchObject({
      question: {
        identifier: WEB.bank,
        role: "party",
        kid: question.kid,
      },
    });
    expect(result.identity?.path).toEqual(result.authority.path);
    expect(result.reuseUntil).toBe(later(START, ROOT_PROFILE.reuseSeconds));
  });

  it("does not let a caller alter the evidence returned to the next check", async () => {
    const world = await TrustWorld.create();
    const resolver = world.resolver();
    const answer = await resolver.resolve(world.ask("bank"));
    const method = answer.identity?.method;
    if (!method) throw new Error("expected a key");
    Reflect.set(method.publicJwk, "x", world.key("other").publicJwk.x);
    expect((await resolver.resolve(world.ask("bank"))).identity?.method?.publicJwk).toEqual(
      world.key("bank").publicJwk,
    );
  });

  const savings = "urn:purpose:savings";
  const scopes = [
    {
      kind: "purpose",
      wide: { purposes: [PURPOSE, savings] },
      other: { purposes: [savings] },
      question: { purpose: savings },
    },
    {
      kind: "claim type",
      wide: { claimTypes: [CLAIM, "balance"] },
      other: { claimTypes: ["balance"] },
      question: { claimTypes: ["balance"] },
    },
  ];

  it("keeps a same-time conflict on refresh during an outage", async () => {
    const world = await TrustWorld.create();
    const purposes = [PURPOSE, savings];
    world.accept(acceptedRoot({ purposes }));
    await world.says("root", "register", { purposes });
    const wide = world.reply("register", "bank", { purposes });
    await world.web.reply(WEB.bank, wide);
    const resolver = world.resolver();
    const mortgage = world.ask("bank");
    expect(brief(await resolver.resolve(mortgage))).toBe("pass");
    await world.web.reply(WEB.bank, wide, world.reply("register", "bank"));
    const conflict = "indeterminate indeterminate-policy";
    expect(brief(await resolver.resolve({ ...mortgage, askAgain: true }))).toBe(conflict);
    world.web.outage(WEB.root, "down");
    const result = await resolver.resolve({ ...mortgage, askAgain: true });
    expect(brief(result)).toBe(conflict);
    expect(result.attempted?.authority.path.at(-1)).toMatchObject({
      at: WEB.root,
      says: "unreachable",
    });
    expect(result.reused).toEqual({ verifiedAt: START, lookup: "down" });
  });

  it("keeps the wider answer when the overlapping reply was signed earlier", async () => {
    const world = await TrustWorld.create();
    const purposes = [PURPOSE, savings];
    world.accept(acceptedRoot({ purposes }));
    await world.says("root", "register", { purposes });
    const narrow = world.reply("register", "bank");
    world.pass(1);
    const wide = world.reply("register", "bank", { purposes });
    await world.web.reply(WEB.bank, wide);
    const resolver = world.resolver();
    const mortgage = world.ask("bank");
    expect(brief(await resolver.resolve(mortgage))).toBe("pass");
    await world.web.reply(WEB.bank, wide, narrow);
    expect(brief(await resolver.resolve({ ...mortgage, askAgain: true }))).toBe("pass");
    world.web.outage(WEB.root, "down");
    expect(brief(await resolver.resolve(mortgage))).toBe("pass");
  });

  it.each(scopes)("accepts a newly served independent $kind in any signing order", async ({
    wide,
    other,
    question,
  }) => {
    for (const offset of [-1, 0, 1]) {
      const world = await TrustWorld.create();
      world.accept(acceptedRoot(wide));
      await world.says("root", "register", wide);
      world.pass(1);
      const first = world.reply("register", "bank", other);
      await world.web.reply(WEB.bank, first);
      const resolver = world.resolver();
      const initial = world.ask("bank", question);
      const added = world.ask("bank");
      expect(brief(await resolver.resolve(initial))).toBe("pass");
      world.pass(1);
      await world.web.reply(
        WEB.bank,
        first,
        world.reply("register", "bank", { signedAt: later(first.signedAt, offset) }),
      );
      const result = await resolver.resolve(added);
      world.web.outage(WEB.root, "down");
      expect(brief(result)).toBe("pass");
      for (const ask of [initial, added]) expect(brief(await resolver.resolve(ask))).toBe("pass");
    }
  });

  it("accepts a served-again answer until a signed refusal ends it", async () => {
    const world = await TrustWorld.create();
    const purposes = [PURPOSE, savings];
    world.accept(acceptedRoot({ purposes }));
    await world.says("root", "register", { purposes });
    const other = world.reply("register", "bank", { purposes: [savings] });
    world.pass(1);
    const original = world.reply("register", "bank");
    await world.web.reply(WEB.bank, other, original);
    const resolver = world.resolver();
    const mortgage = world.ask("bank");
    expect(brief(await resolver.resolve(mortgage))).toBe("pass");
    await world.web.reply(WEB.bank, other);
    expect(brief(await resolver.resolve(world.ask("bank", { purpose: savings })))).toBe("pass");
    world.web.outage(WEB.root, "down");
    expect(brief(await resolver.resolve(mortgage))).toBe("indeterminate lookup-failed");
    world.web.outage(WEB.root, undefined);
    await world.web.reply(WEB.bank, other, original);
    expect(brief(await resolver.resolve(mortgage))).toBe("pass");
    world.pass(1);
    await world.says("register", "bank", { status: "withdrawn" });
    expect(brief(await resolver.resolve({ ...mortgage, askAgain: true }))).toBe(
      "fail source-not-authoritative",
    );
    await world.web.reply(WEB.bank, other, original);
    expect(brief(await resolver.resolve(mortgage))).toBe("indeterminate lookup-failed");
  });

  it.each(scopes)("rejects a wider reply replayed after a narrower $kind was seen", async ({
    wide,
    question,
  }) => {
    const world = await TrustWorld.create();
    world.accept(acceptedRoot(wide));
    await world.says("root", "register", wide);
    const old = world.reply("register", "bank", wide);
    await world.web.reply(WEB.bank, old);
    const resolver = world.resolver();
    const dropped = world.ask("bank", question);
    expect(brief(await resolver.resolve(dropped))).toBe("pass");
    world.pass(1);
    await world.says("register", "bank");
    expect(brief(await resolver.resolve(world.ask("bank")))).toBe("pass");
    await world.web.reply(WEB.bank, old);
    const replay = await resolver.resolve(dropped);
    expect(says(replay).at(-1)).toBe("superseded");
    expect(brief(replay)).toBe("indeterminate lookup-failed");
    world.web.outage(WEB.root, "down");
    expect(brief(await resolver.resolve(dropped))).toBe("indeterminate lookup-failed");
  });

  it("prefers a direct answer only where it bears on the question", async () => {
    const world = await TrustWorld.create();
    world.accept(acceptedRoot({ purposes: [PURPOSE, savings] }));
    const direct = world.reply("root", "bank", { purposes: [savings] });
    world.pass(1);
    await world.web.reply(WEB.bank, direct, world.reply("root", "register"));
    const resolver = world.resolver();
    const mortgage = await resolver.resolve(world.ask("bank"));
    expect(brief(mortgage)).toBe("pass");
    expect(mortgage.authority.path.at(-1)?.at).toBe(WEB.register);
    const saving = await resolver.resolve(world.ask("bank", { purpose: savings }));
    expect(brief(saving)).toBe("pass");
    expect(saving.authority.path.at(-1)?.at).toBe(WEB.root);
    await world.web.reply(
      WEB.bank,
      direct,
      world.reply("root", "register", { purposes: [savings], signedAt: later(START, -1) }),
    );
    const both = await resolver.resolve(world.ask("bank", { purpose: savings, askAgain: true }));
    expect(both.authority.path.at(-1)).toMatchObject({ at: WEB.root, says: "authorized" });
  });

  it("keeps independent delegations when a second register starts answering", async () => {
    const world = await TrustWorld.create();
    world.accept(acceptedRoot({ purposes: [PURPOSE, savings] }));
    world.pass(1);
    const first = world.reply("root", "body", { purposes: [savings] });
    await world.web.reply(WEB.bank, first);
    await world.says("body", "bank", { purposes: [savings] });
    const resolver = world.resolver();
    const saving = world.ask("bank", { purpose: savings });
    const mortgage = world.ask("bank");
    expect(brief(await resolver.resolve(saving))).toBe("pass");
    await world.web.reply(WEB.bank, first, world.reply("root", "register", { signedAt: START }));
    const added = await resolver.resolve(mortgage);
    world.web.outage(WEB.root, "down");
    expect(brief(added)).toBe("pass");
    expect(added.authority.path.at(-1)?.at).toBe(WEB.register);
    expect(brief(await resolver.resolve(saving))).toBe("pass");
    expect(brief(await resolver.resolve(mortgage))).toBe("pass");
  });

  it.each([
    "withdrawn",
    "suspended",
  ] as const)("ends the bank's cached answer when Robin sees a %s delegation", async (status) => {
    const world = await TrustWorld.create();
    world.set({ domain: { reuseInOutage: true } });
    const resolver = world.resolver();
    const bank = world.ask("bank");
    expect(brief(await resolver.resolve(bank))).toBe("pass");
    world.pass(1);
    await world.web.reply(WEB.robin, world.reply("root", "register", { status }));
    expect(brief(await resolver.resolve(world.ask("robin")))).toBe("fail status-withdrawn");
    world.web.outage(WEB.root, "down");
    expect(brief(await resolver.resolve(bank))).toBe("indeterminate lookup-failed");
  });

  it.each([
    ["answer", "pass"],
    ["conflict", "indeterminate indeterminate-policy"],
  ])("ends the bank's cached %s when Robin's delegation drops the register's signing key", async (kind, expected) => {
    const world = await TrustWorld.create();
    world.set({ domain: { reuseInOutage: true } });
    const resolver = world.resolver();
    const bank = world.ask("bank");
    if (kind === "conflict") {
      await world.web.reply(
        WEB.bank,
        world.reply("register", "bank"),
        world.reply("register", "bank", { keys: [world.key("new")] }),
      );
    }
    expect(brief(await resolver.resolve(bank))).toBe(expected);
    world.pass(1);
    const replacement = world.key("new");
    await world.web.reply(WEB.robin, world.reply("root", "register", { keys: [replacement] }));
    await world.web.reply(WEB.robin, world.reply("register", "robin", { by: replacement }));
    expect(brief(await resolver.resolve(world.ask("robin")))).toBe("pass");
    world.web.outage(WEB.root, "down");
    expect(brief(await resolver.resolve(bank))).toBe("indeterminate lookup-failed");
  });

  it("ends the register's own key when Robin's delegation replaces it", async () => {
    const world = await TrustWorld.create();
    world.set({ domain: { reuseInOutage: true } });
    const resolver = world.resolver();
    const register = world.ask("bank", {
      party: WEB.register,
      identifier: WEB.register,
      kid: world.key("register").kid,
    });
    await world.web.reply(WEB.register, world.reply("root", "register"));
    expect(brief(await resolver.resolve(register))).toBe("pass");
    world.pass(1);
    const replacement = world.key("new");
    await world.web.reply(WEB.robin, world.reply("root", "register", { keys: [replacement] }));
    await world.web.reply(WEB.robin, world.reply("register", "robin", { by: replacement }));
    expect(brief(await resolver.resolve(world.ask("robin")))).toBe("pass");
    world.web.outage(WEB.root, "down");
    expect(brief(await resolver.resolve(register))).toBe("indeterminate lookup-failed");
    world.web.outage(WEB.root, undefined);
    expect(brief(await resolver.resolve(register))).toBe("indeterminate lookup-failed");
  });

  it("reuses the bank's answer when the root signs the same delegation afresh for Robin", async () => {
    const world = await TrustWorld.create();
    world.set({ domain: { reuseInOutage: true } });
    const resolver = world.resolver();
    const bank = world.ask("bank");
    expect(brief(await resolver.resolve(bank))).toBe("pass");
    world.pass(1);
    await world.web.reply(WEB.robin, world.reply("root", "register"));
    await world.web.reply(WEB.robin, world.reply("register", "robin"));
    expect(brief(await resolver.resolve(world.ask("robin")))).toBe("pass");
    world.web.outage(WEB.root, "down");
    const cached = await resolver.resolve({ ...bank, askAgain: true });
    expect(brief(cached)).toBe("pass");
    expect(cached.reused).toEqual({ verifiedAt: START, lookup: "down" });
  });

  it.each([
    "bank",
    "robin",
  ] as const)("keeps both delegations live when asking about %s first", async (first) => {
    const world = await TrustWorld.create();
    world.pass(1);
    await world.web.reply(WEB.robin, world.reply("root", "register"));
    await world.web.reply(WEB.robin, world.reply("register", "robin"));
    const resolver = world.resolver();
    const second = first === "bank" ? "robin" : "bank";
    for (const party of [first, second, first, second] as const) {
      const live = await resolver.resolve(world.ask(party, { askAgain: true }));
      expect(brief(live)).toBe("pass");
      expect(live.reused).toBeUndefined();
    }
    world.web.outage(WEB.root, "down");
    for (const party of [first, second] as const) {
      expect(brief(await resolver.resolve(world.ask(party)))).toBe("pass");
    }
  });

  it("ends a missing delegation only for the party the root was asked about", async () => {
    const world = await TrustWorld.create();
    world.accept(acceptedRoot({ purposes: [PURPOSE, savings] }));
    const first = world.reply("root", "body", { purposes: [savings] });
    world.pass(1);
    const second = world.reply("root", "register");
    await world.web.reply(WEB.bank, first, second);
    await world.says("body", "bank", { purposes: [savings] });
    await world.web.reply(WEB.robin, second);
    await world.web.reply(WEB.robin, world.reply("register", "robin"));
    const resolver = world.resolver();
    const bank = world.ask("bank");
    const robin = world.ask("robin");
    expect(brief(await resolver.resolve(bank))).toBe("pass");
    expect(brief(await resolver.resolve(robin))).toBe("pass");
    await world.web.reply(WEB.bank, first);
    expect(brief(await resolver.resolve(world.ask("bank", { purpose: savings })))).toBe("pass");
    world.web.outage(WEB.root, "down");
    expect(brief(await resolver.resolve(bank))).toBe("indeterminate lookup-failed");
    expect(brief(await resolver.resolve(robin))).toBe("pass");
  });

  it.each(scopes)("rejects a dropped $kind on first seeing both replies", async ({
    wide,
    question,
  }) => {
    const world = await TrustWorld.create();
    world.accept(acceptedRoot(wide));
    await world.says("root", "register", wide);
    const old = world.reply("register", "bank", wide);
    world.pass(1);
    await world.web.reply(WEB.bank, old, world.reply("register", "bank"));
    const resolver = world.resolver();
    const dropped = world.ask("bank", question);
    expect(says(await resolver.resolve(dropped)).at(-1)).toBe("superseded");
    world.web.outage(WEB.root, "down");
    expect(brief(await resolver.resolve(dropped))).toBe("indeterminate lookup-failed");
  });

  it("ends a reply for actions alone when a refusal names no kinds of claim", async () => {
    const world = await TrustWorld.create();
    const old = world.reply("register", "bank", { claimTypes: [] });
    await world.web.reply(WEB.bank, old);
    const resolver = world.resolver();
    const action = world.ask("bank", { claimTypes: [], actions: [APPLY] });
    expect(brief(await resolver.resolve(action))).toBe("pass");
    world.pass(1);
    await world.web.reply(
      WEB.bank,
      old,
      world.reply("register", "bank", { status: "withdrawn", claimTypes: [] }),
    );
    expect(brief(await resolver.resolve(world.ask("bank")))).toBe("fail source-not-authoritative");
    world.web.outage(WEB.root, "down");
    expect(brief(await resolver.resolve(action))).toBe("indeterminate lookup-failed");
  });

  it.each(scopes)("reuses independent answers by $kind in either order", async ({
    wide,
    other,
    question,
  }) => {
    const world = await TrustWorld.create();
    world.accept(acceptedRoot(wide));
    await world.says("root", "register", wide);
    world.pass(1);
    await world.web.reply(
      WEB.bank,
      world.reply("register", "bank", { signedAt: START }),
      world.reply("register", "bank", other),
    );
    const first = world.ask("bank");
    const second = world.ask("bank", question);
    for (const order of [
      [first, second],
      [second, first],
    ]) {
      const resolver = world.resolver();
      for (const ask of order) expect(brief(await resolver.resolve(ask))).toBe("pass");
      for (const ask of order)
        expect((await resolver.resolve(ask)).reused).toEqual({ verifiedAt: world.at });
    }
  });

  it.each(scopes)("ends a wider answer when a later one drops a $kind", async ({
    wide,
    question,
  }) => {
    for (const stillServed of [true, false]) {
      const world = await TrustWorld.create();
      world.accept(acceptedRoot(wide));
      await world.says("root", "register", wide);
      const old = world.reply("register", "bank", wide);
      await world.web.reply(WEB.bank, old);
      const resolver = world.resolver();
      const dropped = world.ask("bank", question);
      expect(brief(await resolver.resolve(dropped))).toBe("pass");
      world.pass(1);
      await world.web.reply(
        WEB.bank,
        ...(stillServed ? [old] : []),
        world.reply("register", "bank"),
      );
      expect(brief(await resolver.resolve(world.ask("bank")))).toBe("pass");
      world.web.outage(WEB.root, "down");
      expect(brief(await resolver.resolve(dropped))).toBe("indeterminate lookup-failed");
    }
  });

  it("ends an independent answer that the register stops serving", async () => {
    const world = await TrustWorld.create();
    const purposes = [PURPOSE, savings];
    world.accept(acceptedRoot({ purposes }));
    await world.says("root", "register", { purposes });
    world.pass(1);
    const other = world.reply("register", "bank", { purposes: [savings] });
    await world.web.reply(WEB.bank, world.reply("register", "bank", { signedAt: START }), other);
    const resolver = world.resolver();
    const mortgage = world.ask("bank");
    expect(brief(await resolver.resolve(mortgage))).toBe("pass");
    await world.web.reply(WEB.bank, other);
    expect(brief(await resolver.resolve(world.ask("bank", { purpose: savings })))).toBe("pass");
    world.web.outage(WEB.root, "down");
    expect(brief(await resolver.resolve(mortgage))).toBe("indeterminate lookup-failed");
  });

  it("counts an empty list in a withdrawal as all when replacing a wider answer", async () => {
    const world = await TrustWorld.create();
    const scope = { purposes: [PURPOSE, savings], claimTypes: [CLAIM, "balance"] };
    world.accept(acceptedRoot(scope));
    await world.says("root", "register", scope);
    const old = world.reply("register", "bank", scope);
    await world.web.reply(WEB.bank, old);
    const resolver = world.resolver();
    const balance = world.ask("bank", { claimTypes: ["balance"] });
    expect(brief(await resolver.resolve(balance))).toBe("pass");
    world.pass(1);
    await world.web.reply(
      WEB.bank,
      old,
      world.reply("register", "bank", { status: "withdrawn", purposes: [] }),
    );
    expect(brief(await resolver.resolve(world.ask("bank")))).toBe("fail source-not-authoritative");
    world.web.outage(WEB.root, "down");
    expect(brief(await resolver.resolve(balance))).toBe("indeterminate lookup-failed");
  });

  it("keeps delegations to different registers for different purposes", async () => {
    const world = await TrustWorld.create();
    world.accept(acceptedRoot({ purposes: [PURPOSE, savings] }));
    world.pass(1);
    await world.web.reply(
      WEB.bank,
      world.reply("root", "register", { signedAt: START }),
      world.reply("root", "body", { purposes: [savings] }),
    );
    await world.says("body", "bank", { purposes: [savings] });
    const resolver = world.resolver();
    for (const purpose of [savings, PURPOSE]) {
      const answer = await resolver.resolve(world.ask("bank", { purpose }));
      expect(brief(answer)).toBe("pass");
      expect(answer.authority.path.at(-1)?.at).toBe(purpose === savings ? WEB.body : WEB.register);
    }
  });

  it("ends a cached path when another question reveals a narrower delegation", async () => {
    const world = await TrustWorld.create();
    const types = [CLAIM, "balance"];
    world.accept(acceptedRoot({ claimTypes: types }));
    await world.says("root", "register", { claimTypes: types });
    await world.says("register", "bank", { claimTypes: types });
    const resolver = world.resolver();
    const balance = world.ask("bank", { claimTypes: ["balance"] });
    expect(brief(await resolver.resolve(balance))).toBe("pass");
    world.pass(1);
    await world.says("root", "register");
    expect(brief(await resolver.resolve(world.ask("bank")))).toBe("pass");
    world.web.outage(WEB.root, "down");
    expect(brief(await resolver.resolve(balance))).toBe("indeterminate lookup-failed");
  });

  it("ends a cached direct key when a different question sees its replacement", async () => {
    const world = await TrustWorld.create();
    world.accept(robinRoot());
    const resolver = world.resolver();
    const old = world.ask("robin");
    expect(brief(await resolver.resolve(old))).toBe("pass");
    await world.web.publish(WEB.robin, [{ key: world.key("new"), for: "assertionMethod" }]);
    expect(brief(await resolver.resolve(world.ask("robin", { kid: world.key("new").kid })))).toBe(
      "pass",
    );
    world.web.outage(WEB.robin, "down");
    expect(brief(await resolver.resolve(old))).toBe("indeterminate lookup-failed");
  });

  it("does not reuse the weaker route when a formerly empty stronger route goes down", async () => {
    const world = await TrustWorld.create();
    world.accept(acceptedRoot(), acceptedRoot({ root: WEB.body, kind: "register" }));
    await world.says("body", "bank");
    world.web.present(WEB.root, WEB.bank, []);
    const resolver = world.resolver();
    const question = world.ask("bank");
    expect((await resolver.resolve(question)).authority.root?.id).toBe(WEB.body);
    world.set({ domain: { reuseInOutage: true } });
    world.web.outage(WEB.root, "down");
    expect(brief(await resolver.resolve({ ...question, askAgain: true }))).toBe(
      "indeterminate lookup-failed",
    );
  });

  it("remembers two newer conflicting replies for the authority question", async () => {
    const world = await TrustWorld.create();
    const resolver = world.resolver();
    const question = world.ask("bank");
    expect(brief(await resolver.resolve(question))).toBe("pass");
    world.pass(1);
    await world.web.reply(
      WEB.bank,
      world.reply("register", "bank"),
      world.reply("register", "bank", { keys: [world.key("new")], expiresAt: later(START, 30) }),
    );
    expect(brief(await resolver.resolve({ ...question, askAgain: true }))).toBe(
      "indeterminate indeterminate-policy",
    );
    world.web.outage(WEB.root, "down");
    // TA-8: the unresolved conflict takes precedence over the earlier pass.
    const conflict = await resolver.resolve(question);
    expect(brief(conflict)).toBe("indeterminate indeterminate-policy");
    expect(conflict.reuseUntil).toBe(later(START, 30));
    expect(brief(await resolver.resolve(world.ask("bankAgent")))).toBe(brief(conflict));
    world.pass(29);
    expect(brief(await resolver.resolve(question))).toBe("indeterminate lookup-failed");
  });

  it("asks again after a first conflict and replaces it with a successful lookup", async () => {
    const world = await TrustWorld.create();
    world.accept(
      acceptedRoot({ root: WEB.body, kind: "register", expiresAt: START }),
      acceptedRoot(),
    );
    const end = later(START, 40);
    await world.says("root", "register", { expiresAt: end });
    const resolver = world.resolver(tightened({ reuseSeconds: 10 }));
    const question = world.ask("bank");
    await world.web.reply(
      WEB.bank,
      world.reply("register", "bank"),
      world.reply("register", "bank", { keys: [world.key("new")] }),
    );
    const conflict = await resolver.resolve(question);
    expect(brief(conflict)).toBe("indeterminate indeterminate-policy");
    expect(conflict.expires).toBe(end);
    world.web.outage(WEB.root, "down");
    const held = await resolver.resolve(question);
    expect(brief(held)).toBe("indeterminate indeterminate-policy");
    expect(held.reuseUntil).toBe(later(START, 10));
    world.web.outage(WEB.root, undefined);
    world.pass(1);
    await world.says("register", "bank");
    expect(brief(await resolver.resolve(question))).toBe("pass");
    world.web.outage(WEB.root, "down");
    expect(brief(await resolver.resolve(world.ask("bankAgent")))).toBe(
      "indeterminate lookup-failed",
    );
  });

  it("does not revive a warm entry after its route is blocked and unblocked", async () => {
    const world = await TrustWorld.create();
    const { policy } = world.settings;
    const resolver = world.resolver();
    const question = world.ask("bank");
    expect(brief(await resolver.resolve(question))).toBe("pass");
    world.set({
      policy: { ...policy, ownList: [{ party: WEB.register, tasks: [], block: true }] },
    });
    expect(brief(await resolver.resolve(question))).toBe("fail prohibited");
    world.set({ policy });
    world.web.outage(WEB.root, "down");
    expect(brief(await resolver.resolve(question))).toBe("indeterminate lookup-failed");
  });

  it("ends an agent's path when the root's signing key expires", async () => {
    const world = await TrustWorld.create();
    const end = later(START, 40);
    await world.web.publish(WEB.root, [
      { key: world.key("root"), for: "assertionMethod", expiresAt: end },
    ]);
    const resolver = world.resolver();
    const question = world.ask("bankAgent");
    expect((await resolver.resolve(question)).expires).toBe(end);
    world.pass(40);
    expect((await resolver.resolve(question)).verdict).toBe("fail");
  });

  it("ends a conflict at the expiry of the root key that signed it", async () => {
    const world = await TrustWorld.create();
    const end = later(START, 10);
    await world.web.publish(WEB.root, [
      { key: world.key("root"), for: "assertionMethod", expiresAt: end },
    ]);
    await world.web.reply(
      WEB.bank,
      world.reply("root", "bank"),
      world.reply("root", "bank", { keys: [world.key("new")] }),
    );
    const resolver = world.resolver();
    const question = world.ask("bank");
    const result = await resolver.resolve(question);
    expect(brief(result)).toBe("indeterminate indeterminate-policy");
    expect.soft(result.reuseUntil).toBe(end);
    world.at = end;
    world.web.outage(WEB.root, "down");
    expect(brief(await resolver.resolve(question))).toBe("indeterminate lookup-failed");
  });

  it("uses a root signing key up to its fractional expiry", async () => {
    const world = await TrustWorld.create();
    const end = later(START, 0.9);
    await world.web.publish(WEB.root, [
      { key: world.key("root"), for: "assertionMethod", expiresAt: end },
    ]);
    const resolver = world.resolver();
    const question = world.ask("bank");
    world.at = later(START, 0.899);
    const answer = await resolver.resolve(question);
    expect(brief(answer)).toBe("pass");
    expect(answer.reuseUntil).toBe(end);
    expect(answer.authority.path[2]?.expiresAt).toBe(end);
    expect((await resolver.resolve(question)).reused).toEqual({ verifiedAt: world.at });
    world.at = end;
    expect((await resolver.resolve(question)).verdict).toBe("fail");
    world.at = later(START, 0.901);
    expect((await resolver.resolve(question)).verdict).toBe("fail");
  });

  it("does not accept an unsupported identifier or fetch its address", async () => {
    const world = await TrustWorld.create();
    const result = await once(
      world,
      world.ask("bankAgent", { identifier: "did:web:agent.example" }),
    );
    expect(brief(result)).toBe("fail unknown-key");
    expect(world.web.requests.map(({ at }) => at)).not.toContain("did:web:agent.example");
  });

  it("does not let a held answer from an earlier lookup survive a later withdrawal", async () => {
    const world = await TrustWorld.create();
    const resolver = world.resolver();
    const question = world.ask("bank");
    expect(brief(await resolver.resolve(question))).toBe("pass");
    world.pass(1);
    await world.says("register", "bank", { status: "withdrawn" });
    expect(brief(await resolver.resolve({ ...question, askAgain: true }))).toBe(
      "fail source-not-authoritative",
    );
    world.web.outage(WEB.root, "down");
    expect(brief(await resolver.resolve(question))).toBe("indeterminate lookup-failed");
  });
});

it("requires the earlier method to have been valid when it signed the change", async () => {
  const world = await TrustWorld.create();
  world.accept(robinRoot());
  const old = (await once(world, world.ask("robin"))).identity?.method;
  if (!old) throw new Error("expected a key");
  world.set({
    continuity: withVerified(
      [{ ...old, lastVerified: START, validFrom: START }],
      [],
      ROOT_PROFILE,
      START,
    ),
  });
  await world.web.publish(WEB.robin, [{ key: world.key("new"), for: "assertionMethod" }]);
  const kid = world.key("new").kid;
  const change = await signKeyChange(world.key("robin"), {
    identifier: WEB.robin,
    role: "party",
    to: kid,
    signedAt: later(START, -1),
  });
  expect(brief(await once(world, world.ask("robin", { kid, changes: [change] })))).toBe(
    "fail source-unknown",
  );
});

describe("the question at the time of use", () => {
  it("applies a subject restriction even with a warm registration", async () => {
    const world = await TrustWorld.create();
    const { policy } = world.settings;
    world.set({
      policy: {
        ...policy,
        sourceAuthority: [
          {
            id: "urn:rule:one",
            version: "1",
            source: WEB.bank,
            claimTypes: [CLAIM],
            subjects: [WEB.sam],
          },
        ],
      },
    });
    const resolver = world.resolver();
    const question = { ...world.ask("bank"), subject: WEB.sam };
    expect(brief(await resolver.resolve(question))).toBe("pass");
    expect(brief(await resolver.resolve({ ...question, subject: WEB.robin }))).toBe(
      "fail source-not-authoritative",
    );
    expect(brief(await resolver.resolve(world.ask("bank")))).toBe("fail source-not-authoritative");
  });

  it("requires a register where the domain calls for regulated authority", async () => {
    const world = await TrustWorld.create();
    world.accept(robinRoot());
    const resolver = world.resolver();
    expect(brief(await resolver.resolve(world.ask("robin")))).toBe("pass");
    world.set({ domain: { requiresRegister: true } });
    expect(brief(await resolver.resolve(world.ask("robin")))).toBe("fail source-unknown");
  });

  it("does not extend the profile's maximum reuse, even with a longer caller limit", async () => {
    const world = await TrustWorld.create();
    world.set({ domain: { reuseInOutage: true } });
    const resolver = world.resolver({ ...ROOT_PROFILE, reuseSeconds: 7200 });
    const question = world.ask("bank");
    expect(brief(await resolver.resolve(question))).toBe("pass");
    world.pass(3600);
    world.web.outage(WEB.register, "down");
    expect(brief(await resolver.resolve(question))).toBe("indeterminate lookup-failed");
  });

  it("serializes lookups and reads the clock and settings when each starts", async () => {
    const world = await TrustWorld.create();
    const resolver = world.resolver();
    const question = world.ask("bankAgent");
    const started = deferred();
    const release = deferred();
    const begin = world.web.begin.bind(world.web);
    const lookups = vi.spyOn(world.web, "begin").mockImplementation((sender) => {
      const lookup = begin(sender);
      return {
        ...lookup,
        async document(address) {
          started.resolve();
          await release.promise;
          return lookup.document(address);
        },
      };
    });
    const first = resolver.resolve(question);
    const second = resolver.resolveForIntegrity(question);
    await started.promise;
    expect.soft(lookups).toHaveBeenCalledTimes(1);
    world.pass(1);
    world.set({ domain: { principalDecides: true } });
    release.resolve();
    expect(brief(await first)).toBe("pass");
    expect(await second).toMatchObject({
      verdict: "pass",
      checkedAt: world.at,
      reused: { verifiedAt: START },
    });
    expect(lookups).toHaveBeenCalledTimes(1);
  });

  it("keeps the route of a failed refresh alongside the cached path", async () => {
    const world = await TrustWorld.create();
    world.set({ domain: { reuseInOutage: true } });
    const resolver = world.resolver();
    const question = world.ask("bank");
    await resolver.resolve(question);
    world.web.outage(WEB.register, "down");
    const result = await resolver.resolve({ ...question, askAgain: true });
    expect(result.attempted?.authority.path.at(-1)).toMatchObject({
      at: WEB.register,
      kind: "reply",
      says: "unreachable",
    });
    expect(result.authority.path.at(-1)?.says).toBe("authorized");
    expect(result.attempted?.identity).toBeUndefined();
  });

  it("does not reuse a later acceptance when only the actor is down", async () => {
    const world = await TrustWorld.create();
    world.accept(acceptedRoot({ root: WEB.body }), acceptedRoot());
    world.set({ domain: { reuseInOutage: true } });
    const resolver = world.resolver();
    const question = world.ask("bankAgent");
    expect((await resolver.resolve(question)).authority.root?.id).toBe(WEB.root);
    await world.says("body", "bank");
    world.web.outage(WEB.bankAgent, "down");
    const refresh = await resolver.resolve({ ...question, askAgain: true });
    expect(refresh.authority.root?.id).toBe(WEB.body);
    expect(brief(refresh)).toBe("indeterminate lookup-failed");
  });

  it("keeps both paths when a refresh reaches the register but not the actor", async () => {
    const world = await TrustWorld.create();
    world.set({ domain: { reuseInOutage: true } });
    const resolver = world.resolver();
    const question = world.ask("bankAgent");
    const cached = await resolver.resolve(question);
    world.pass(1);
    world.web.outage(WEB.bankAgent, "down");
    const result = await resolver.resolve({ ...question, askAgain: true });
    expect(brief(result)).toBe("pass");
    expect(result.reused).toEqual({ verifiedAt: START, lookup: "down" });
    expect(result.attempted?.authority).toEqual({
      ...cached.authority,
      path: cached.authority.path.map((step) => ({ ...step, verifiedAt: world.at })),
    });
    expect(result.attempted?.identity).toMatchObject({
      verdict: "indeterminate",
      reason: "lookup-failed",
      question: cached.identity?.question,
      path: [{ at: WEB.bankAgent, kind: "document", says: "unreachable", verifiedAt: world.at }],
    });
  });

  it("uses no stale authority when a stronger root becomes active", async () => {
    const world = await TrustWorld.create();
    world.accept(
      acceptedRoot({ addedAt: later(START, 10) }),
      acceptedRoot({ root: WEB.body, kind: "register" }),
    );
    await world.says("body", "bank");
    const resolver = world.resolver();
    const question = world.ask("bank");
    expect((await resolver.resolve(question)).authority.root?.id).toBe(WEB.body);
    world.pass(10);
    world.web.outage(WEB.root, "down");
    expect(brief(await resolver.resolve(question))).toBe("indeterminate lookup-failed");
  });
});

/**
 * After a lookup, everything saved about the same party is judged again from what the lookup saw.
 * It ends when it would not pass now (TA-7, TA-8, TA-10).
 */
describe("what one lookup does to the answers before it", () => {
  const savings = "urn:purpose:savings";
  const sector = (more = {}) =>
    acceptedRoot({
      root: WEB.body,
      kind: "register",
      approval: "urn:approval:sector-body",
      ...more,
    });
  const world = async (...roots: ReturnType<typeof acceptedRoot>[]) => {
    const w = await TrustWorld.create();
    w.accept(...roots);
    return w;
  };
  /** Whether the cached answer and the kept path are both still there, with nobody asked again. */
  const kept = async (
    w: TrustWorld,
    resolver: ReturnType<TrustWorld["resolver"]>,
    question: RootQuestion,
    result: RootResolution,
    path: RetainedPath,
  ) => {
    const now = resolver.current(question, result, path);
    const saved = now.verdict === "pass";
    const asked = w.web.requests.length;
    const cached = await resolver.resolve(question);
    const reused = cached.verdict === "pass" && w.web.requests.length === asked;
    return { saved, reused, ended: now.ended !== undefined };
  };
  const warm = async (w: TrustWorld, question: RootQuestion) => {
    const paths: { result: RootResolution; retained: RetainedPath }[] = [];
    const resolver = w.resolver(undefined, undefined, undefined, () => paths);
    const result = await resolver.resolve(question);
    expect(brief(result)).toBe("pass");
    const retained = resolver.retain(question, result);
    if (!retained) throw new Error("Expected a path");
    paths.push({ result, retained });
    expect(await kept(w, resolver, question, result, retained)).toEqual({
      saved: true,
      reused: true,
      ended: false,
    });
    return { resolver, still: () => kept(w, resolver, question, result, retained) };
  };
  const gone = { saved: false, reused: false, ended: true };
  const both = { saved: true, reused: true, ended: false };
  /** The kept path stands, and a new use has to ask again. */
  const asks = { saved: true, reused: false, ended: false };
  /** Neither can be used until every earlier route has answered again. */
  const waits = { saved: false, reused: false, ended: false };

  it("keeps an answer waiting when a refresh finds another acceptance and not the actor", async () => {
    const w = await world(sector(), acceptedRoot());
    const question = w.ask("bankAgent");
    const { resolver, still } = await warm(w, question);
    await w.says("body", "bank");
    w.web.outage(WEB.bankAgent, "down");
    const refresh = await resolver.resolve({ ...question, askAgain: true });
    expect(refresh.authority.root?.id).toBe(WEB.body);
    expect(brief(refresh)).toBe("indeterminate lookup-failed");
    expect(await still()).toEqual(waits);
  });

  it("ends an answer when its own route no longer has one and the next route does", async () => {
    const w = await world(acceptedRoot(), sector());
    const question = w.ask("bankAgent");
    const { resolver, still } = await warm(w, question);
    await w.says("body", "bank");
    w.web.present(WEB.root, WEB.bank, []);
    w.web.outage(WEB.bankAgent, "down");
    expect(brief(await resolver.resolve({ ...question, askAgain: true }))).toBe(
      "indeterminate lookup-failed",
    );
    expect(await still()).toEqual(gone);
  });

  it.each([
    ["withdrawal for every subject", {}, true],
    ["withdrawal of another kind of claim", { claimTypes: ["balance"] }, false],
  ] as const)("applies a later route's %s to every subject while the first is down", async (_, more, ends) => {
    const claimTypes = [CLAIM, "balance"];
    const w = await world(acceptedRoot({ claimTypes }), sector({ claimTypes }));
    const question = w.ask("bank", { subject: WEB.bank });
    const { resolver, still } = await warm(w, question);
    await w.says("body", "bank", { status: "withdrawn", ...more });
    w.web.outage(WEB.root, "down");
    const other = await resolver.resolve(
      w.ask("bank", { subject: WEB.robin, claimTypes: ends ? [CLAIM] : ["balance"] }),
    );
    expect(brief(other)).toBe("fail source-not-authoritative");
    expect(await still()).toEqual(ends ? gone : both);
  });

  it("keeps an answer when a later route refuses while its own route is up", async () => {
    const w = await world(acceptedRoot(), sector());
    const { resolver, still } = await warm(w, w.ask("bank", { subject: WEB.bank }));
    await w.says("body", "bank", { status: "withdrawn" });
    expect(brief(await resolver.resolve(w.ask("bank", { subject: WEB.robin })))).toBe("pass");
    expect(await still()).toEqual(both);
  });

  it.each([
    ["the root of the later route", "root"],
    ["the only key of the later route's root", "key"],
    ["the register that the later route names", "register"],
  ] as const)("ends an answer on a block of %s while the first is down (TA-10)", async (_, what) => {
    const w = await TrustWorld.create();
    w.accept(acceptedRoot(), sector());
    await w.says("body", "fourth");
    await w.says("fourth", "bank");
    const from = later(START, -60);
    w.set({
      policy: {
        sourceAuthority: [],
        ownList:
          what === "key"
            ? []
            : [{ party: WEB[what === "root" ? "body" : "fourth"], tasks: [], block: true }],
        ...(what === "key" && { blockedKeys: [{ kid: w.key("body").kid, from }] }),
      },
    });
    const question = w.ask("bank");
    const { resolver, still } = await warm(w, question);
    w.web.outage(WEB.root, "down");
    expect(brief(await resolver.resolve({ ...question, askAgain: true }))).toBe("fail prohibited");
    expect(await still()).toEqual(gone);
  });

  it("holds an answer of a later route while an earlier one shows bad evidence", async () => {
    const w = await world(sector(), acceptedRoot());
    const question = w.ask("bank");
    const { resolver, still } = await warm(w, question);
    await w.says("body", "bank", { by: w.key("other") });
    expect(brief(await resolver.resolve({ ...question, askAgain: true }))).toBe(
      "fail evidence-invalid",
    );
    expect(await still()).toEqual(waits);
    w.web.present(WEB.body, WEB.bank, []);
    expect(brief(await resolver.resolve({ ...question, askAgain: true }))).toBe("pass");
    expect(await still()).toEqual(both);
  });

  it("ends an answer about another subject when an earlier route lists another key", async () => {
    for (const key of ["bank", "new"] as const) {
      const w = await world(sector(), acceptedRoot());
      const { resolver, still } = await warm(w, w.ask("bank", { subject: WEB.bank }));
      await w.says("body", "bank", { keys: [w.key(key)] });
      await resolver.resolve(w.ask("bank", { subject: WEB.robin }));
      expect(await still()).toEqual(key === "bank" ? both : gone);
    }
  });

  it("keeps an answer for another purpose waiting when an earlier route accepts and the actor is down", async () => {
    const purposes = [PURPOSE, savings];
    const w = await world(sector({ purposes }), acceptedRoot({ purposes }));
    const { resolver, still } = await warm(w, w.ask("bankAgent"));
    await w.says("body", "bank", { purposes });
    w.web.outage(WEB.bankAgent, "down");
    expect(brief(await resolver.resolve(w.ask("bankAgent", { purpose: savings })))).toBe(
      "indeterminate lookup-failed",
    );
    expect(await still()).toEqual(waits);
  });

  const national = acceptedRoot();
  const third = acceptedRoot({
    root: WEB.fourth,
    kind: "register",
    approval: "urn:approval:third",
  });
  it.each([
    ["withdrawal", false],
    ["withdrawal", true],
    ["block", false],
  ] as const)("ends the middle route's answer on a %s by the last while the first is down (same question: %s)", async (what, same) => {
    const w = await world(sector(), national, third);
    const question = w.ask("bank", { subject: WEB.bank });
    if (what === "block")
      w.set({
        policy: {
          sourceAuthority: [],
          ownList: [{ party: WEB.fourth, tasks: [], block: true }],
        },
      });
    const { resolver, still } = await warm(w, question);
    w.web.outage(WEB.body, "down");
    if (what === "withdrawal") await w.says("fourth", "bank", { status: "withdrawn" });
    const next = same ? { ...question, askAgain: true } : { ...question, subject: WEB.robin };
    expect(brief(await resolver.resolve(next))).toBe(
      what === "block" ? "fail prohibited" : "fail source-not-authoritative",
    );
    expect(await still()).toEqual(gone);
  });

  it("keeps an answer when bad evidence from an earlier route stands behind an outage", async () => {
    const w = await world(sector(), third, national);
    const question = w.ask("bank");
    const { resolver, still } = await warm(w, question);
    w.web.outage(WEB.body, "down");
    await w.says("fourth", "bank", { by: w.key("other") });
    expect(brief(await resolver.resolve({ ...question, askAgain: true }))).toBe(
      "indeterminate lookup-failed",
    );
    expect(await still()).toEqual(waits);
    // No later route may stand in for the one that is down (TA-10).
    expect(brief(await resolver.resolve(question))).toBe("indeterminate lookup-failed");
    w.web.outage(WEB.body, undefined);
    w.web.present(WEB.fourth, WEB.bank, []);
    expect(brief(await resolver.resolve(question))).toBe("pass");
    expect(await still()).toEqual(both);
  });

  it("ends an answer when the only key of a later register is blocked behind an outage", async () => {
    const w = await world(sector(), third, national);
    await w.says("fourth", "bank");
    const from = later(START, -60);
    w.set({
      policy: {
        sourceAuthority: [],
        ownList: [],
        blockedKeys: [{ kid: w.key("register").kid, from }],
      },
    });
    const question = w.ask("bank");
    const { resolver, still } = await warm(w, question);
    w.web.outage(WEB.body, "down");
    expect(brief(await resolver.resolve({ ...question, askAgain: true }))).toBe("fail prohibited");
    expect(await still()).toEqual(gone);
  });

  it("does not end an answer on the word of a root that was removed during the lookup", async () => {
    const w = await world(sector(), third, national);
    await w.says("fourth", "bank");
    const question = w.ask("bank");
    const { resolver, still } = await warm(w, question);
    w.web.outage(WEB.body, "down");
    await w.says("register", "bank", { status: "withdrawn" });
    const begin = w.web.begin.bind(w.web);
    vi.spyOn(w.web, "begin").mockImplementationOnce((sender) => {
      const lookup = begin(sender);
      return {
        ...lookup,
        async replies(issuer, party) {
          if (issuer === WEB.register) w.accept(sector(), third);
          return lookup.replies(issuer, party);
        },
      };
    });
    expect(brief(await resolver.resolve({ ...question, askAgain: true }))).toBe(
      "indeterminate lookup-failed",
    );
    w.web.outage(WEB.body, undefined);
    w.accept(sector(), third);
    await resolver.resolve({ ...question, askAgain: true });
    expect((await still()).saved).toBe(true);
  });

  it("keeps an agent's answer when an earlier route accepts and nobody asked for the agent's key", async () => {
    const purposes = [PURPOSE, savings];
    const w = await world(sector({ purposes }), acceptedRoot({ purposes }));
    const { resolver, still } = await warm(w, w.ask("bankAgent"));
    await w.says("body", "bank", { purposes });
    expect(brief(await resolver.resolve(w.ask("bank", { purpose: savings })))).toBe("pass");
    expect(await still()).toEqual(both);
  });

  it("applies a newer reply only within the scope of the delegation it was asked under", async () => {
    const w = await world(acceptedRoot(), sector({ purposes: [savings] }));
    const old = w.reply("register", "bank", { purposes: [savings] });
    await w.says("body", "register", { purposes: [savings] });
    await w.web.reply(WEB.bank, old);
    const { resolver, still } = await warm(w, w.ask("bank", { purpose: savings }));
    w.pass(1);
    await w.web.reply(WEB.bank, old, w.reply("register", "bank", { purposes: [PURPOSE, savings] }));
    expect(brief(await resolver.resolve(w.ask("bank")))).toBe("pass");
    expect(await still()).toEqual(both);
  });

  it("keeps an answer when the root of an earlier route without an entry changes its key", async () => {
    const w = await world(sector(), acceptedRoot());
    const { resolver, still } = await warm(w, w.ask("bank", { subject: WEB.bank }));
    await w.web.publish(WEB.body, [{ key: w.key("new"), for: "assertionMethod" }]);
    expect(brief(await resolver.resolve(w.ask("bank", { subject: WEB.robin })))).toBe("pass");
    expect(await still()).toEqual(both);
  });

  it("knows what a verified withdrawal ends before the lookup is over", async () => {
    const purposes = [PURPOSE, savings];
    const w = await world(acceptedRoot({ purposes }), sector({ purposes }));
    await w.says("root", "register", { purposes });
    const { resolver, still } = await warm(w, w.ask("bank"));
    await w.says("register", "bank", { status: "withdrawn" });
    const waiting = deferred();
    const release = deferred();
    const begin = w.web.begin.bind(w.web);
    vi.spyOn(w.web, "begin").mockImplementationOnce((sender) => {
      const lookup = begin(sender);
      return {
        ...lookup,
        async document(address) {
          if (address === WEB.body.split("#")[0]) {
            waiting.resolve();
            await release.promise;
          }
          return lookup.document(address);
        },
      };
    });
    const asked = resolver.resolve(w.ask("bank", { purpose: savings }));
    await waiting.promise;
    expect(resolver.hasUnsavedEnds).toBe(true);
    release.resolve();
    expect(brief(await asked)).toBe("fail source-unknown");
    expect(await still()).toEqual(gone);
  });

  it.each([
    ["the same key", "register", "pass"],
    // A reply that the other delegation cannot verify is no word on this one.
    ["another key", "other", "fail evidence-invalid"],
  ] as const)("keeps an answer that rests on another delegation to the same register with %s", async (_, key, live) => {
    const purposes = [PURPOSE, savings];
    const w = await world(acceptedRoot({ purposes }));
    await w.web.reply(
      WEB.bank,
      w.reply("root", "register", { keys: [w.key(key)] }),
      w.reply("root", "register", { purposes: [savings] }),
    );
    await w.says("register", "bank", { purposes });
    const { resolver, still } = await warm(w, w.ask("bank", { purpose: savings }));
    expect(brief(await resolver.resolve(w.ask("bank")))).toBe(live);
    expect(await still()).toEqual(both);
  });

  it("ends the answer of an unread delegation when its register is down and a later route refuses", async () => {
    const purposes = [PURPOSE, savings];
    const w = await world(acceptedRoot({ purposes }), sector({ purposes }));
    await w.web.reply(
      WEB.bank,
      w.reply("root", "register"),
      w.reply("root", "register", { purposes: [savings] }),
    );
    await w.says("register", "bank", { purposes });
    const { resolver, still } = await warm(w, w.ask("bank", { purpose: savings }));
    w.web.outage(WEB.register, "down");
    await w.says("body", "bank", { status: "withdrawn", purposes });
    expect(brief(await resolver.resolve(w.ask("bank")))).toBe("fail source-not-authoritative");
    expect(await still()).toEqual(gone);
  });

  it("uses an answer again when only its own route is down, while the kept path waits for that route", async () => {
    const w = await world(sector(), acceptedRoot());
    w.set({ domain: { reuseInOutage: true } });
    const question = w.ask("bank");
    const { resolver, still } = await warm(w, question);
    w.web.outage(WEB.body, "down");
    const again = { ...question, askAgain: true };
    expect(brief(await resolver.resolve(again))).toBe("indeterminate lookup-failed");
    w.web.outage(WEB.body, undefined);
    w.web.outage(WEB.root, "down");
    const reused = await resolver.resolve(question);
    expect(reused).toMatchObject({ verdict: "pass", reused: { lookup: "down" } });
    expect(brief(resolver.current(question, reused))).toBe("pass");
    // The lookup never saw its own route, so it isn't used without asking.
    expect(await still()).toEqual(waits);
  });

  it("asks again each time after such a use, and sees that a later route withdrew the answer", async () => {
    const purposes = [PURPOSE, savings];
    const w = await world(
      sector(),
      acceptedRoot(),
      acceptedRoot({
        root: WEB.fourth,
        kind: "register",
        approval: "urn:approval:third",
        purposes,
      }),
    );
    w.set({ domain: { reuseInOutage: true } });
    const question = w.ask("bank");
    const { resolver } = await warm(w, question);
    w.web.outage(WEB.body, "down");
    await resolver.resolve({ ...question, askAgain: true });
    w.web.outage(WEB.body, undefined);
    w.web.outage(WEB.root, "down");
    for (let time = 0; time < 2; time += 1)
      expect(await resolver.resolve(question)).toMatchObject({
        verdict: "pass",
        reused: { lookup: "down" },
      });
    await w.says("fourth", "bank", { status: "withdrawn", purposes });
    expect(brief(await resolver.resolve(w.ask("bank", { purpose: savings })))).toBe(
      "fail source-not-authoritative",
    );
    expect(brief(await resolver.resolve(question))).toBe("fail source-not-authoritative");
  });

  it.each([
    // Only the second route covers the purpose of the earlier answer.
    ["limited", "down", waits],
    ["down", "limited", both],
  ] as const)("judges an answer by its own earlier route when the first is %s and the second %s", async (first, second, expected) => {
    const purposes = [PURPOSE, savings];
    const w = await world(
      sector({ purposes: [savings] }),
      acceptedRoot({
        root: WEB.fourth,
        kind: "register",
        approval: "urn:approval:third",
        purposes,
      }),
      acceptedRoot({ purposes }),
    );
    const { resolver, still } = await warm(w, w.ask("bank"));
    w.web.outage(WEB.body, first);
    w.web.outage(WEB.fourth, second);
    expect(brief(await resolver.resolve(w.ask("bank", { purpose: savings })))).toBe(
      "indeterminate lookup-failed",
    );
    expect(await still()).toEqual(expected);
  });

  it("keeps an agent's answer when a fetch limit keeps its document from being read", async () => {
    const purposes = [PURPOSE, savings];
    const w = await world(sector({ purposes }), acceptedRoot({ purposes }));
    const { resolver, still } = await warm(w, w.ask("bankAgent"));
    await w.says("body", "bank", { purposes });
    w.web.outage(WEB.bankAgent, "limited");
    expect(brief(await resolver.resolve(w.ask("bankAgent", { purpose: savings })))).toBe(
      "indeterminate lookup-failed",
    );
    expect(await still()).toEqual(both);
  });

  it("keeps an answer when an earlier route without an entry takes a delegation back", async () => {
    const w = await world(sector(), acceptedRoot());
    await w.says("body", "fourth");
    w.web.present(WEB.fourth, WEB.bank, []);
    const { resolver, still } = await warm(w, w.ask("bank", { subject: WEB.bank }));
    w.web.present(WEB.body, WEB.bank, []);
    expect(brief(await resolver.resolve(w.ask("bank", { subject: WEB.robin })))).toBe("pass");
    expect(await still()).toEqual(both);
  });

  it("keeps an answer in a plain outage of any route", async () => {
    for (const [down, why] of [
      [WEB.body, "down"],
      // Reaching a fetch limit does not stop the use of a key already held (TA-19).
      [WEB.body, "limited"],
      [WEB.root, "down"],
    ] as const) {
      const w = await world(sector(), acceptedRoot());
      const question = w.ask("bank");
      const { resolver, still } = await warm(w, question);
      w.web.outage(down, why);
      expect(brief(await resolver.resolve({ ...question, askAgain: true }))).toBe(
        "indeterminate lookup-failed",
      );
      // An answer of a route after the one that is down waits until that one is back (TA-10).
      expect(await still()).toEqual(down === WEB.body && why === "down" ? waits : both);
      w.web.outage(down, undefined);
      expect(brief(await resolver.resolve(question))).toBe("pass");
      expect(await still()).toEqual(both);
    }
  });

  it("lets a kept path stand again only when a lookup has asked every earlier route", async () => {
    const w = await world(sector(), acceptedRoot());
    const question = w.ask("bank");
    const { resolver, still } = await warm(w, question);
    const again = { ...question, askAgain: true };
    w.web.outage(WEB.body, "down");
    await resolver.resolve(again);
    expect((await still()).saved).toBe(false);
    // A fetch limit says nothing about the route that was down.
    w.web.outage(WEB.body, "limited");
    await resolver.resolve(again);
    expect((await still()).saved).toBe(false);
    w.web.outage(WEB.body, undefined);
    expect(brief(await resolver.resolve(again))).toBe("pass");
    expect(await still()).toEqual(both);
  });

  it.each([
    ["the reply", "bank"],
    ["the reply that names the register", "register"],
  ] as const)("doesn't count an earlier acceptance when %s ends during the lookup", async (_, about) => {
    const w = await world(sector(), acceptedRoot());
    const { resolver, still } = await warm(w, w.ask("bank", { subject: WEB.bank }));
    await w.says("body", about, { expiresAt: later(START, 30) });
    const begin = w.web.begin.bind(w.web);
    vi.spyOn(w.web, "begin").mockImplementationOnce((sender) => {
      const lookup = begin(sender);
      return {
        ...lookup,
        async replies(issuer, party) {
          const replies = await lookup.replies(issuer, party);
          if (issuer === (about === "bank" ? WEB.body : WEB.register)) w.pass(60);
          return replies;
        },
      };
    });
    await resolver.resolve(w.ask("bank", { subject: WEB.robin }));
    expect(w.at).toBe(later(START, 60));
    expect(await still()).toEqual(waits);
  });

  /** Moves the clock when one address has been read, once. */
  const passWhile = (w: TrustWorld, kind: "document" | "replies", of: string, seconds: number) => {
    const begin = w.web.begin.bind(w.web);
    vi.spyOn(w.web, "begin").mockImplementationOnce((sender) => {
      const lookup = begin(sender);
      let done = false;
      const read = <T>(what: string, asked: string, answer: T) => {
        if (!done && what === kind && asked.startsWith(of)) {
          done = true;
          w.pass(seconds);
        }
        return answer;
      };
      return {
        ...lookup,
        document: async (address) => read("document", address, await lookup.document(address)),
        replies: async (issuer, party) =>
          read("replies", issuer, await lookup.replies(issuer, party)),
      };
    });
  };

  it("keeps a path waiting when an earlier route accepts and a later one is never asked", async () => {
    const w = await world(sector(), acceptedRoot());
    const question = w.ask("bank");
    const { resolver, still } = await warm(w, question);
    const again = { ...question, askAgain: true };
    w.web.outage(WEB.body, "down");
    await resolver.resolve(again);
    w.web.outage(WEB.body, undefined);
    await w.says("body", "bank", { expiresAt: later(START, 30) });
    const answer = await resolver.resolve(again);
    expect(brief(answer)).toBe("pass");
    expect(answer.authority.root?.id).toBe(WEB.body);
    expect((await still()).saved).toBe(false);
    w.pass(60);
    expect((await still()).saved).toBe(false);
  });

  it("uses a cached answer again once a lookup for another subject read its route", async () => {
    const w = await world(sector(), acceptedRoot());
    const { resolver, still } = await warm(w, w.ask("bank", { subject: WEB.bank }));
    const other = w.ask("bank", { subject: WEB.robin, askAgain: true });
    w.web.outage(WEB.body, "down");
    await resolver.resolve(other);
    expect(await still()).toEqual(waits);
    w.web.outage(WEB.body, undefined);
    expect(brief(await resolver.resolve(other))).toBe("pass");
    w.web.outage(WEB.body, "limited");
    expect(await still()).toEqual(both);
  });

  it("does not end a kept path on a word that had expired when it was read", async () => {
    const w = await world(sector(), acceptedRoot());
    const { resolver, still } = await warm(w, w.ask("bank", { subject: WEB.bank }));
    await w.says("body", "bank", { status: "withdrawn", expiresAt: later(START, 30) });
    passWhile(w, "replies", WEB.body, 60);
    expect(brief(await resolver.resolve(w.ask("bank", { subject: WEB.robin })))).toBe(
      "indeterminate lookup-failed",
    );
    expect(await still()).toEqual(waits);
    w.web.present(WEB.body, WEB.bank, []);
    await resolver.resolve(w.ask("bank", { subject: WEB.robin, askAgain: true }));
    expect(await still()).toEqual(both);
  });

  it("does not count an earlier route when its document key ends during the lookup", async () => {
    const w = await world(sector(), acceptedRoot());
    const { resolver, still } = await warm(w, w.ask("bank", { subject: WEB.bank }));
    await w.web.publish(WEB.body, [
      { key: w.key("body"), for: "assertionMethod", expiresAt: later(START, 30) },
    ]);
    passWhile(w, "replies", WEB.register, 60);
    await resolver.resolve(w.ask("bank", { subject: WEB.robin }));
    expect(w.at).toBe(later(START, 60));
    expect(await still()).toEqual(waits);
  });

  it("does not count an earlier route when the key that signed its reply ends during the lookup", async () => {
    const w = await world(sector(), acceptedRoot());
    // The register names nobody, and the root names the bank itself.
    w.web.present(WEB.register, WEB.bank, []);
    await w.says("body", "register", { keysUntil: later(START, 30) });
    await w.says("root", "bank");
    const { resolver, still } = await warm(w, w.ask("bank", { subject: WEB.bank }));
    passWhile(w, "replies", WEB.root, 60);
    await resolver.resolve(w.ask("bank", { subject: WEB.robin }));
    expect(await still()).toEqual(waits);
  });

  it.each([
    ["the delegation", "reply"],
    ["the delegate's signing key", "key"],
  ] as const)("holds a path on a later conflict when %s of an earlier route ends during the lookup", async (_, what) => {
    const purposes = [PURPOSE, savings];
    const w = await world(
      sector({ purposes }),
      acceptedRoot(),
      acceptedRoot({
        root: WEB.fourth,
        kind: "register",
        approval: "urn:approval:third",
        purposes,
      }),
    );
    await w.says("body", "register", {
      purposes,
      ...(what === "reply" ? { expiresAt: later(START, 30) } : { keysUntil: later(START, 30) }),
    });
    w.web.present(WEB.register, WEB.bank, []);
    await w.says("root", "bank");
    const question = w.ask("bank");
    const { resolver, still } = await warm(w, question);
    const fourth = [
      w.reply("fourth", "bank", { purposes }),
      w.reply("fourth", "bank", { purposes, keys: [w.key("new")] }),
    ];
    await w.web.reply(WEB.bank, ...fourth);
    if (what === "key") await w.says("register", "bank", { purposes: [savings] });
    passWhile(w, "replies", what === "key" ? WEB.register : WEB.fourth, 60);
    await resolver.resolve(w.ask("bank", { purpose: savings }));
    expect(w.at).toBe(later(START, 60));
    expect(await still()).toEqual(waits);
    w.web.present(WEB.body, WEB.bank, []);
    w.web.present(WEB.body, WEB.register, []);
    expect(brief(await resolver.resolve({ ...question, askAgain: true }))).toBe("pass");
    expect(await still()).toEqual(both);
  });

  it("does not give a live answer when an earlier route could no longer be asked at the end", async () => {
    const w = await world(sector(), acceptedRoot());
    await w.web.publish(WEB.body, [
      { key: w.key("body"), for: "assertionMethod", expiresAt: later(START, 30) },
    ]);
    passWhile(w, "replies", WEB.register, 60);
    const question = w.ask("bank");
    const resolver = w.resolver();
    expect(brief(await resolver.resolve(question))).toBe("indeterminate lookup-failed");
    expect(w.at).toBe(later(START, 60));
    await w.web.publish(WEB.body, [{ key: w.key("body"), for: "assertionMethod" }]);
    expect(brief(await resolver.resolve(question))).toBe("pass");
  });

  it("does not take an expired reply about another purpose for an outage", async () => {
    const w = await world(sector({ purposes: [PURPOSE, savings] }), acceptedRoot());
    const { resolver, still } = await warm(w, w.ask("bank", { subject: WEB.bank }));
    await w.says("body", "bank", {
      purposes: [savings],
      signedAt: later(START, -90),
      expiresAt: START,
    });
    expect(brief(await resolver.resolve(w.ask("bank", { subject: WEB.robin })))).toBe("pass");
    expect(await still()).toEqual(both);
    await w.says("body", "bank", { signedAt: later(START, -90), expiresAt: START });
    await resolver.resolve(w.ask("bank", { subject: WEB.robin, askAgain: true }));
    expect(await still()).toEqual(waits);
  });
});
