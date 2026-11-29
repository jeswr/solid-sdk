// AUTHORED-BY Codex GPT-6.2 Sol
import { ed25519 } from "@noble/curves/ed25519.js";
import { hmac } from "@noble/hashes/hmac.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { Buffer, type Encoding, unsupported } from "./browser-buffer.js";

type DigestEncoding = Exclude<Encoding, "utf8">;

class Digest {
  readonly #hash;
  #done = false;
  readonly #isHmac;

  constructor(key?: Uint8Array) {
    this.#isHmac = key !== undefined;
    this.#hash = key === undefined ? sha256.create() : hmac.create(sha256, key);
  }

  update(input: string | Uint8Array, encoding?: Encoding): this {
    if (this.#done) throw new Error("Digest already called");
    if (typeof input === "string" && encoding?.toLowerCase() === "hex" && input.length % 2)
      throw new TypeError("Hex digest input must contain an even number of characters");
    const bytes = typeof input === "string" ? Buffer.from(input, encoding) : input;
    if (!(bytes instanceof Uint8Array)) return unsupported();
    this.#hash.update(bytes);
    return this;
  }

  digest(): Buffer;
  digest(encoding: DigestEncoding): string;
  digest(encoding?: DigestEncoding): Buffer | string {
    if (encoding !== undefined && !["hex", "base64", "base64url"].includes(encoding))
      return unsupported();
    if (this.#done && !this.#isHmac) throw new Error("Digest already called");
    const bytes = this.#done ? Buffer.alloc(0) : Buffer.from(this.#hash.digest());
    this.#done = true;
    return encoding === undefined ? bytes : bytes.toString(encoding);
  }
}

export function createHash(algorithm: string): Digest {
  if (algorithm !== "sha256") return unsupported();
  return new Digest();
}

export function createHmac(algorithm: string, key: string | Uint8Array): Digest {
  if (algorithm !== "sha256") return unsupported();
  const bytes = typeof key === "string" ? Buffer.from(key) : key;
  if (!(bytes instanceof Uint8Array)) return unsupported();
  return new Digest(bytes);
}

export function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (!(a instanceof Uint8Array) || !(b instanceof Uint8Array)) return unsupported();
  if (a.length !== b.length) throw new RangeError("Input buffers must have the same byte length");
  let difference = 0;
  for (let i = 0; i < a.length; i++) difference |= Number(a[i]) ^ Number(b[i]);
  return difference === 0;
}

export function randomBytes(size: number): Buffer {
  if (size > 0x7fffffff) throw new RangeError("Invalid random byte count");
  const bytes = Buffer.alloc(size);
  for (let offset = 0; offset < bytes.length; offset += 65536) {
    crypto.getRandomValues(bytes.subarray(offset, offset + 65536));
  }
  return bytes;
}

export function randomUUID(): ReturnType<typeof crypto.randomUUID> {
  return crypto.randomUUID();
}

const pkcs8Prefix = Buffer.from("302e020100300506032b657004220420", "hex");

export function createPrivateKey(input: { key: Uint8Array; format: "der"; type: "pkcs8" }) {
  if (
    input?.format !== "der" ||
    input.type !== "pkcs8" ||
    !(input.key instanceof Uint8Array) ||
    input.key.length !== pkcs8Prefix.length + 32 ||
    !timingSafeEqual(input.key.subarray(0, pkcs8Prefix.length), pkcs8Prefix)
  )
    return unsupported();
  const seed = Buffer.from(input.key.subarray(pkcs8Prefix.length));
  return {
    export(options: { format: "jwk" }) {
      if (options?.format !== "jwk") return unsupported();
      return {
        crv: "Ed25519",
        d: seed.toString("base64url"),
        kty: "OKP",
        x: Buffer.from(ed25519.getPublicKey(seed)).toString("base64url"),
      };
    },
  };
}

export const createPublicKey = unsupported;
export const sign = unsupported;
