// AUTHORED-BY Claude Opus 5.6
import assert from "node:assert/strict";
import { test } from "vitest";
import {
  CredentialBoundary,
  InteractionRequiredError,
  ReactiveAuthenticationClient,
  SessionFence,
  SessionSupersededError,
} from "../src/mod.js";

const pod = "https://pod.example/";
const challenged = (headers = { "www-authenticate": "DPoP" }) =>
  new Response("no", { status: 401, headers });
const signed = (request) => {
  const headers = new Headers(request.headers);
  headers.set("Authorization", "DPoP t0k3n");
  return new Request(request, { headers });
};

function setup(
  answer,
  { upgrade = signed, provider: extra = {}, providers = [], ...options } = {},
) {
  const sent = [];
  const calls = [];
  const provider = {
    preempts: () => true,
    matches: async () => true,
    upgrade: async (...args) => {
      calls.push(args);
      return await upgrade(...args);
    },
    ...extra,
  };
  const client = new ReactiveAuthenticationClient({
    providers: [...providers, provider],
    boundary: new CredentialBoundary([pod]),
    fetch: async (request) => {
      const seen = {
        method: request.method,
        url: request.url,
        auth: request.headers.has("authorization"),
        body: await request.clone().text(),
      };
      sent.push(seen);
      return await answer(seen, sent.length);
    },
    ...options,
  });
  return { client, sent, calls, provider };
}

test("a pre-emptive provider authenticates the first attempt without a challenge or interaction", async () => {
  const { client, sent, calls } = setup(() => new Response("mine"));
  assert.equal(await (await client.fetch(`${pod}public`)).text(), "mine");
  assert.deepEqual(
    sent.map(({ auth }) => auth),
    [true],
  );
  assert.equal(calls[0][1], undefined);
  assert.deepEqual(calls[0][2], { interactive: false });
});

test("a write is sent once, with its body", async () => {
  const { client, sent } = setup(() => new Response(null, { status: 201 }));
  assert.equal((await client.fetch(`${pod}a`, { method: "PUT", body: "data" })).status, 201);
  assert.deepEqual(sent, [{ method: "PUT", url: `${pod}a`, auth: true, body: "data" }]);
});

test("URLs outside the boundary, declined requests and caller credentials stay reactive", async () => {
  const { client, sent } = setup(() => new Response("ok"), {
    provider: { preempts: (request) => !request.url.endsWith("/no") },
  });
  await client.fetch("https://other.example/x");
  await client.fetch(`${pod}no`);
  assert.deepEqual(
    sent.map(({ auth }) => auth),
    [false, false],
  );
  let header;
  const own = setup(() => new Response("ok"));
  await own.client.fetch(`${pod}x`, { headers: { Authorization: "Basic mine" } });
  header = own.calls.length;
  assert.equal(header, 0, "the caller's own header is not replaced");
});

test("without a usable session the request starts unauthenticated and public data stays readable", async () => {
  const { client, sent } = setup(() => new Response("public"), {
    upgrade: async () => {
      throw new InteractionRequiredError("test", async () => {});
    },
  });
  assert.equal(await (await client.fetch(`${pod}public`)).text(), "public");
  assert.deepEqual(
    sent.map(({ auth }) => auth),
    [false],
  );
});

test("credentials the server rejects never block a public resource", async () => {
  const { client, sent } = setup(({ auth }) => (auth ? challenged() : new Response("public")));
  assert.equal(await (await client.fetch(`${pod}public`)).text(), "public");
  assert.deepEqual(
    sent.map(({ auth }) => auth),
    [true, false],
  );
});

test("a nonce challenge is answered once, inside the pre-emptive attempt", async () => {
  const { client, sent, calls } = setup((_, count) =>
    count === 1
      ? challenged({ "www-authenticate": 'DPoP error="use_dpop_nonce"', "DPoP-Nonce": "n1" })
      : new Response("ok"),
  );
  assert.equal((await client.fetch(`${pod}a`)).status, 200);
  assert.deepEqual(
    sent.map(({ auth }) => auth),
    [true, true],
  );
  assert.equal(calls[1][1].response.headers.get("DPoP-Nonce"), "n1");
});

const invalid = (scheme = "DPoP") =>
  challenged({ "www-authenticate": `${scheme} error="invalid_token"` });
const auths = (sent) => sent.map(({ auth }) => auth);

test("a provider that can always get a new token replaces an invalid one before a public read", async () => {
  let renewed = 0;
  const provider = { renewsEarly: true, invalidate: async () => void renewed++ };
  const { client, sent } = setup(
    ({ auth }) => (auth && renewed === 0 ? invalid() : new Response(auth ? "mine" : "public")),
    { provider },
  );
  assert.equal(await (await client.fetch(`${pod}public`)).text(), "mine");
  assert.equal(await (await client.fetch(`${pod}public`)).text(), "mine");
  assert.deepEqual(auths(sent), [true, true, true]);
  assert.equal(renewed, 1);
});

