// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-09-c)
// AUTHORED-BY Claude Opus 5.5 (L1 train 1: Node-release-independent oracle)
import { expect, it, vi } from "vitest";
import * as browser from "../../src/platform/browser.js";
import * as node from "../../src/platform/index.js";

const samples = 2_000;
const encodings = ["utf8", "hex", "base64", "base64url"] as const;
const unsupported = "not supported in the browser platform";

function seeded(seed: number) {
  let state = seed;
  return (size: number) => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) % size;
  };
}

const random = seeded(0x4c326dc1);
const cases = Array.from({ length: samples }, () => {
  const bytes = Uint8Array.from({ length: random(129) }, () => random(256));
  const hostile = Array.from({ length: random(129) }, () => {
    const alphabet = "0123456789abcdefXYZ+/=_- \t\n\r!?";
    const code = alphabet.charCodeAt(random(alphabet.length));
    return String.fromCharCode(random(3) ? code : code + random(256) * 256);
  }).join("");
  const unicode = Array.from({ length: random(65) }, () => String.fromCharCode(random(65536))).join(
    "",
  );
  return { bytes, hostile, unicode };
});

// Node's decoding of a UTF-16 unit above 0xff in hex and base64 text differs between Node 24
// releases, and CI resolves "24" to either: 24.22.3 decodes the unit's low byte, 24.24.0 treats
// the unit as a character outside the alphabet (hex stops, base64 skips it). The shim follows
// 24.24.0. The oracle gets the text with each such unit spelled as what 24.24.0 makes of it,
// which every release decodes the same way.
function oracleText(input: string, encoding: (typeof encodings)[number]) {
  if (encoding === "utf8") return input;
  return input.replace(/[\u0100-\uffff]/g, encoding === "hex" ? "!" : "");
}

function bytesOf(bytes: Uint8Array) {
  return node.Buffer.from(bytes).toString("hex");
}

it("has the same platform exports and fails closed at Node-only entry points", () => {
  expect(Object.keys(browser).sort()).toEqual(Object.keys(node).sort());
  const nodeOnly = [
    "appendFileSync",
    "basename",
    "dirname",
    "join",
    "chmodSync",
    "closeSync",
    "existsSync",
    "fileURLToPath",
    "fstatSync",
    "fsyncSync",
    "hostname",
    "linkSync",
    "lstatSync",
    "mkdirSync",
    "open",
    "openSync",
    "pathToFileURL",
    "readFileSync",
    "readdirSync",
    "readSync",
    "registerHooks",
    "renameSync",
    "resolve",
    "rmSync",
    "spawnSync",
    "unlinkSync",
    "writeFileSync",
    "writeSync",
  ] as const;
  for (const name of nodeOnly) {
    // biome-ignore lint/performance/noDynamicNamespaceImportAccess: verify every shim export
    expect(() => browser[name](), name).toThrowError("not available in a browser");
  }
  expect(browser.createServer).toThrowError("Direct HTTP listening is not available in a browser");
  expect(browser.process).toStrictEqual({ env: {}, pid: 0 });
  expect(browser.sep).toBe(node.sep);
  expect(() => browser.Buffer.compare(new Uint8Array(), new Uint8Array())).toThrowError(
    new TypeError(unsupported),
  );
});

it("matches Node's Buffer text encodings on valid, malformed and seeded inputs", () => {
  const text = [
    "",
    "\uFEFFBOM",
    "\ud800A\udfff",
    "💳",
    "f",
    "f0fa1",
    "11a!22",
    "ff\u0141B",
    "QQ",
    "QQ=",
    "QQ==",
    "_+/-",
    "A A\nA\tA\rA",
    "A?A\u0000A",
    "QQ=Q",
    "QQ\u013dQQ",
  ];
  for (const { bytes, hostile, unicode } of cases) {
    text.push(hostile, unicode);
    const source = node.Buffer.from(bytes);
    for (const encoding of encodings) text.push(source.toString(encoding));
  }
  for (const encoding of encodings) {
    for (const input of text) {
      expect(bytesOf(browser.Buffer.from(input, encoding))).toBe(
        bytesOf(node.Buffer.from(oracleText(input, encoding), encoding)),
      );
      expect(browser.Buffer.byteLength(input, encoding)).toBe(
        node.Buffer.byteLength(input, encoding),
      );
    }
  }
  const fixedBytes = [
    [],
    [0xef, 0xbb, 0xbf],
    [0xef, 0xbb, 0xbf, 0x61],
    [0xc0, 0xaf],
    [0xed, 0xa0, 0x80],
    [0xf4, 0x90, 0x80, 0x80],
    [0xe2, 0x82],
    [0xf0, 0x90, 0x80, 0x30],
  ].map((value) => Uint8Array.from(value));
  for (const bytes of [...fixedBytes, ...cases.map((row) => row.bytes)]) {
    const actual = browser.Buffer.from(bytes);
    const expected = node.Buffer.from(bytes);
    for (const [index, encoding] of encodings.entries()) {
      expect(actual.toString(encoding)).toBe(expected.toString(encoding));
      expect(actual.toString(encoding, index - 1, bytes.length - index)).toBe(
        expected.toString(encoding, index - 1, bytes.length - index),
      );
    }
    expect(actual.toString()).toBe(expected.toString());
  }
});

