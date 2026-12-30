// AUTHORED-BY Claude Opus 5.6 (sst-ans.337)
// biome-ignore-all lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { parseRdfSync } from "@jeswr/fetch-rdf";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import ShaclValidator from "rdf-validate-shacl";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { digestBytes } from "../src/core/canonical.js";
import { schedulingMandate } from "../src/mandates.js";
import { type PinnedKey, TrustStore, type TrustStoreData } from "../src/mechanisms/trust.js";
import { testKey } from "../src/reference/keys.js";
import {
  provisionAgent,
  readAgent,
  readRootsFile,
  readTrustFile,
  saveAgent,
  writeRootsFile,
  writeTrustFile,
} from "../src/setup.js";
import { joinTrust, splitTrust, vetoOf, withRoots } from "../src/trust/material.js";
import {
  type OwnListEntry,
  TrustResolver,
  type TrustResolverOptions,
} from "../src/trust/resolver.js";
import { type AcceptedRoot, loadRoots, type RootStoreData } from "../src/trust/roots/entry.js";

const owner = "https://sam.example/profile#me";
const peer = "https://peer.example/agent#id";
const at = "2026-11-13T09:00:00.000Z";
const later = "2026-12-13T09:00:00.000Z";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "awp-trust-material-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const pin = async (label: string, role: PinnedKey["role"], subject: string, more = {}) => {
  const { kid, alg, publicJwk } = await testKey(`material/${label}`);
  return { role, subject, ...more, kid, alg, publicJwk };
};
/** One pin of each kind, two of them a rotation, with every optional part of the old file. */
async function oldFile(): Promise<TrustStoreData> {
  const first = await pin("peer-1", "actor", peer, {
    party: "https://peer.example/",
    note: "Peer",
    validUntil: at,
  });
  const lost = await pin("lost", "issuer", "https://register.example/");
  return {
    version: 1,
    owner,
    keys: [
      await pin("owner", "party", owner),
      first,
      await pin("peer-2", "actor", peer, { party: "https://peer.example/", validFrom: at }),
      lost,
    ],
    sourceAuthority: [
      {
        id: "urn:example:rule",
        version: "1",
        source: "https://register.example/",
        claimTypes: ["mortgage.*"],
        subjects: "any",
      },
    ],
    controllers: { [peer]: "https://peer.example/" },
    recordKeys: [],
    blockedKeys: [{ kid: lost.kid, from: at, note: "lost" }],
  };
}
const root = (more: Partial<AcceptedRoot> = {}): AcceptedRoot => ({
  root: "https://register.example/",
  kind: "register",
  purposes: ["urn:purpose:residential"],
  claimTypes: ["mortgage.product"],
  actions: [],
  expiresAt: later,
  addedBy: owner,
  addedAt: at,
  approval: "urn:example:approval:1",
  ...more,
});
const roots = (...entries: AcceptedRoot[]): RootStoreData => ({
  version: 1,
  principal: owner,
  roots: entries,
});
const read = (file: string) => readFileSync(join(dir, file), "utf8");

