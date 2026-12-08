// AUTHORED-BY Claude Fable 5.2
import assert from "node:assert/strict";
import { createMemoryStore } from "@key-value-kit/storage/memory";
import { calculateJwkThumbprint, decodeProtectedHeader, jwtVerify } from "jose";
import { test } from "vitest";
import { challengeContext } from "../src/challenge.js";
import { ClientCredentialsTokenProvider, SessionFence, XASProvider } from "../src/mod.js";

const issuer = "https://as.example/";
const secret = "s3cret-value";
const resource = "https://rs.example/data";

function fixture(options = {}) {
  const tokenRequests = [];
  const http = {
    fetch: async (input, init) => {
      const request = new Request(input, init);
      if (new URL(request.url).pathname === "/.well-known/openid-configuration")
        return Response.json({
          issuer,
          token_endpoint: `${issuer}token`,
          token_endpoint_auth_methods_supported: ["client_secret_basic"],
        });
      tokenRequests.push(request);
      return Response.json({
        access_token: `at-${tokenRequests.length}`,
        token_type: "DPoP",
        expires_in: 300,
      });
    },
  };
  const values = createMemoryStore();
  const written = [];
  const tokenStore = {
    getItem: (key) => values.getItem(key),
    setItem: async (key, value) => {
      written.push(value);
      await values.setItem(key, value);
    },
    removeItem: (key) => values.removeItem(key),
  };
  const instance = new ClientCredentialsTokenProvider(
    new XASProvider({ getIssuer: async () => new URL(issuer) }, http),
    "bot",
    secret,
    {
      http,
      namespace: "dpop-key-test",
      fence: new SessionFence(`dpop-key-${crypto.randomUUID()}`, { broadcast: false }),
      tokenStore,
      ...options,
    },
  );
  return { instance, tokenRequests, written };
}

const challenge = () =>
  challengeContext(
    new Response(null, { status: 401, headers: { "www-authenticate": 'DPoP algs="ES256"' } }),
  );
const signing = (extractable = false) =>
  crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, extractable, [
    "sign",
    "verify",
  ]);
const proofKey = (request) => decodeProtectedHeader(request.headers.get("dpop")).jwk;

test("without the option every grant generates its own non-extractable DPoP key", async () => {
  const { instance, tokenRequests, written } = fixture();
  try {
    const first = await instance.upgrade(new Request(resource), challenge());
    await instance.invalidate(first);
    await instance.upgrade(new Request(resource), challenge());
    assert.equal(tokenRequests.length, 2);
    assert.equal(written.length, 2);
    for (const { value } of written) {
      assert.equal(value.dpopKey.privateKey.extractable, false);
      assert.equal(value.dpopKey.privateKey.algorithm.name, "ECDSA");
    }
    assert.notEqual(
      await calculateJwkThumbprint(proofKey(tokenRequests[0])),
      await calculateJwkThumbprint(proofKey(tokenRequests[1])),
    );
  } finally {
    await instance.forget();
  }
});

test("a supplied DPoP key pair signs the token request and every resource proof", async () => {
  const pair = await signing();
  const seen = [];
  const { instance, tokenRequests, written } = fixture({
    generateDpopKey: async (as) => {
      seen.push(as);
      return pair;
    },
  });
  try {
    const upgraded = await instance.upgrade(new Request(resource), challenge());
    const again = await instance.upgrade(new Request(`${resource}/other`), challenge());
    assert.equal(seen.length, 1);
    assert.equal(seen[0].issuer, issuer);
    assert.equal(tokenRequests.length, 1);
    assert.equal(written[0].value.dpopKey, pair);
    const expected = await calculateJwkThumbprint(
      await crypto.subtle.exportKey("jwk", pair.publicKey),
    );
    for (const request of [tokenRequests[0], upgraded, again]) {
      assert.equal(await calculateJwkThumbprint(proofKey(request)), expected);
      // The proof verifies against the supplied public key, not merely a key that claims its thumbprint.
      await jwtVerify(request.headers.get("dpop"), pair.publicKey);
    }
    assert.equal(upgraded.headers.get("authorization"), "DPoP at-1");
    assert.equal(seen.length, 1);
  } finally {
    await instance.forget();
  }
});

test("a failing key factory fails the grant with its own error before any token request", async () => {
  const failure = new Error("key store unavailable");
  const { instance, tokenRequests, written } = fixture({
    generateDpopKey: async () => {
      throw failure;
    },
  });
  try {
    await assert.rejects(instance.upgrade(new Request(resource), challenge()), (error) => {
      assert.equal(error, failure);
      return true;
    });
    assert.equal(tokenRequests.length, 0);
    assert.equal(written.length, 0);
  } finally {
    await instance.forget();
  }
});

test.each([
  ["nothing", async () => undefined],
  ["a non-key private member", async () => ({ ...(await signing()), privateKey: "private" })],
  [
    "a non-key public member",
    async () => ({ ...(await signing()), publicKey: { type: "public" } }),
  ],
  [
    "a public key as the private key",
    async () => {
      const pair = await signing();
      return { privateKey: pair.publicKey, publicKey: pair.publicKey };
    },
  ],
  ["an extractable private key", async () => await signing(true)],
  [
    "a private key that cannot sign",
    async () => {
      const pair = await signing();
      const agreement = await crypto.subtle.generateKey(
        { name: "ECDH", namedCurve: "P-256" },
        false,
        ["deriveBits"],
      );
      return { privateKey: agreement.privateKey, publicKey: pair.publicKey };
    },
  ],
  [
    "a private key as the public key",
    async () => {
      const pair = await signing();
      return { privateKey: pair.privateKey, publicKey: pair.privateKey };
    },
  ],
  [
    "a public key that cannot be exported",
    async () => {
      const pair = await signing();
      const jwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
      const sealed = await crypto.subtle.importKey(
        "jwk",
        jwk,
        { name: "ECDSA", namedCurve: "P-256" },
        false,
        ["verify"],
      );
      return { privateKey: pair.privateKey, publicKey: sealed };
    },
  ],
])("a key factory returning %s fails the grant cleanly", async (_name, generateDpopKey) => {
  const { instance, tokenRequests, written } = fixture({ generateDpopKey });
  try {
    await assert.rejects(instance.upgrade(new Request(resource), challenge()), (error) => {
      assert(error instanceof TypeError);
      assert.equal(error.message, "The DPoP key pair is not a usable signing key pair");
      assert.equal(error.cause, undefined);
      assert(!JSON.stringify([error.message, error.stack]).includes(secret));
      return true;
    });
    assert.equal(tokenRequests.length, 0);
    assert.equal(written.length, 0);
  } finally {
    await instance.forget();
  }
});

test("a mismatched supplied pair is rejected by the server's proof check, never accepted", async () => {
  const signer = await signing();
  const other = await signing();
  const { instance, tokenRequests } = fixture({
    generateDpopKey: async () => ({ privateKey: signer.privateKey, publicKey: other.publicKey }),
  });
  try {
    await instance.upgrade(new Request(resource), challenge());
    // The proof names the other public key, so a verifying authorization server refuses it.
    await assert.rejects(jwtVerify(tokenRequests[0].headers.get("dpop"), other.publicKey));
  } finally {
    await instance.forget();
  }
});
