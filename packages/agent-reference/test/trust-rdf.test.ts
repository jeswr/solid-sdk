// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-38d)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-38c)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-38b)
// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Codex GPT-6
// biome-ignore-all lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { parseRdfSync } from "@jeswr/fetch-rdf";
import { serialize } from "@jeswr/rdf-serialize";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import ShaclValidator from "rdf-validate-shacl";
import { afterEach, expect, it, vi } from "vitest";
import { digestOf } from "../src/core/canonical.js";
import { generateSigningKey } from "../src/mechanisms/jws.js";
import { signStatement } from "../src/mechanisms/statements.js";
import { TrustStore, type TrustStoreData } from "../src/mechanisms/trust.js";
import { trustDataset, trustFromRdf, trustTurtleGraph } from "../src/model/store/trust.js";
import { AWP } from "../src/profile/vocabulary.js";
import { readTrustFile, writeTrustFile } from "../src/setup.js";
import { readNQuads, writeNQuads } from "../src/wire/store-quads.js";

const owner = "urn:example:owner";
let root: string | undefined;
afterEach(() => {
  if (root) rmSync(root, { recursive: true, force: true });
});

async function trust(): Promise<TrustStoreData> {
  const ownerSigningKey = (await generateSigningKey("EdDSA")).key;
  const keys = await Promise.all(
    (["party", "actor", "issuer"] as const).map(async (role) => {
      const { kid, alg, publicJwk } =
        role === "party" ? ownerSigningKey : (await generateSigningKey("EdDSA")).key;
      return {
        kid,
        alg,
        publicJwk,
        role,
        subject: role === "party" ? owner : "urn:example:" + role,
        ...(role === "actor" && {
          party: owner,
          endpoints: ["mailto:peer@example.test", "https://peer.example.test"],
          note: "Peer",
        }),
      };
    }),
  );
  const { key } = await generateSigningKey("EdDSA");
  const delegation = await signStatement(ownerSigningKey, "awp-record-key+jws", {
    type: "RecordKeyDelegation",
    id: "urn:example:delegation",
    issuer: owner,
    recordKid: key.kid,
    claimTypes: ["test"],
    validFrom: "2026-01-01T00:00:00Z",
    validUntil: "2027-01-01T00:00:00Z",
  });
  return {
    version: 1,
    owner,
    keys,
    recordKeys: [
      {
        identity: owner,
        key: { kid: key.kid, alg: key.alg, publicJwk: key.publicJwk },
        delegation,
        provisionedAt: "2026-01-01T00:00:00Z",
      },
    ],
    controllers: { "urn:example:z": owner, "urn:example:a": owner },
    sourceAuthority: [
      {
        id: "urn:example:r1",
        source: "urn:example:issuer",
        version: "1",
        claimTypes: ["test", "test.*"],
        subjects: "any",
      },
      {
        id: "urn:example:r2",
        source: "urn:example:issuer",
        version: "1",
        claimTypes: ["test"],
        subjects: ["urn:example:b", "urn:example:a"],
        validFrom: "2026-01-01T00:00:00+00:00",
      },
    ],
  };
}

it("round-trips an ordered trust graph and passes it to the original trust verifier", async () => {
  const input = await trust();
  const dataset = trustDataset(input);
  const decoded = trustFromRdf(readNQuads(writeNQuads(dataset)));
  expect(digestOf(decoded)).toBe(digestOf(input));
  expect(Object.keys(decoded.controllers!)).toEqual(Object.keys(input.controllers!));
  const checked = await TrustStore.load(decoded);
  expect(checked.data).toEqual(input);
  expect(checked.resolver("issuer")(input.recordKeys![0]!.key.kid)?.subject).toBe(owner);
  expect(
    checked.recordKeyAllowed(input.recordKeys![0]!.key.kid, "test", "2026-05-01T00:00:00Z"),
  ).toBe(true);
});