describe("the old trust file in separate parts", () => {
  it("joins to the same data in the same order, with and without the optional parts", async () => {
    const full = (await TrustStore.load(await oldFile())).data;
    const { version, owner, keys, sourceAuthority } = full;
    for (const data of [full, { version, owner, keys, sourceAuthority }]) {
      const trust = await TrustStore.load(data);
      expect(JSON.stringify(joinTrust(trust.material))).toBe(JSON.stringify(trust.data));
    }
  });

  it("writes the same bytes as before, in Turtle and in the old JSON", async () => {
    const data = await oldFile();
    await writeTrustFile(dir, data);
    const turtle = read("trust.ttl");
    // Taken from the version before the split.
    expect(digestBytes(turtle)).toBe(
      "sha-256:57382f690bef54a22706b890249d6b3cf5d236cfd890de3c09f3c2021ec5b224",
    );
    const material = splitTrust(await readTrustFile(dir));
    await writeTrustFile(dir, joinTrust(material));
    expect(read("trust.ttl")).toBe(turtle);

    rmSync(join(dir, "trust.ttl"));
    const json = JSON.stringify(data, null, 2);
    writeFileSync(join(dir, "trust.json"), json);
    await writeTrustFile(dir, joinTrust(splitTrust(await readTrustFile(dir))));
    expect(read("trust.json")).toBe(json);
    expect(existsSync(join(dir, "trust.ttl"))).toBe(false);
  });

  it("puts every pin with the local keys and none with the roots", async () => {
    const data = await oldFile();
    const { material } = await TrustStore.load(data);
    expect(material.localKeys).toEqual(data.keys);
    expect(material.roots).toEqual([]);
    expect(material.policy.blockedKeys).toEqual(data.blockedKeys);
    expect(material.policy.sourceAuthority).toEqual(data.sourceAuthority);
  });

  it("judges a rotated key by the time an item was received", async () => {
    const data = await oldFile();
    const [, before, after] = data.keys as [PinnedKey, PinnedKey, PinnedKey];
    const trust = (await TrustStore.load(data)).withReceipts((digest) =>
      digest === "early" ? "2026-11-13T08:59:59.999Z" : undefined,
    );
    for (const [digest, current, ended] of [
      ["early", before, after],
      ["new", after, before],
    ] as const) {
      const time = trust.receiptTime(digest, at);
      expect(trust.resolver("actor", undefined, time)(current.kid)?.subject).toBe(peer);
      expect(trust.resolver("actor", undefined, time)(ended.kid)).toBeUndefined();
    }
    expect(trust.material.evidence.receivedAt?.("early")).toBe("2026-11-13T08:59:59.999Z");
  });

  it("applies the blocks of keys and parties", async () => {
    const data = await oldFile();
    const [, , , lost] = data.keys as PinnedKey[] as [PinnedKey, PinnedKey, PinnedKey, PinnedKey];
    const blocked = { party: peer, tasks: [], block: true, expiresAt: later };
    const { policy } = splitTrust(data, [{ party: owner, tasks: ["urn:task"] }, blocked]);
    expect(vetoOf(policy, { kid: lost.kid }, at)).toEqual(data.blockedKeys?.[0]);
    expect(vetoOf(policy, { parties: [owner, peer] }, at)).toBe(blocked);
    expect(vetoOf(policy, { parties: [peer] }, later)).toBeUndefined();
    expect(vetoOf(policy, { parties: [owner], kid: "another" }, at)).toBeUndefined();
    expect((await TrustStore.load(data)).resolver("issuer")(lost.kid)).toBeUndefined();
  });
});

describe("a host that replaces a part of the data while it runs", () => {
  /** The running store, a view with receipts made before the change, and one made after it. */
  const running = async (change: (data: Writable<TrustStoreData>) => void) => {
    const trust = await TrustStore.load({ ...(await oldFile()), blockedKeys: [] });
    const receipts = () => undefined;
    const before = trust.withReceipts(receipts);
    change(trust.data as Writable<TrustStoreData>);
    return [trust, before, trust.withReceipts(receipts)] as const;
  };
  type Writable<T> = { -readonly [K in keyof T]: T[K] };

  it("applies a new block of a key, and a lifted one", async () => {
    const { kid } = await pin("peer-2", "actor", peer);
    const block = [{ kid, from: at }];
    for (const trust of await running((data) => {
      data.blockedKeys = block;
    })) {
      expect(trust.resolver("actor", undefined, at)(kid)).toBeUndefined();
      expect(trust.keyBlocked(kid)).toBe(true);
      expect(trust.allowsKeyAt(kid, at)).toBe(false);
      expect(trust.keysFor(peer, "actor", at)).toEqual([]);
      expect(trust.material.policy.blockedKeys).toBe(block);
      delete (trust.data as Writable<TrustStoreData>).blockedKeys;
      expect(trust.keyBlocked(kid)).toBe(false);
      (trust.data as Writable<TrustStoreData>).blockedKeys = block;
    }
  });

  it("applies a new block of a party", async () => {
    const trust = await TrustStore.load(await oldFile());
    const options: { ownList: OwnListEntry[] } & TrustResolverOptions = {
      principal: "Sam",
      trust,
      ownList: [],
      name: (value) => value ?? "",
    };
    const resolver = new TrustResolver(options);
    const question = { party: peer, at, question: "May this party be relied on?" };
    expect(resolver.resolveBlock(question)).toBeUndefined();
    options.ownList = [{ party: peer, tasks: [], block: true }];
    expect(resolver.resolveBlock(question)?.outcome).toBe("blocked");
  });

  it("applies new source rules", async () => {
    const question = {
      evaluator: owner,
      source: "https://register.example/",
      claimType: "mortgage.product",
      at,
    };
    expect((await TrustStore.load(await oldFile())).assessSource(question).outcome).toBe(
      "accepted",
    );
    for (const trust of await running((data) => {
      data.sourceAuthority = [];
    })) {
      expect(trust.assessSource(question)).toMatchObject({
        outcome: "not-accepted",
        reason: "no rule recognises this source",
      });
      expect(trust.material.policy.sourceAuthority).toEqual([]);
    }
  });

  it("applies new keys", async () => {
    const added = await pin("added", "actor", peer);
    const [trust, before, after] = await running((data) => {
      data.keys = [added];
    });
    for (const store of [trust, before, after]) expect(store.material.localKeys).toEqual([added]);
    // A view takes the new keys up. A store in use has not checked them, so it does not.
    expect(after.keysFor(peer, "actor", at)).toEqual([added]);
    for (const store of [trust, before]) expect(store.keysFor(peer, "actor", at)).toEqual([]);
  });

  it("shows new record keys and keeps its receipts", async () => {
    const { kid, alg, publicJwk } = await testKey("material/record");
    const recordKeys = [
      { identity: owner, key: { kid, alg, publicJwk }, delegation: "a.b.c", provisionedAt: at },
    ];
    const [trust, before, after] = await running((data) => {
      data.recordKeys = recordKeys;
    });
    for (const store of [trust, before, after])
      expect(store.material.evidence.recordKeys).toBe(recordKeys);
    expect(trust.material.evidence.receivedAt).toBeUndefined();
    for (const store of [before, after])
      expect(store.material.evidence.receivedAt).toBeInstanceOf(Function);
  });
});

