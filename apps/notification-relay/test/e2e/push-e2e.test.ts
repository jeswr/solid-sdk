// AUTHORED-BY Claude Fable 5.2
// MOB-P2e, host stage (P2-PUSH-RELAY.md section 5, "End to end (local)"): a real Community Solid
// Server, the relay's Node entry with the test-only loopback transport, and the fake FCM/APNs
// transports. The device stage (emulator, native decryptors) is not run here.
import { createECDH, createHash, randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, expect, test } from "vitest";
import { encryptPayload } from "../../src/push-crypto.js";
import {
  auth,
  decrypt,
  receiverPrivate,
  receiverPublic,
  activity as vectorActivity,
} from "../delivery-fixtures.js";
import { vector } from "../fixtures.js";
import { type Pod, requirePrerequisites, startPod } from "./css.js";
import {
  activate,
  bundleId,
  createPhone,
  createRegistration,
  expectInboxPushes,
  install,
  openPush,
  push,
  putRegistration,
  type Relay,
  startRelay,
  subscribeInbox,
  writeItem,
} from "./harness.js";

let pod: Pod;
let relay: Relay;
beforeAll(async () => {
  pod = await startPod();
  relay = await startRelay(pod.clientId);
});
afterAll(async () => {
  // The pod owns the process-wide state (CA trust, NODE_ENV, temp directory): it is always
  // stopped, even when stopping the relay throws.
  try {
    await relay?.stop();
  } finally {
    await pod?.stop();
  }
});

/** Every test writes, so every test gets its own account, pod and phone. */
const signedIn = async () => pod.signIn(await pod.createAccount());
const week = 7 * 86_400_000;
const solidNotification = (object: string, target: string, extra: Record<string, unknown> = {}) =>
  JSON.stringify({
    "@context": [
      "https://www.w3.org/ns/activitystreams",
      "https://www.w3.org/ns/solid/notification/v1",
    ],
    id: `urn:uuid:${randomUUID()}`,
    type: "Add",
    object,
    target,
    published: new Date().toISOString(),
    ...extra,
  });
const statuses = (registrationId: string) =>
  relay.answered(registrationId).map(({ status }) => status);

test("the e2e receiver agrees with the relay's RFC 8291 interop fixtures", () => {
  const p = encryptPayload(vectorActivity, receiverPublic, auth);
  const opened = openPush(
    p,
    Buffer.from(receiverPrivate, "base64url"),
    Buffer.from(auth, "base64url"),
  );
  expect(opened).toHaveLength(512);
  expect(Buffer.concat([opened, Buffer.from([2])])).toEqual(decrypt(p));
  expect(JSON.parse(opened.toString("utf8").trimEnd())).toEqual(vectorActivity);
  const other = createECDH("prime256v1");
  other.generateKeys();
  expect(() => openPush(p, other.getPrivateKey(), Buffer.from(auth, "base64url"))).toThrow();
  expect(() => openPush(p, Buffer.from(receiverPrivate, "base64url"), randomBytes(16))).toThrow();
});

test.each([
  "android",
  "ios",
] as const)("a new inbox item in the pod produces exactly one push the %s device decrypts to 'New item in your inbox'", async (platform) => {
  const session = await signedIn();
  const phone = await createPhone(relay, platform);
  const stranger = await createPhone(relay, platform);
  await install(relay, session, phone);
  const { registrationId, container } = await subscribeInbox(relay, pod.origin, session, phone);
  // The relay holds no pod token: nothing but the pod's own webhook can tell it about this.
  const anonymous = await fetch(container);
  await anonymous.body?.cancel();
  expect([401, 403]).toContain(anonymous.status);
  expect(phone.received().map(({ kind }) => kind)).toEqual(["challenge"]);

  const before = Date.now();
  const item = await writeItem(session, container);
  await relay.settled(registrationId, 1);

  const [payload] = expectInboxPushes(phone, registrationId, 1);
  expect(payload?.sentAt).toBeGreaterThanOrEqual(before);
  expect(payload?.sentAt).toBeLessThanOrEqual(Date.now());
  // The pod made that delivery (CSS posts with node-fetch); the test never touched the inbox.
  expect(relay.answered(registrationId)).toEqual([
    { path: expect.any(String), status: 202, agent: expect.stringContaining("node-fetch") },
  ]);

  const wire = phone.wire().at(-1) as ReturnType<typeof phone.wire>[number];
  // P5: fixed-size ciphertext, no URL, WebID or resource name in the plaintext, device keys only.
  expect(Buffer.from(wire.p, "base64url")).toHaveLength(16 + 4 + 1 + 65 + 512 + 1 + 16);
  const plaintext = phone.open(wire.p).toString("utf8");
  expect(plaintext).not.toContain("://");
  expect(plaintext).not.toContain(new URL(item).pathname.split("/").at(-1) as string);
  expect(() => stranger.open(wire.p)).toThrow();
  if (platform === "android")
    // A high-priority data message with the single field `p` and no notification block.
    expect(wire.message).toEqual({
      message: {
        token: phone.pushToken,
        data: { p: wire.p },
        android: { priority: "HIGH", ttl: "86400s" },
      },
    });
  else
    expect(wire.message).toEqual({
      token: phone.pushToken,
      headers: {
        "apns-push-type": "alert",
        "apns-priority": "10",
        "apns-expiration": expect.stringMatching(/^\d+$/u),
        "apns-topic": bundleId,
        "apns-collapse-id": createHash("sha256")
          .update(JSON.stringify([registrationId, 0]))
          .digest("hex")
          .slice(0, 32),
      },
      body: {
        aps: {
          alert: { title: "Solid Suite", body: "You have new activity" },
          "mutable-content": 1,
          "thread-id": "inbox",
        },
        p: wire.p,
      },
    });

  // A second item is a second push, never a duplicate of the first.
  await writeItem(session, container);
  await relay.settled(registrationId, 2);
  expectInboxPushes(phone, registrationId, 2);
  expect(statuses(registrationId)).toEqual([202, 202]);
});