it.each([
  "turtle",
  "json",
] as const)("loads legacy %s trust with an undated delegation", async (format) => {
  root = mkdtempSync(join(tmpdir(), "awp-trust-test-"));
  const original = await trust();
  const record = original.recordKeys?.[0];
  if (!record) throw new Error("Missing key delegation fixture");
  const { provisionedAt: _fixtureTime, ...delegation } = record;
  const retirement = "2026-11-13T00:00:00Z";
  const input = {
    ...original,
    keys: original.keys.map((key) =>
      key.role === "party" ? { ...key, validUntil: retirement } : key,
    ),
    recordKeys: [delegation],
  };
  const path = join(root, format === "turtle" ? "trust.ttl" : "trust.json");
  const dated = trustTurtleGraph({ ...input, recordKeys: [record] });
  const legacy =
    format === "turtle"
      ? await serialize(
          [...dated].filter((quad) => quad.predicate.value !== `${AWP}at`),
          {
            format: "text/turtle",
          },
        )
      : JSON.stringify(input);
  writeFileSync(path, legacy);

  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    const stored = await readTrustFile(root);
    expect(stored).toEqual(input);
    expect(warn).toHaveBeenCalledExactlyOnceWith(
      "Trust store contains undated record-key delegations. Their signers are checked at load time.",
    );
    for (const [at, admitted] of [
      ["2026-11-12T00:00:00Z", true],
      [retirement, false],
    ] as const) {
      const loaded = await TrustStore.load(stored, at);
      expect(loaded.resolver("issuer", undefined, at)(record.key.kid) !== undefined).toBe(admitted);
    }
    await writeTrustFile(root, stored);
    expect((await readTrustFile(root)).recordKeys?.[0]?.provisionedAt).toBeDefined();
    expect(warn).toHaveBeenCalledTimes(1);
  } finally {
    warn.mockRestore();
  }
});

it.each([
  "minute precision",
  "non-IRI key subject",
  "lone surrogate",
] as const)("round-trips TrustStore data with %s through Turtle", async (kind) => {
  root = mkdtempSync(join(tmpdir(), "awp-trust-test-"));
  const input = await trust();
  const data: TrustStoreData = {
    ...input,
    keys: input.keys.map((key) =>
      key.role === "actor"
        ? {
            ...key,
            ...(kind === "non-IRI key subject" && { subject: "abc", party: "" }),
            ...(kind === "lone surrogate" && { note: "peer\ud800" }),
          }
        : key,
    ),
    sourceAuthority: input.sourceAuthority.map((rule) =>
      kind === "minute precision" ? { ...rule, validFrom: "2026-01-01T00:00Z" } : rule,
    ),
  };
  const expected = (await TrustStore.load(data)).data;
  await writeTrustFile(root, expected, "turtle");
  const graph = parseRdfSync(readFileSync(join(root, "trust.ttl"), "utf8"));
  const shapes = parseRdfSync(
    readFileSync(new URL("../vocab/answerable-stores.shacl.ttl", import.meta.url), "utf8"),
  );
  expect((await new ShaclValidator(shapes as never).validate(graph as never)).conforms).toBe(true);
  const decoded = await readTrustFile(root);
  expect(decoded).toEqual(expected);
  expect((await TrustStore.load(decoded)).data).toEqual(expected);
});

it("prefers Turtle and refuses malformed Turtle even when JSON is available", async () => {
  root = mkdtempSync(join(tmpdir(), "awp-trust-test-"));
  const input = await trust();
  const json = join(root, "trust.json");
  const turtle = join(root, "trust.ttl");
  const legacy = { ...input, owner: "urn:example:legacy" };
  writeFileSync(json, JSON.stringify(legacy));
  expect(await readTrustFile(root)).toEqual(legacy);
  // New provisioning selects Turtle. Place the JSON back to exercise precedence.
  rmSync(json);
  await writeTrustFile(root, input);
  const bytes = readFileSync(turtle, "utf8");
  writeFileSync(json, JSON.stringify(legacy));
  expect(await readTrustFile(root)).toEqual(input);
  writeFileSync(turtle, bytes.replace(input.keys[0]!.kid, "x".repeat(43)));
  await expect(TrustStore.load(await readTrustFile(root))).rejects.toThrow(/match its JWK/);
  writeFileSync(turtle, "not turtle");
  await expect(readTrustFile(root)).rejects.toThrow(/malformed/);
  writeFileSync(
    turtle,
    bytes + "\n<urn:extra:store> a <https://w3id.org/jeswr/awp#TrustStore> .\n",
  );
  await expect(readTrustFile(root)).rejects.toThrow(/trust store/i);
});