it("matches Node's Buffer byte construction, sizes, comparisons and shared views", () => {
  for (const [index, { bytes }] of cases.entries()) {
    const original = Uint8Array.from(bytes);
    const actual = browser.Buffer.from(original);
    const expected = node.Buffer.from(original);
    expect(browser.Buffer.isBuffer(actual)).toBe(node.Buffer.isBuffer(expected));
    expect(browser.Buffer.isBuffer(original)).toBe(node.Buffer.isBuffer(original));
    expect(browser.Buffer.isBuffer(node.Buffer.from(original))).toBe(false);
    expect(bytesOf(actual)).toBe(bytesOf(expected));
    expect(bytesOf(browser.Buffer.from([...original, -1, 258, 1.5]))).toBe(
      bytesOf(node.Buffer.from([...original, -1, 258, 1.5])),
    );
    expect(browser.Buffer.byteLength(original)).toBe(node.Buffer.byteLength(original));
    expect(browser.Buffer.byteLength(original.buffer)).toBe(
      node.Buffer.byteLength(original.buffer),
    );
    original.fill(0);
    expect(bytesOf(actual)).toBe(bytesOf(expected));
    const backing = Uint8Array.from(bytes);
    const actualView = browser.Buffer.from(backing.buffer, 1 % (bytes.length + 1));
    const expectedView = node.Buffer.from(backing.buffer, 1 % (bytes.length + 1));
    backing.fill(0x2a);
    expect(bytesOf(actualView)).toBe(bytesOf(expectedView));

    const length = index % 71;
    const fill = index % 2 ? 0xa5 : "ab💳";
    expect(bytesOf(browser.Buffer.alloc(length, fill))).toBe(
      bytesOf(node.Buffer.alloc(length, fill)),
    );
    expect(bytesOf(browser.Buffer.alloc(length))).toBe(bytesOf(node.Buffer.alloc(length)));
    const unsafe = browser.Buffer.allocUnsafe(length);
    expect(unsafe.length).toBe(node.Buffer.allocUnsafe(length).length);
    expect(browser.Buffer.isBuffer(unsafe)).toBe(true);
    expect(bytesOf(browser.Buffer.concat([actual, bytes]))).toBe(
      bytesOf(node.Buffer.concat([expected, bytes])),
    );
    expect(bytesOf(browser.Buffer.concat([actual, bytes], length))).toBe(
      bytesOf(node.Buffer.concat([expected, bytes], length)),
    );
    expect(actual.equals(bytes)).toBe(expected.equals(bytes));
    const altered = Uint8Array.from(bytes);
    if (altered.length) {
      const offset = length % altered.length;
      altered[offset] = Number(altered[offset]) ^ 0xff;
    }
    expect(actual.equals(altered)).toBe(expected.equals(altered));

    const start = (index % 71) - 35;
    for (const method of ["slice", "subarray"] as const) {
      const view = actual[method](start, -1);
      const oracle = expected[method](start, -1);
      expect(browser.Buffer.isBuffer(view)).toBe(true);
      expect(bytesOf(view)).toBe(bytesOf(oracle));
      view.fill(0x7e);
      oracle.fill(0x7e);
      expect(bytesOf(actual)).toBe(bytesOf(expected));
    }
  }
  expect(bytesOf(browser.Buffer.concat([], 4))).toBe(bytesOf(node.Buffer.concat([], 4)));
  const actual = browser.Buffer.from("encoding");
  expect(() => browser.Buffer.from("a", "ascii" as "utf8")).toThrowError(
    new TypeError(unsupported),
  );
  expect(() => actual.toString("ascii" as "utf8")).toThrowError(new TypeError(unsupported));
});

