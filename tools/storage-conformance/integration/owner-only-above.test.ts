// AUTHORED-BY Claude Opus 5.6
import { randomUUID } from "node:crypto";
import { checkOwnerOnlyAuto } from "@jeswr/pod-access";
import { createPodAuth } from "@jeswr/pod-auth";
import { forClientCredentials } from "@jeswr/pod-auth/node";
import { createMemoryCache } from "@jeswr/storage-capabilities/cache";
import { createPodClient } from "@jeswr/storage-client";
import { expect, test } from "vitest";
import { createCssTarget, seedCssAccount } from "../src/targets/css.js";
import { cssAuthorizationUi } from "./css-authorization-ui.js";

// Opt-in, socket-based: a real CSS 7.2 with ACP. The access document of the server's root is the
// operator's, no pod owner can read it, and its member rules reach into every pod. One for
// acp:AuthenticatedAgent opens a pod whose own rules name only its owner to every account. The
// owner-only check, which asked as a stranger only, called that private.

const passingOn = (agent: string, modes = "acl:Read") => `
@prefix acl: <http://www.w3.org/ns/auth/acl#>. @prefix acp: <http://www.w3.org/ns/solid/acp#>.
<#root> a acp:AccessControlResource; acp:resource <./>; acp:memberAccessControl <#members>.
<#members> a acp:AccessControl; acp:apply [
  a acp:Policy; acp:allow ${modes}; acp:anyOf [ a acp:Matcher; acp:agent acp:${agent} ] ].`;

test.each([
  {
    above: "no access document (CSS's own set-up)",
    rootAcr: undefined,
    bob: 403,
    stranger: 401,
    beside: "closed",
    strangerOnly: true,
    asked: true,
  },
  {
    above: "a rule for every signed-in account",
    rootAcr: passingOn("AuthenticatedAgent"),
    bob: 200,
    stranger: 401,
    beside: "open",
    strangerOnly: true, // The gap: private, although Bob has just read it.
    asked: false,
  },
  {
    above: "a rule for everyone",
    rootAcr: passingOn("PublicAgent"),
    bob: 200,
    stranger: 200,
    beside: "open",
    strangerOnly: false,
    asked: false,
  },
  {
    above: "a write-only rule for every signed-in account",
    rootAcr: passingOn("AuthenticatedAgent", "acl:Write"),
    bob: 403,
    stranger: 401,
    beside: "closed",
    strangerOnly: true,
    asked: true, // Still not found: HEAD shows read access only (README).
  },
])("above the pod: $above", async (expected) => {
  const running = await createCssTarget("css-acp-above", "@css:config/file-acp.json", {
    acp: true,
    ...(expected.rootAcr && { rootAcr: expected.rootAcr }),
  }).start();
  const base = new URL("/", running.root).href;
  const alice = await seedCssAccount(base);
  const callback = new URL("above-callback", base).href;
  const ui = cssAuthorizationUi(base, alice.email, alice.password, alice.webId, callback);
  // The signed-in person as an app has them: real sign-in, storage found from the WebID.
  const auth = createPodAuth({
    clientId: { dynamicRegistration: true },
    redirectUri: callback,
    allowInsecureLoopback: true,
    preemptive: true,
    ui: { getWebId: async () => alice.webId, getCode: ui.getCode },
  });
  try {
    const identity = await auth.login({ webId: alice.webId });
    expect(identity.storages).toEqual([alice.root]);
    const secret = `${alice.root}private/secret.txt`;
    const written = await auth.fetch(secret, {
      method: "PUT",
      headers: { "content-type": "text/plain" },
      body: "only for Alice",
    });
    expect(written.status).toBe(201);

    const friend = await seedCssAccount(base);
    const bob = await forClientCredentials({
      issuer: base,
      clientId: friend.clientId,
      clientSecret: friend.clientSecret,
      boundary: [base],
      allowInsecureLoopback: true,
    });
    const status = async (send: typeof fetch, url: string, method = "GET") => {
      const response = await send(url, { method, redirect: "error" });
      await response.body?.cancel();
      return response.status;
    };
    // What the server really does, and what each question rests on.
    expect(await status(bob.fetch, secret)).toBe(expected.bob);
    expect(await status(fetch, secret)).toBe(expected.stranger);
    if (expected.beside === "closed") {
      // CSS: 401 without credentials, 403 to an agent without access. Only the 403 counts.
      expect(await status(fetch, `${base}${randomUUID()}`, "HEAD")).toBe(401);
      expect(await status(bob.fetch, `${base}${randomUUID()}`, "HEAD")).toBe(403);
    }
    await bob.logout();

    expect(await auth.accessAboveStorage?.(alice.root)).toBe(expected.beside);

    const { storage } = await createPodClient({
      fetch: auth.fetch,
      storage: alice.root,
      capabilities: createMemoryCache(),
    });
    for (const url of [secret, `${alice.root}private/`]) {
      const check = { storage, url, ownerWebId: alice.webId, publicFetch: fetch };
      const before = await checkOwnerOnlyAuto(check);
      expect(before.detected).toMatchObject({ model: "acp", dialect: "css" });
      expect(before.private).toBe(expected.strangerOnly);
      const after = await checkOwnerOnlyAuto({
        ...check,
        signedInAbove: async (root, signal) => auth.accessAboveStorage?.(root, { signal }),
      });
      expect(after.private).toBe(expected.asked);
    }
  } finally {
    ui.clear();
    try {
      await auth.logout();
    } finally {
      await running.stop();
    }
  }
}, 120_000);