test("control: the end-to-end assertion fails when the harness's sink wrapper drops the delivery (fault flag)", async () => {
  const session = await signedIn();
  const phone = await createPhone(relay, "android");
  await install(relay, session, phone);
  const { registrationId, container } = await subscribeInbox(relay, pod.origin, session, phone);
  relay.fault.dropActivity = true;
  try {
    await writeItem(session, container);
    await relay.settled(registrationId, 1);
    // The pod delivered and the relay accepted, exactly as in the passing test.
    expect(statuses(registrationId)).toEqual([202]);
    expect(() => expectInboxPushes(phone, registrationId, 1)).toThrow();
    expect(phone.activity()).toHaveLength(0);
  } finally {
    relay.fault.dropActivity = false;
  }
  await writeItem(session, container);
  await relay.settled(registrationId, 2);
  expectInboxPushes(phone, registrationId, 1);
});

test("an installation that is not activated, or has no registration for the pod, gets nothing", async () => {
  const session = await signedIn();
  const pending = await createPhone(relay, "android");
  await install(relay, session, pending, { activate: false });
  const { registrationId, container } = await subscribeInbox(relay, pod.origin, session, pending);
  // Activated, same account, but never registered for anything.
  const bystander = await createPhone(relay, "android");
  await install(relay, session, bystander);
  // Activated and registered, but for another account's pod.
  const neighbour = await signedIn();
  const neighbourPhone = await createPhone(relay, "ios");
  await install(relay, neighbour, neighbourPhone);
  const elsewhere = await subscribeInbox(relay, pod.origin, neighbour, neighbourPhone);

  await writeItem(session, container);
  await relay.settled(registrationId, 1);
  expect(statuses(registrationId)).toEqual([202]);
  for (const phone of [pending, bystander, neighbourPhone])
    expect(phone.received().map(({ kind }) => kind)).toEqual(["challenge"]);
  expect(statuses(elsewhere.registrationId)).toEqual([]);

  // Activation (P4) was the only thing missing: the same subscription now delivers.
  await activate(relay, session, pending);
  await writeItem(session, container);
  await relay.settled(registrationId, 2);
  expectInboxPushes(pending, registrationId, 1);
  expect(bystander.activity()).toHaveLength(0);
  expect(neighbourPhone.activity()).toHaveLength(0);
});

test("a rotated push token is silent until re-activated, and a deleted registration is refused", async () => {
  const session = await signedIn();
  const phone = await createPhone(relay, "android");
  await install(relay, session, phone);
  const { registrationId, container } = await subscribeInbox(relay, pod.origin, session, phone);
  await writeItem(session, container);
  await relay.settled(registrationId, 1);
  expectInboxPushes(phone, registrationId, 1);

  const oldToken = phone.pushToken;
  phone.pushToken = `android-token-${randomUUID()}`;
  const path = `/push/installations/${phone.installationId}`;
  const patched = await push(relay, "PATCH", path, {
    json: { pushToken: phone.pushToken },
    session,
    phone,
  });
  expect(patched.status).toBe(200);
  expect(await patched.json()).toEqual({
    installationId: phone.installationId,
    activated: false,
    challengeSent: true,
  });
  await writeItem(session, container);
  await relay.settled(registrationId, 2);
  expect(phone.activity(oldToken)).toHaveLength(1);
  expect(phone.received().map(({ kind }) => kind)).toEqual(["challenge"]);

  await activate(relay, session, phone);
  await writeItem(session, container);
  await relay.settled(registrationId, 3);
  expectInboxPushes(phone, registrationId, 1);
  expect(phone.activity(oldToken)).toHaveLength(1);

  // Offline sign-out (P12): the device proof alone removes the registration.
  const removed = await push(relay, "DELETE", `/push/registrations/${registrationId}`, { phone });
  expect(removed.status).toBe(204);
  await writeItem(session, container);
  await relay.settled(registrationId, 4);
  expect(statuses(registrationId)).toEqual([202, 202, 202, 404]);
  expect(phone.activity()).toHaveLength(1);
  expect(phone.activity(oldToken)).toHaveLength(1);
});