it("treats a UTF-16 unit above 0xff as outside the hex and base64 alphabets", () => {
  expect(bytesOf(browser.Buffer.from("ff\u0141B", "hex"))).toBe("ff");
  expect(bytesOf(browser.Buffer.from("\u0141fab", "hex"))).toBe("");
  expect(bytesOf(browser.Buffer.from("QQ\u0141QQ", "base64"))).toBe("410410");
  expect(bytesOf(browser.Buffer.from("QQ\u013dQQ", "base64url"))).toBe("410410");
});

it("matches SHA-256 and HMAC across seeded encodings and chunk boundaries", () => {
  function compare(input: string, bytes: Uint8Array, key: string | Uint8Array) {
    for (const encoding of encodings) {
      for (const output of [undefined, "hex", "base64", "base64url"] as const) {
        const pairs = [
          [browser.createHash("sha256"), node.createHash("sha256")],
          [browser.createHmac("sha256", key), node.createHmac("sha256", key)],
        ] as const;
        for (const [actual, oracle] of pairs) {
          if (encoding === "hex" && input.length % 2) {
            expect(() => oracle.update(input, encoding)).toThrow(TypeError);
            expect(() => actual.update(input, encoding)).toThrow(TypeError);
            continue;
          }
          expect(actual.update(input, encoding)).toBe(actual);
          oracle.update(oracleText(input, encoding), encoding);
          actual.update(bytes);
          // Node ignores inputEncoding on byte input, including this engine call shape.
          oracle.update(bytes);
          if (output) expect(actual.digest(output)).toBe(oracle.digest(output));
          else expect(bytesOf(actual.digest())).toBe(bytesOf(oracle.digest()));
        }
      }
    }
  }
  compare("", new Uint8Array(), "");
  compare("abc", Uint8Array.of(0xff), Uint8Array.of(1, 2, 3));
  for (const [index, { bytes, hostile, unicode }] of cases.entries()) {
    compare(index % 2 ? hostile : unicode, bytes, index % 2 ? unicode : bytes);
  }
  expect(() => browser.createHash("sha512")).toThrowError(new TypeError(unsupported));
  expect(() => browser.createHmac("sha512", "")).toThrowError(new TypeError(unsupported));
  const actual = browser.createHash("sha256").update("abc");
  const oracle = node.createHash("sha256").update("abc");
  expect(actual.digest("hex")).toBe(oracle.digest("hex"));
  expect(() => actual.digest()).toThrow();
  expect(() => actual.update("abc")).toThrow();
  const hmac = browser.createHmac("sha256", "key").update("abc");
  const nodeHmac = node.createHmac("sha256", "key").update("abc");
  expect(hmac.digest("hex")).toBe(nodeHmac.digest("hex"));
  expect(hmac.digest("hex")).toBe(nodeHmac.digest("hex"));
  expect(() => hmac.update("abc")).toThrow();
});

it("matches timing-safe comparisons, rejecting unequal lengths", () => {
  for (const { bytes } of cases) {
    const other = Uint8Array.from(bytes);
    expect(browser.timingSafeEqual(bytes, other)).toBe(node.timingSafeEqual(bytes, other));
    if (other.length) other[other.length - 1] = Number(other.at(-1)) ^ 0x80;
    expect(browser.timingSafeEqual(bytes, other)).toBe(node.timingSafeEqual(bytes, other));
    const longer = new Uint8Array(bytes.length + 1);
    expect(() => node.timingSafeEqual(bytes, longer)).toThrow(RangeError);
    expect(() => browser.timingSafeEqual(bytes, longer)).toThrow(RangeError);
  }
});

it("has Node's random byte and UUID result shapes and delegates to browser crypto", () => {
  const randomByteCall = vi.spyOn(crypto, "getRandomValues");
  const uuidCall = vi.spyOn(crypto, "randomUUID");
  try {
    let expectedFills = 0;
    for (const [index, { bytes }] of cases.entries()) {
      const length = index === 0 ? 0 : index === 1 ? 65537 : bytes.length;
      expectedFills += Math.ceil(length / 65536);
      const result = browser.randomBytes(length);
      expect(browser.Buffer.isBuffer(result)).toBe(true);
      expect(result.length).toBe(node.randomBytes(length).length);
      expect(browser.randomUUID()).toMatch(
        /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/,
      );
      expect(node.randomUUID()).toHaveLength(36);
    }
    expect(randomByteCall).toHaveBeenCalledTimes(expectedFills);
    expect(uuidCall).toHaveBeenCalledTimes(samples);
    expect(() => browser.randomBytes(-1)).toThrow(RangeError);
    randomByteCall.mockImplementation((view) => {
      if (view instanceof Uint8Array) view.fill(0xa5);
      return view;
    });
    expect(bytesOf(browser.randomBytes(65537))).toBe(bytesOf(node.Buffer.alloc(65537, 0xa5)));
  } finally {
    randomByteCall.mockRestore();
    uuidCall.mockRestore();
  }
});