describe("the trust roots", () => {
  const all = roots(
    root({ onlyKey: "A".repeat(43) }),
    root({
      root: peer,
      kind: "direct-party",
      claimTypes: [],
      actions: ["urn:action:a", "urn:action:b"],
    }),
    root({ root: "did:web:party.example", expiresAt: "2026-11-13T12:00+01:00" }),
  );

  it("keeps them in a file of their own that matches its shapes", async () => {
    await writeTrustFile(dir, await oldFile());
    const trust = read("trust.ttl");
    expect(await readRootsFile(dir, owner)).toEqual(roots());
    await writeRootsFile(dir, all);
    expect(await readRootsFile(dir, owner)).toEqual(all);
    expect(read("trust.ttl")).toBe(trust);
    const shapes = parseRdfSync(
      readFileSync(new URL("../vocab/answerable-stores.shacl.ttl", import.meta.url), "utf8"),
    );
    const graph = parseRdfSync(read("trust-roots.ttl"));
    expect((await new ShaclValidator(shapes as never).validate(graph as never)).conforms).toBe(
      true,
    );
  });

  it("does not replace the file with one that could not be read again", async () => {
    await writeRootsFile(dir, all);
    const kept = read("trust-roots.ttl");
    const claimTypes = Array.from({ length: 64 }, (_, n) => `claim.${n}`);
    const many = Array.from({ length: 700 }, (_, n) =>
      root({ root: `https://register-${n}.example/`, claimTypes }),
    );
    expect(loadRoots(roots(...many), owner).roots).toHaveLength(700);
    await expect(writeRootsFile(dir, roots(...many))).rejects.toThrow(/too many to be read again/);
    expect(read("trust-roots.ttl")).toBe(kept);
    expect(readdirSync(dir)).toEqual(["trust-roots.ttl"]);
  });

  it("joins them to the trust of the same principal only, and keeps them out of the old file", async () => {
    const { data, material } = await TrustStore.load(await oldFile());
    const both = withRoots(material, all);
    expect(both.roots).toEqual(all.roots);
    expect(both.localKeys).toBe(material.localKeys);
    expect(joinTrust(both)).toEqual(data);
    expect(() => withRoots(material, { ...all, principal: peer })).toThrow(/another principal/);
  });

  it("does not change what a hosted agent reads", async () => {
    const agent = await provisionAgent({
      identity: { name: "sam", party: owner, actor: "https://sam.example/agent#id" },
      now: new Date(at),
      mandate: schedulingMandate([]),
      representationOperations: [],
    });
    await saveAgent(dir, agent, []);
    const before = await readAgent(dir, "sam");
    await writeRootsFile(before.dir, all);
    expect(await readAgent(dir, "sam")).toEqual(before);
  });
});