test("a webhook that does not match the secret inbox, the topic or the channel is refused", async () => {
  const session = await signedIn();
  const phone = await createPhone(relay, "android");
  await install(relay, session, phone);
  const { registrationId, inbox, container, channel } = await subscribeInbox(
    relay,
    pod.origin,
    session,
    phone,
  );
  const secret = new URL(inbox).pathname.split("/").at(-1) as string;
  const post = async (url: string, body: string) => {
    const response = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/ld+json" },
      body,
    });
    await response.body?.cancel();
    return response.status;
  };
  const inTopic = `${container}forged`;
  const unknown = randomUUID();
  expect(
    await post(
      `${relay.url}/inbox/${registrationId}/${randomBytes(32).toString("base64url")}`,
      solidNotification(inTopic, container),
    ),
  ).toBe(404);
  expect(
    await post(`${relay.url}/inbox/${unknown}/${secret}`, solidNotification(inTopic, container)),
  ).toBe(404);
  for (const body of [
    solidNotification(`${session.pod}elsewhere/item`, container),
    solidNotification(`${container}../elsewhere/item`, container),
    solidNotification(`https://pod.example${new URL(inTopic).pathname}`, container),
    solidNotification(inTopic, container, { channel: `${channel.id}-other` }),
  ])
    expect(await post(inbox, body)).toBe(202);
  await relay.settled(registrationId, 5);
  await relay.settled(unknown, 1);
  expect(phone.activity()).toHaveLength(0);

  // The same forged shape, in topic and on the stored channel, is one the relay acts on:
  // only the binding failed above. (CSS-mode topics store no sender, so the secret suffices.)
  expect(await post(inbox, solidNotification(inTopic, container, { channel: channel.id }))).toBe(
    202,
  );
  await relay.settled(registrationId, 6);
  expectInboxPushes(phone, registrationId, 1);
  await writeItem(session, container);
  await relay.settled(registrationId, 7);
  expectInboxPushes(phone, registrationId, 2);
});

test("a topic that names a sender accepts only that sender's DPoP-bound token, once", async () => {
  const session = await signedIn();
  const intruder = await signedIn();
  const phone = await createPhone(relay, "android");
  await install(relay, session, phone);
  const { registrationId, inbox } = await createRegistration(relay, session, phone);
  const container = `${session.pod}inbox/`;
  const stored = await putRegistration(relay, session, phone, registrationId, {
    topics: [
      {
        index: 0,
        kind: "inbox",
        topic: container,
        channel: `${pod.origin}/.notifications/WebhookChannel2023/${randomUUID()}`,
        // Stand-in notification sender: an identity whose CSS-issued token the relay can verify.
        sender: session.webId,
        expiresAt: Date.now() + week,
      },
    ],
  });
  expect(stored.status).toBe(200);
  const body = solidNotification(`${container}item`, container);
  const deliver = async (credentials: Record<string, string>) => {
    const response = await fetch(inbox, {
      method: "POST",
      headers: { "content-type": "application/ld+json", ...credentials },
      body,
    });
    await response.body?.cancel();
    return response.status;
  };
  expect(await deliver({})).toBe(401);
  expect(await deliver(await intruder.credentials("POST", inbox))).toBe(401);
  const signed = await session.credentials("POST", inbox);
  expect(await deliver(signed)).toBe(202);
  // Byte-identical replay of the accepted request.
  expect(await deliver(signed)).toBe(401);
  await relay.settled(registrationId, 4);
  expectInboxPushes(phone, registrationId, 1);

  // A fresh proof from the same sender is a new delivery: the replay was refused as a replay.
  expect(await deliver(await session.credentials("POST", inbox))).toBe(202);
  await relay.settled(registrationId, 5);
  expectInboxPushes(phone, registrationId, 2);
});