it("matches Node's Ed25519 JWK, SPKI and signatures on seeded keys and messages", () => {
  const prefix = node.Buffer.from("302e020100300506032b657004220420", "hex");
  const keyBytes = seeded(0x1f2e3d4c);
  for (const { bytes } of [{ bytes: new Uint8Array() }, ...cases]) {
    const seed = Uint8Array.from({ length: 32 }, () => keyBytes(256));
    const input = {
      key: node.Buffer.concat([prefix, seed]),
      format: "der",
      type: "pkcs8",
    } as const;
    const privateNode = node.createPrivateKey(input);
    const privateBrowser = browser.createPrivateKey(input);
    expect(privateBrowser.export({ format: "jwk" })).toStrictEqual(
      privateNode.export({ format: "jwk" }),
    );
    const publicNode = node.createPublicKey(privateNode);
    const publicBrowser = browser.createPublicKey(privateBrowser);
    const spki = { format: "der", type: "spki" } as const;
    expect(publicBrowser.export({ format: "jwk" })).toStrictEqual(
      publicNode.export({ format: "jwk" }),
    );
    expect(bytesOf(publicBrowser.export(spki))).toBe(bytesOf(publicNode.export(spki)));
    expect(bytesOf(browser.sign(null, browser.Buffer.from(bytes), privateBrowser))).toBe(
      bytesOf(node.sign(null, bytes, privateNode)),
    );
  }
});

it("rejects unsupported Ed25519 key inputs, signing algorithms and export forms", () => {
  const pkcs8 = { format: "der", type: "pkcs8" } as const;
  const input = {
    ...pkcs8,
    key: node.Buffer.from(`302e020100300506032b657004220420${"00".repeat(32)}`, "hex"),
  };
  const privateKey = browser.createPrivateKey(input);
  const publicKey = browser.createPublicKey(privateKey);
  const error = new TypeError(unsupported);
  const x25519 = node.Buffer.from(input.key);
  x25519[11] = 0x6e;
  expect(() => browser.createPrivateKey({ ...pkcs8, key: input.key.subarray(0, -1) })).toThrowError(
    error,
  );
  expect(() => browser.createPrivateKey({ ...pkcs8, key: x25519 })).toThrowError(error);
  expect(() => browser.createPublicKey(node.createPrivateKey(input))).toThrowError(error);
  expect(() => browser.createPublicKey(publicKey)).toThrowError(error);
  expect(() => browser.sign(null, new Uint8Array(), publicKey)).toThrowError(error);
  expect(() =>
    Reflect.apply(browser.sign, undefined, ["sha256", new Uint8Array(), privateKey]),
  ).toThrowError(error);
  expect(() => Reflect.apply(browser.sign, undefined, [null, "message", privateKey])).toThrowError(
    error,
  );
  for (const options of [
    { format: "pem", type: "spki" },
    { format: "der", type: "pkcs8" },
  ]) {
    expect(() => Reflect.apply(publicKey.export, publicKey, [options])).toThrowError(error);
  }
});