describe("what tries to become a trust root", () => {
  it("leaves the note and the subject of a pin as they are", async () => {
    const data = await oldFile();
    const note = JSON.stringify(root());
    const keys = data.keys.map((key) => ({ ...key, note }));
    await writeTrustFile(dir, { ...data, keys });
    const { material } = await TrustStore.load(await readTrustFile(dir));
    expect(material.roots).toEqual([]);
    expect(material.localKeys.map((key) => key.note)).toEqual(keys.map(() => note));
  });

  it("refuses an old file that carries a root", async () => {
    const data = await oldFile();
    writeFileSync(join(dir, "trust.json"), JSON.stringify({ ...data, roots: [root()] }));
    await expect(readTrustFile(dir).then((stored) => TrustStore.load(stored))).rejects.toThrow(
      /unrecognized/i,
    );
    const [key, ...others] = data.keys;
    await expect(
      TrustStore.load({ ...data, keys: [{ ...key, kind: "register" }, ...others] }),
    ).rejects.toThrow(/unrecognized/i);

    await writeRootsFile(dir, roots(root()));
    await writeTrustFile(dir, data, "turtle");
    writeFileSync(join(dir, "trust.ttl"), read("trust.ttl") + read("trust-roots.ttl"));
    await expect(readTrustFile(dir)).rejects.toThrow(/malformed/);
  });

  it("refuses a root file with two principals, or with anything else in it", async () => {
    await writeRootsFile(dir, { ...roots(root()), principal: peer });
    const other = read("trust-roots.ttl");
    await expect(readRootsFile(dir, owner)).rejects.toThrow(/another principal/);
    await writeRootsFile(dir, roots(root()));
    const own = read("trust-roots.ttl");
    const store = `<urn:awp:trust-roots:${encodeURIComponent(owner)}>`;
    expect(own).toContain(encodeURIComponent(owner));
    await writeTrustFile(dir, await oldFile());
    for (const text of [
      own + other,
      `${own}\n${store} awp:rootPrincipal <${peer}> .`,
      own + read("trust.ttl"),
      `${own}\n${store} awp:pinnedKey <urn:example:key> .`,
      own.replace(encodeURIComponent(owner), encodeURIComponent(peer)),
      "not turtle",
    ]) {
      expect(text).not.toBe(own);
      writeFileSync(join(dir, "trust-roots.ttl"), text);
      await expect(readRootsFile(dir, owner)).rejects.toThrow(/malformed/);
    }
  });

  const { purposes: _p, ...noPurposes } = root();
  const { expiresAt: _e, ...noExpiry } = root();
  const { approval: _a, ...noApproval } = root();
  it.each<[string, object]>([
    ["with no purposes", noPurposes],
    ["for an empty list of purposes", root({ purposes: [] })],
    ["for no kind of claim or action", root({ claimTypes: [] })],
    ["for every kind of claim", root({ claimTypes: ["*"] })],
    ["for a pattern of claims", root({ claimTypes: ["mortgage.*"] })],
    ["with no expiry", noExpiry],
    ["with an expiry that is not a time", root({ expiresAt: "never" })],
    ["that ended when it was added", root({ expiresAt: at })],
    ["without the approval it rests on", noApproval],
    ["with a key of its own", { ...root(), publicJwk: { kty: "OKP" } }],
    ["with a key that is not a thumbprint", root({ onlyKey: "any" })],
    ["at an address without protection", root({ root: "http://register.example/" })],
    ["at an address with a user name", root({ root: "https://a@register.example/" })],
    ["at an address in another spelling", root({ root: "https://REGISTER.example/" })],
    ["at a DID with no name", root({ root: "did:web:" })],
    ["at a DID that ends in an empty part", root({ root: "did:web:party.example:" })],
    ["at a DID with no method", root({ root: "did::party" })],
    ["at a DID with a method in capitals", root({ root: "did:WEB:party.example" })],
    ["at a DID prefix", root({ root: "did:web" })],
    ["at a key inside a DID", root({ root: "did:web:party.example#key-1" })],
    ["at a local file", root({ root: "file:///etc/passwd" })],
    ["of another kind", { ...root(), kind: "pin" }],
  ])("refuses a root %s", (_, entry) => {
    expect(() => loadRoots(roots(entry as AcceptedRoot), owner)).toThrow();
    // Control: the same store with the entry as it should be.
    expect(loadRoots(roots(root()), owner).roots).toHaveLength(1);
  });
});