test("an LWS topic delivers a signed webhook once and drops bad signatures and foreign keys", async () => {
  const signer = await vector();
  const impostor = await vector();
  let descriptionReads = 0;
  const storageServer = createServer((request, response) => {
    if (request.url !== "/description") {
      response.writeHead(404).end();
      return;
    }
    descriptionReads++;
    response.writeHead(200, { "content-type": "application/lws+cid" });
    response.end(JSON.stringify(description));
  });
  storageServer.listen(0, "127.0.0.1");
  await once(storageServer, "listening");
  const origin = `http://127.0.0.1:${(storageServer.address() as AddressInfo).port}`;
  const storage = `${origin}/description`;
  const keyid = `${storage}#key`;
  const description = {
    id: storage,
    type: "Storage",
    verificationMethod: [{ id: keyid, publicKeyJwk: signer.jwk, controller: storage }],
    authentication: [keyid],
  };
  try {
    const session = await signedIn();
    const phone = await createPhone(relay, "ios");
    await install(relay, session, phone);
    const { registrationId, inbox } = await createRegistration(relay, session, phone, {
      protocol: "lws",
      storage,
    });
    const subscription = `${origin}/subscriptions/${randomUUID()}`;
    const stored = await putRegistration(relay, session, phone, registrationId, {
      protocol: "lws",
      storage,
      topics: [
        {
          index: 0,
          kind: "chat",
          topic: `${origin}/chat/book-club/`,
          channel: subscription,
          expiresAt: Date.now() + week,
        },
      ],
    });
    expect(stored.status).toBe(200);
    const envelope = {
      type: "Notification",
      storage,
      subscription,
      activity: [
        { id: randomUUID(), type: "Create", object: `${origin}/chat/book-club/message-1` },
      ],
    };
    const now = () => Math.floor(Date.now() / 1000);
    const params = (created = now(), key = keyid) =>
      `;created=${created};keyid="${key}";alg="ed25519"`;
    const deliver = async (signed: ReturnType<typeof signer.signed>, body = signed.body) => {
      const response = await fetch(inbox, {
        method: "POST",
        headers: signed.headers,
        body: new Uint8Array(body),
      });
      await response.body?.cancel();
      return response.status;
    };
    const good = () => signer.signed(envelope, { url: inbox, params: params() });
    // Verification failures are indistinguishable from success on the wire.
    const tampered = { ...envelope, activity: [{ ...envelope.activity[0], type: "Delete" }] };
    expect(await deliver(good(), Buffer.from(JSON.stringify(tampered)))).toBe(202);
    expect(await deliver(impostor.signed(envelope, { url: inbox, params: params() }))).toBe(202);
    expect(
      await deliver(signer.signed(envelope, { url: inbox, params: params(now() - 301) })),
    ).toBe(202);
    expect(
      await deliver(
        signer.signed(envelope, { url: inbox, params: params(now(), `${storage}-evil#key`) }),
      ),
    ).toBe(202);
    expect(
      await deliver(
        signer.signed(
          { ...envelope, subscription: `${subscription}-other` },
          {
            url: inbox,
            params: params(),
          },
        ),
      ),
    ).toBe(202);
    await relay.settled(registrationId, 5);
    expect(phone.activity()).toHaveLength(0);

    const signed = good();
    expect(await deliver(signed)).toBe(202);
    // Byte-identical replay: accepted on the wire, delivered once.
    expect(await deliver(signed)).toBe(202);
    await relay.settled(registrationId, 7);
    const pushes = phone.activity();
    expect(pushes).toEqual([
      {
        v: 1,
        id: expect.stringMatching(/^[a-f0-9]{32}$/u),
        kind: "chat",
        registrationId,
        topicIndex: 0,
        sentAt: expect.any(Number),
      },
    ]);
    expect(phone.text(pushes[0] as (typeof pushes)[number], { 0: { label: "Book club" } })).toBe(
      "New message in Book club",
    );
    // The key came from the stored storage's description, over the guarded loopback transport.
    expect(descriptionReads).toBe(1);
  } finally {
    storageServer.closeAllConnections();
    await new Promise<void>((resolve) => storageServer.close(() => resolve()));
  }
});

test("the helper names a missing openssl or an old Node.js instead of failing obscurely", () => {
  const present = () => ({ status: 0 });
  expect(() => requirePrerequisites()).not.toThrow();
  for (const probe of [
    () => ({ status: null, error: new Error("spawn openssl ENOENT") }),
    () => ({ status: 127 }),
  ])
    expect(() => requirePrerequisites(probe)).toThrow("needs the `openssl` command on PATH");
  expect(() => requirePrerequisites(present, { getCACertificates() {} })).toThrow(
    "needs Node.js 24.5 or newer",
  );
});
