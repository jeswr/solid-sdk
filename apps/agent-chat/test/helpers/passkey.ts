// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06h-c)
import { generateKeyPairSync, type KeyObject, sign } from "node:crypto";
import { expect } from "vitest";
import type { PasskeyEnv } from "../../src/ui/passkey.js";

export const RP = "errand.example";
export const subtle = globalThis.crypto.subtle;

export function b64url(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64url");
}
async function rpHash(rp = RP): Promise<Uint8Array> {
  return new Uint8Array(await subtle.digest("SHA-256", new TextEncoder().encode(rp)));
}
export async function authData(flags: number, rp = RP): Promise<ArrayBuffer> {
  const out = new Uint8Array(37);
  out.set(await rpHash(rp), 0);
  out[32] = flags;
  return out.buffer;
}
export function clientData(
  type: string,
  challenge: BufferSource,
  origin = `https://${RP}`,
): ArrayBuffer {
  const c = new Uint8Array(ArrayBuffer.isView(challenge) ? challenge.buffer : challenge);
  return new TextEncoder().encode(JSON.stringify({ type, challenge: b64url(c), origin }))
    .buffer as ArrayBuffer;
}
export function memoryStorage(initial: Record<string, string> = {}) {
  const m = new Map(Object.entries(initial));
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
    map: m,
  };
}

interface Fake {
  create?: (o: CredentialCreationOptions) => Promise<unknown>;
  get?: (o: CredentialRequestOptions) => Promise<unknown>;
}
export function env(fake: Fake, over: Partial<PasskeyEnv> = {}): PasskeyEnv & { calls: string[] } {
  const calls: string[] = [];
  return {
    credentials: {
      create: async (o) => {
        calls.push("create");
        if (!fake.create) throw new Error("no create");
        return (await fake.create(o as CredentialCreationOptions)) as Credential;
      },
      get: async (o) => {
        calls.push("get");
        if (!fake.get) throw new Error("no get");
        return (await fake.get(o as CredentialRequestOptions)) as Credential;
      },
    },
    platformAvailable: async () => true,
    allows: () => true,
    rpId: RP,
    origin: `https://${RP}`,
    storage: memoryStorage(),
    subtle,
    random: (b) => globalThis.crypto.getRandomValues(b),
    calls,
    ...over,
  };
}
export const RAW = new Uint8Array([1, 2, 3, 4]);
export const ec = generateKeyPairSync("ec", { namedCurve: "P-256" });
export const otherEc = generateKeyPairSync("ec", { namedCurve: "P-256" });

export function coseKey(publicKey: KeyObject): Buffer {
  const jwk = publicKey.export({ format: "jwk" });
  if (jwk.x && jwk.y) {
    return Buffer.concat([
      Buffer.from("a5010203262001215820", "hex"),
      Buffer.from(jwk.x, "base64url"),
      Buffer.from("225820", "hex"),
      Buffer.from(jwk.y, "base64url"),
    ]);
  }
  if (!jwk.n || !jwk.e) throw new Error("expected a test RSA key");
  return rsaCoseKey(jwk.n, jwk.e);
}

export function rsaCoseKey(modulus: string, exponent: string): Buffer {
  const byteString = (value: string) => {
    const bytes = Buffer.from(value, "base64url");
    const length = bytes.length;
    const header =
      length < 24
        ? [0x40 + length]
        : length < 256
          ? [0x58, length]
          : [0x59, length >> 8, length & 0xff];
    return Buffer.concat([Buffer.from(header), bytes]);
  };
  return Buffer.concat([
    Buffer.from("a401030339010020", "hex"),
    byteString(modulus),
    Buffer.from([0x21]),
    byteString(exponent),
  ]);
}

export function registration(
  options: {
    flags?: number;
    tamper?: boolean;
    legacy?: boolean;
    coseOnly?: boolean;
    noKey?: boolean;
    raw?: Uint8Array<ArrayBuffer>;
    publicKey?: KeyObject;
    extensionsHex?: string;
  } = {},
) {
  return async (o: CredentialCreationOptions) => {
    const challenge = options.tamper
      ? new Uint8Array(48)
      : (o.publicKey?.challenge as BufferSource);
    const key = options.publicKey ?? ec.publicKey;
    const raw = options.raw ?? RAW;
    const header = Buffer.from(await authData(options.flags ?? 0x45));
    const cose = options.noKey ? Buffer.alloc(0) : coseKey(key);
    const extensions = Buffer.from(options.extensionsHex ?? "", "hex");
    const ad = Uint8Array.from(
      Buffer.concat([
        header,
        Buffer.alloc(16),
        Buffer.from([0, raw.length]),
        raw,
        cose,
        extensions,
      ]),
    ).buffer;
    const length =
      ad.byteLength < 256
        ? [0x58, ad.byteLength]
        : [0x59, ad.byteLength >> 8, ad.byteLength & 0xff];
    const attestationObject = Uint8Array.from(
      Buffer.concat([
        Buffer.from("a363666d74646e6f6e656761747453746d74a0686175746844617461", "hex"),
        Buffer.from(length),
        Buffer.from(ad),
      ]),
    ).buffer;
    return {
      rawId: raw.buffer,
      response: {
        clientDataJSON: clientData("webauthn.create", challenge),
        attestationObject,
        ...(options.legacy ? {} : { getAuthenticatorData: () => ad }),
        ...(options.legacy || options.coseOnly || options.noKey
          ? {}
          : {
              getPublicKey: () =>
                Uint8Array.from(key.export({ type: "spki", format: "der" })).buffer,
              getPublicKeyAlgorithm: () => (key.asymmetricKeyType === "rsa" ? -257 : -7),
            }),
      },
    };
  };
}

export function assertion(
  flags = 0x05,
  opts: {
    type?: string;
    rp?: string;
    raw?: Uint8Array;
    tamper?: boolean;
    signature?: "missing" | "invalid" | "malformed" | "wrong-key";
    privateKey?: KeyObject;
  } = {},
) {
  return async (o: CredentialRequestOptions) => {
    const pk = o.publicKey as PublicKeyCredentialRequestOptions;
    expect(pk.userVerification).toBe("required");
    const challenge = opts.tamper ? new Uint8Array(48) : (pk.challenge as Uint8Array);
    const clientDataJSON = clientData(opts.type ?? "webauthn.get", challenge);
    const authenticatorData = await authData(flags, opts.rp);
    let signature: ArrayBuffer | undefined;
    if (opts.signature !== "missing") {
      const hash = await subtle.digest("SHA-256", clientDataJSON);
      const signed = Buffer.concat([Buffer.from(authenticatorData), Buffer.from(hash)]);
      if (opts.signature === "invalid") signed[36] = 1;
      const key =
        opts.signature === "wrong-key" ? otherEc.privateKey : (opts.privateKey ?? ec.privateKey);
      const der = sign("sha256", signed, key);
      if (opts.signature === "malformed") der[0] = 0x31;
      signature = Uint8Array.from(der).buffer;
    }
    return {
      rawId: (opts.raw ?? RAW).buffer,
      response: {
        clientDataJSON,
        authenticatorData,
        signature,
      },
    };
  };
}