it("round-trips Node and browser gzip, rejecting corrupt or oversized data", () => {
  for (const { bytes } of cases) {
    const browserGzip = browser.gzipSync(bytes);
    const nodeGzip = node.gzipSync(bytes);
    expect(browser.Buffer.isBuffer(browserGzip)).toBe(true);
    expect(bytesOf(node.gunzipSync(browserGzip))).toBe(bytesOf(bytes));
    expect(
      bytesOf(browser.gunzipSync(nodeGzip, { maxOutputLength: Math.max(1, bytes.length) })),
    ).toBe(bytesOf(bytes));
    const badCrc = node.Buffer.from(nodeGzip);
    badCrc[badCrc.length - 8] = Number(badCrc.at(-8)) ^ 0x40;
    expect(() => browser.gunzipSync(badCrc)).toThrow();
    expect(() => browser.gunzipSync(nodeGzip.subarray(0, -1))).toThrow();
  }
  const bytes = node.Buffer.alloc(200_000, 0xa5);
  const gzip = node.gzipSync(bytes);
  expect((Number(gzip[10]) >>> 1) & 3).toBe(2);
  expect(node.Buffer.from(browser.gunzipSync(gzip, { maxOutputLength: bytes.length }))).toEqual(
    bytes,
  );
  expect(() => browser.gunzipSync(gzip, { maxOutputLength: bytes.length - 1 })).toThrow();
  const dishonestSize = node.Buffer.from(gzip);
  dishonestSize.writeUInt32LE(10, dishonestSize.length - 4);
  expect(() => browser.gunzipSync(dishonestSize, { maxOutputLength: 10 })).toThrow();
  const hugeSize = node.Buffer.from(node.gzipSync("small"));
  hugeSize.writeUInt32LE(0xffffffff, hugeSize.length - 4);
  expect(() => browser.gunzipSync(hugeSize)).toThrow();
  const concatenated = node.Buffer.concat([node.gzipSync("one"), node.gzipSync("two")]);
  expect(browser.gunzipSync(concatenated).toString()).toBe(
    node.gunzipSync(concatenated).toString(),
  );
  expect(() => browser.gunzipSync(concatenated, { maxOutputLength: 5 })).toThrow();
  const badHeader = node.Buffer.from(gzip);
  badHeader[2] = 0;
  expect(() => browser.gunzipSync(badHeader)).toThrow();
  for (let end = 0; end < gzip.length; end++) {
    expect(() => node.gunzipSync(gzip.subarray(0, end))).toThrow();
    expect(() => browser.gunzipSync(gzip.subarray(0, end))).toThrow();
  }
});

it("checks stored-block lengths and accepts Node's zero-padded gzip members", () => {
  const stored = node.gzipSync("stored member", { level: 0 });
  const invalid = node.Buffer.from(stored);
  // The stored block's NLEN field must be the one's complement of its length.
  invalid[13] = Number(invalid[13]) ^ 1;
  expect(() => node.gunzipSync(invalid)).toThrow();
  expect(() => browser.gunzipSync(invalid)).toThrow();
  const padded = node.Buffer.concat([stored, node.Buffer.alloc(13)]);
  expect(browser.gunzipSync(padded).toString()).toBe(node.gunzipSync(padded).toString());
});

it("matches deep equality throughout the engine's value domain", () => {
  const sparse = Array<unknown>(2);
  sparse[1] = 1;
  const fixed = [
    [undefined, null],
    [NaN, NaN],
    [-0, 0],
    [sparse, [undefined, 1]],
    [{ x: undefined }, {}],
    [new Uint8Array([1]), [1]],
    [Object.create(null), {}],
    [
      { a: { x: 1 }, b: {} },
      { b: {}, a: { x: 1 } },
    ],
  ];
  function compare(a: unknown, b: unknown) {
    expect(browser.isDeepStrictEqual(a, b)).toBe(node.isDeepStrictEqual(a, b));
  }
  for (const [a, b] of fixed) compare(a, b);
  for (const [index, { bytes, unicode }] of cases.entries()) {
    const a = { bytes, unicode, list: [undefined, { number: index, bool: false }] };
    const reordered = {
      list: [undefined, { bool: false, number: index }],
      unicode,
      bytes: bytes.slice(),
    };
    compare(a, reordered);
    compare(a, { ...reordered, unicode: `${unicode}x` });
    compare(a, { ...reordered, list: [null, { bool: false, number: index }] });
  }
});

it("matches nested and exceptional synchronous stores and restores at the async boundary", async () => {
  const browserStore = new browser.AsyncLocalStorage<number>();
  const nodeStore = new node.AsyncLocalStorage<number>();
  function exercise(
    storage: Pick<typeof browserStore, "getStore" | "run" | "exit">,
    value: number,
  ) {
    const reads = [storage.getStore()];
    const result = storage.run(value, () => {
      reads.push(storage.getStore());
      storage.run(value + 1, () => reads.push(storage.getStore()));
      storage.exit(() => reads.push(storage.getStore()));
      reads.push(storage.getStore());
      try {
        storage.run(value + 2, () => {
          throw new Error("fixture");
        });
      } catch {
        reads.push(storage.getStore());
      }
      return value + 3;
    });
    return { reads, result, after: storage.getStore() };
  }
  for (const [index] of cases.entries()) {
    expect(exercise(browserStore, index)).toStrictEqual(exercise(nodeStore, index));
  }
  expect(
    await browserStore.run(1, async () => {
      expect(browserStore.getStore()).toBe(1);
      await Promise.resolve();
      return browserStore.getStore();
    }),
  ).toBeUndefined();
  expect(browserStore.getStore()).toBeUndefined();
});