test("an origin that refuses the new token too is not sent another for every request", async () => {
  let renewed = 0;
  let accepts = false;
  const { client, sent } = setup(
    ({ auth }) => (auth && !accepts ? invalid("Bearer") : new Response(auth ? "mine" : "public")),
    { provider: { renewsEarly: true, invalidate: async () => void renewed++ } },
  );
  const read = async () => await (await client.fetch(`${pod}public`)).text();
  assert.equal(await read(), "public");
  assert.equal(await read(), "public");
  assert.deepEqual(auths(sent), [true, true, false, true, false]);
  assert.equal(renewed, 1);
  accepts = true;
  assert.equal(await read(), "mine");
  accepts = false;
  await read();
  assert.equal(renewed, 2, "once it has accepted one, a new refusal is answered again");
});

test("an early refusal keeps the token when the challenge or the provider does not allow renewal", async () => {
  let renewed = 0;
  const invalidate = async () => void renewed++;
  for (const [answer, provider] of [
    [challenged, { renewsEarly: true, invalidate }],
    [invalid, { invalidate }],
  ]) {
    const { client } = setup(({ auth }) => (auth ? answer() : new Response("public")), {
      provider,
    });
    assert.equal(await (await client.fetch(`${pod}public`)).text(), "public");
  }
  assert.equal(renewed, 0);
});

test("a renewal that fails leaves public data readable", async () => {
  for (const extra of [
    {
      invalidate: async () => {
        throw new Error("storage");
      },
    },
    {},
  ]) {
    const { client } = setup(({ auth }) => (auth ? invalid() : new Response("public")), {
      provider: { renewsEarly: true, ...extra },
    });
    assert.equal(await (await client.fetch(`${pod}public`)).text(), "public");
  }
});

test("a redirected read is repeated without credentials; a redirected write is not repeated", async () => {
  const answer = ({ auth, url }) =>
    url === `${pod}old` && auth
      ? new Response(null, { status: 302, headers: { Location: "https://elsewhere.example/" } })
      : new Response("ok");
  const read = setup(answer);
  await read.client.fetch(`${pod}old`);
  assert.deepEqual(
    read.sent.map(({ url, auth }) => [url, auth]),
    [
      [`${pod}old`, true],
      [`${pod}old`, false],
    ],
  );
  const write = setup(answer);
  await write.client.fetch(`${pod}old`, { method: "PUT", body: "x" });
  assert.deepEqual(
    write.sent.map(({ url, auth }) => [url, auth]),
    [
      [`${pod}old`, true],
      ["https://elsewhere.example/", false],
    ],
  );
});

test("an origin whose challenge another provider answers is not sent these credentials again", async () => {
  const uma = {
    matches: async () => true,
    upgrade: async (request) => {
      const headers = new Headers(request.headers);
      headers.set("Authorization", "Bearer rpt");
      headers.set("x-uma", "1");
      return new Request(request, { headers });
    },
  };
  const { client, calls } = setup(
    (_, count) => (count < 3 ? challenged({ "www-authenticate": "UMA" }) : new Response("ok")),
    { providers: [uma] },
  );
  assert.equal((await client.fetch(`${pod}a`)).status, 200);
  assert.equal(calls.length, 1);
  await client.fetch(`${pod}b`);
  assert.equal(calls.length, 1, "the pre-emptive provider was not asked again");
});

test("a logout during the pre-emptive upgrade ends the request instead of sending it", async () => {
  const fence = new SessionFence("preempt", { broadcast: false });
  const { client, sent } = setup(() => new Response("ok"), {
    fence,
    upgrade: async (request) => {
      await fence.supersede();
      return signed(request);
    },
  });
  await assert.rejects(client.fetch(`${pod}a`), SessionSupersededError);
  assert.deepEqual(sent, []);
});

test("a rejected early token is renewed through the server's challenge, and later requests stay early", async () => {
  let token = "stale";
  const { client, sent } = setup(
    ({ auth }) => (auth && token === "fresh" ? new Response("mine") : challenged()),
    {
      provider: {
        invalidate: async () => {
          token = "fresh";
        },
      },
    },
  );
  assert.equal(await (await client.fetch(`${pod}x`)).text(), "mine");
  assert.deepEqual(
    sent.splice(0).map(({ auth }) => auth),
    // Early and rejected, then the challenge, then rejected again and renewed.
    [true, false, true, true],
  );
  await client.fetch(`${pod}y`);
  assert.deepEqual(
    sent.map(({ auth }) => auth),
    [true],
  );
});