it("refuses duplicate kids, conflicting roles and private fields in the Turtle path", async () => {
  root = mkdtempSync(join(tmpdir(), "awp-trust-test-"));
  const input = await trust();
  const [ownerKey, actorKey, ...keys] = input.keys;
  await writeTrustFile(root, { ...input, keys: [ownerKey!, ownerKey!, actorKey!, ...keys] });
  await expect(TrustStore.load(await readTrustFile(root))).rejects.toThrow(/pinned twice/);
  await writeTrustFile(root, {
    ...input,
    keys: [ownerKey!, { ...actorKey!, subject: owner }, ...keys],
  });
  await expect(TrustStore.load(await readTrustFile(root))).rejects.toThrow(/two roles/);

  await writeTrustFile(root, input);
  const turtle = join(root, "trust.ttl");
  const text = readFileSync(turtle, "utf8");
  const bytes = text.replace(/(a awp:JsonWebKey;)/, '$1\n    awp:d "private-material";');
  expect(bytes).not.toBe(text);
  writeFileSync(turtle, bytes);
  await expect(readTrustFile(root)).rejects.toThrow(/malformed/);
});

it("persists key windows and a block through the Turtle trust file", async () => {
  root = mkdtempSync(join(tmpdir(), "awp-trust-rotation-"));
  const original = await trust();
  const at = "2026-11-13T12:00:00.000Z";
  const keys = original.keys.map((key) =>
    key.role === "actor" ? { ...key, validFrom: "2026-11-01T00:00:00+00:00", validUntil: at } : key,
  );
  const actor = keys.find(({ role }) => role === "actor");
  if (!actor) throw new Error("Missing fixture actor key");
  const input = { ...original, keys, blockedKeys: [{ kid: actor.kid, from: at, note: "lost" }] };
  await writeTrustFile(root, input);
  const stored = await TrustStore.load(await readTrustFile(root));
  expect(stored.data).toEqual(input);
  expect(stored.resolver("actor", undefined, "2026-11-12T00:00:00Z")(actor.kid)).toBeUndefined();
});

it.each([
  { provisionedAt: "2026-11-12T00:00:00.000Z", admitted: true },
  { provisionedAt: "2026-11-13T00:00:00.000Z", admitted: false },
])("keeps delegation admission across restart (provisioned $provisionedAt)", async ({
  provisionedAt,
  admitted,
}) => {
  root = mkdtempSync(join(tmpdir(), "awp-trust-test-"));
  const original = await trust();
  const record = original.recordKeys?.[0];
  const ownerKey = original.keys.find(({ role }) => role === "party");
  if (!record || !ownerKey) throw new Error("Missing key delegation fixture");
  const { provisionedAt: _fixtureTime, ...delegation } = record;
  const retirement = "2026-11-13T00:00:00Z";
  const afterRestart = "2026-11-14T00:00:00Z";
  const input = {
    ...original,
    recordKeys: [delegation],
    keys: original.keys.map((key) => (key === ownerKey ? { ...key, validUntil: retirement } : key)),
  };
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    vi.setSystemTime(new Date(provisionedAt));
    await writeTrustFile(root, input);
  } finally {
    vi.useRealTimers();
  }
  const stored = await readTrustFile(root);
  expect(stored.recordKeys).toEqual([{ ...delegation, provisionedAt }]);
  for (const at of [provisionedAt, afterRestart]) {
    const loaded = await TrustStore.load(stored, at);
    expect(loaded.resolver("issuer", undefined, at)(record.key.kid) !== undefined).toBe(admitted);
  }
  const lost = await TrustStore.load(
    { ...stored, blockedKeys: [{ kid: ownerKey.kid, from: retirement }] },
    afterRestart,
  );
  expect(lost.resolver("issuer", undefined, afterRestart)(record.key.kid)).toBeUndefined();
});
