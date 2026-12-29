// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import {
  createDecipheriv,
  createECDH,
  createHash,
  createHmac,
  randomBytes,
  randomUUID,
} from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { exportJWK, generateKeyPair, type JWK, SignJWT } from "jose";
import { expect, vi } from "vitest";
import { configuredRelay } from "../../src/config.js";
import { createRelayOutboundFetch } from "../../src/outbound.js";
import { createDeliverySink, type DeliveryOutcome } from "../../src/push-delivery.js";
import type { PushPayload, PushSink } from "../../src/push-payload.js";
import { createFakeSinks } from "../fake-sinks.js";
import type { AppSession } from "./css.js";

export const bundleId = "org.jeswr.suite";
const wait = { timeout: 15_000, interval: 10 };

export function createHostDelivery() {
  const sinks = createFakeSinks();
  const outcomes: DeliveryOutcome[] = [];
  // Model zero queue time for the immediate fake providers. Even 1 ms between
  // acceptance and dispatch costs a whole second of FCM TTL after rounding down.
  // Keep CSS, token verification and the relay's payload timestamps on real time.
  const providerTime = Date.now();
  const delivery = createDeliverySink({
    now: () => providerTime,
    fcm: sinks.fcm,
    apns: sinks.apns,
    bundleId,
    onOutcome: (entry) => outcomes.push(entry),
  });
  return { sinks, outcomes, delivery };
}

/**
 * The relay's own Node entry (`configuredRelay` + `nodeHandler`) on an ephemeral loopback port,
 * with the documented test-only loopback transport (P10) and the fake FCM/APNs transports
 * behind the real delivery sink, so encryption and message building are the production code.
 */
export async function startRelay(mobileClientId: string) {
  const server = createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const { sinks, outcomes, delivery } = createHostDelivery();
  let accepted = 0;
  const fault = { dropActivity: false };
  const pushSink: PushSink = {
    async send(installation, payload) {
      // Fault injection for the control test only: the relay loses an accepted delivery.
      if (fault.dropActivity && payload.kind !== "challenge") return;
      accepted++;
      await delivery.send(installation, payload);
    },
  };
  const relay = configuredRelay(
    {
      RELAY_PUBLIC_URL: url,
      RELAY_MOBILE_CLIENT_ID: mobileClientId,
      // The legacy ID-token route is not exercised; its trust list only has to be well formed.
      RELAY_ID_TOKEN_AUDIENCE: "relay-push-e2e",
      RELAY_TRUSTED_ISSUERS: JSON.stringify([
        { issuer: "https://issuer.invalid", jwksUri: "https://issuer.invalid/jwks" },
      ]),
    },
    { outboundFetch: createRelayOutboundFetch({ allowLoopbackForTests: true }), pushSink },
  );
  delivery.options.onInvalid = relay.invalidatePush;
  /** Every answered webhook delivery, whoever sent it. Paths hold secrets: never log them. */
  const webhooks: { path: string; status: number; agent: string }[] = [];
  server.on("request", (request, response) => {
    const path = request.url ?? "";
    if (path.startsWith("/inbox/"))
      response.once("finish", () =>
        webhooks.push({
          path,
          status: response.statusCode,
          agent: request.headers["user-agent"] ?? "",
        }),
      );
    void relay.handler(request, response);
  });
  const answered = (registrationId: string) =>
    webhooks.filter(({ path }) => path.startsWith(`/inbox/${registrationId}/`));
  return {
    url,
    sinks,
    fault,
    answered,
    /**
     * Resolves once the relay has answered `count` webhooks for the registration and every
     * delivery it accepted has reached a transport. After this, "nothing was sent" is a fact
     * about the relay, not about how long the test waited.
     */
    async settled(registrationId: string, count: number) {
      await vi.waitFor(
        () => expect(answered(registrationId).length).toBeGreaterThanOrEqual(count),
        wait,
      );
      await vi.waitFor(() => expect(outcomes).toHaveLength(accepted), wait);
      expect(outcomes.map(({ outcome }) => outcome)).toEqual(outcomes.map(() => "delivered"));
    },
    async stop() {
      relay.close();
      delivery.close();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
export type Relay = Awaited<ReturnType<typeof startRelay>>;

/**
 * RFC 8291 receiver for arbitrary device keys, written against the RFC (HMAC-based HKDF) and
 * not against src/push-crypto. It checks the RFC 8188 header and strips the record delimiter.
 */
export function openPush(encoded: string, privateKey: Buffer, authSecret: Buffer): Buffer {
  const body = Buffer.from(encoded, "base64url");
  if (body.readUInt32BE(16) !== 4096 || body[20] !== 65)
    throw new Error("Unexpected aes128gcm header");
  const receiver = createECDH("prime256v1");
  receiver.setPrivateKey(privateKey);
  const sender = body.subarray(21, 86);
  const hmac = (key: Buffer, value: Buffer) => createHmac("sha256", key).update(value).digest();
  const ikm = hmac(
    hmac(authSecret, receiver.computeSecret(sender)),
    Buffer.concat([
      Buffer.from("WebPush: info\0"),
      receiver.getPublicKey(),
      sender,
      Buffer.from([1]),
    ]),
  );
  const prk = hmac(body.subarray(0, 16), ikm);
  const key = hmac(prk, Buffer.from("Content-Encoding: aes128gcm\0\x01")).subarray(0, 16);
  const nonce = hmac(prk, Buffer.from("Content-Encoding: nonce\0\x01")).subarray(0, 12);
  const decipher = createDecipheriv("aes-128-gcm", key, nonce);
  decipher.setAuthTag(body.subarray(-16));
  const record = Buffer.concat([decipher.update(body.subarray(86, -16)), decipher.final()]);
  if (record.at(-1) !== 2) throw new Error("Missing last-record delimiter");
  return record.subarray(0, -1);
}

/** What the device stores at subscription time (P13 setTopicMap); the relay never sees it. */
export type TopicMap = Record<number, { label: string }>;

/**
 * Host stand-in for one app on one phone: its RFC 8291 keys, its signing key and the text
 * rule of the native decryptors (PushPolicy.java / PushPolicy.swift). The native code itself
 * runs only in the device stage.
 */
export async function createPhone(relay: Relay, platform: "android" | "ios"): Promise<Phone> {
  const signing = await generateKeyPair("ES256");
  return new Phone(relay, platform, signing.privateKey, await exportJWK(signing.publicKey));
}

export class Phone {
  pushToken: string;
  installationId = "";
  private readonly ecdh = createECDH("prime256v1");
  private readonly authSecret = randomBytes(16);

  constructor(
    private readonly relay: Relay,
    readonly platform: "android" | "ios",
    private readonly signingKey: CryptoKey,
    private readonly deviceSigningKey: JWK,
  ) {
    this.pushToken = `${platform}-token-${randomUUID()}`;
    this.ecdh.generateKeys();
  }

  /** The body of POST /push/installations: public halves only. */
  registration() {
    return {
      platform: this.platform,
      pushToken: this.pushToken,
      devicePublicKey: this.ecdh.getPublicKey().toString("base64url"),
      authSecret: this.authSecret.toString("base64url"),
      deviceSigningKey: this.deviceSigningKey,
    };
  }

  /** P3 device proof over the method, public URL, time and exact body bytes. */
  proof(method: string, path: string, body?: string): Promise<string> {
    return new SignJWT({
      htm: method,
      htu: `${this.relay.url}${path}`,
      iat: Math.floor(Date.now() / 1000),
      body_sha256: createHash("sha256")
        .update(body ?? "")
        .digest("base64url"),
      jti: randomUUID(),
    })
      .setProtectedHeader({ alg: "ES256", typ: "installation-proof+jwt" })
      .sign(this.signingKey);
  }

  /** Encrypted wire messages the fake provider holds for a push token of this phone. */
  wire(token = this.pushToken): { p: string; message: unknown }[] {
    return this.platform === "android"
      ? this.relay.sinks.android
          .filter(({ message }) => message.token === token)
          .map((message) => ({ p: message.message.data.p, message }))
      : this.relay.sinks.ios
          .filter((message) => message.token === token)
          .map((message) => ({ p: message.body.p, message }));
  }

  open(p: string): Buffer {
    return openPush(p, this.ecdh.getPrivateKey(), this.authSecret);
  }

  /** Decrypted P5 payloads, with the fixed padding checked on every one. */
  received(token = this.pushToken): PushPayload[] {
    return this.wire(token).map(({ p }) => {
      const plaintext = this.open(p);
      expect(plaintext).toHaveLength(512);
      return JSON.parse(plaintext.toString("utf8").trimEnd()) as PushPayload;
    });
  }

  activity(token = this.pushToken): PushPayload[] {
    return this.received(token).filter(({ kind }) => kind !== "challenge");
  }

  async challengeNonce(token = this.pushToken): Promise<string> {
    const challenges = () => this.received(token).filter(({ kind }) => kind === "challenge");
    await vi.waitFor(() => expect(challenges().length).toBeGreaterThan(0), wait);
    const latest = challenges().at(-1);
    if (latest?.kind !== "challenge") throw new Error("No challenge");
    expect(latest.registrationId).toBe(this.installationId);
    return latest.nonce;
  }

  /** The notification body the device builds from the stored kind and its local label. */
  text(payload: PushPayload, topics: TopicMap): string {
    const label = topics[payload.topicIndex]?.label;
    if (payload.kind === "challenge" || label === undefined)
      throw new Error("Not a displayable notification");
    return payload.kind === "inbox" ? "New item in your inbox" : `New message in ${label}`;
  }
}

/** One request to the relay's push API. A token, a device proof, both or neither. */
export async function push(
  relay: Relay,
  method: string,
  path: string,
  options: { json?: unknown; session?: AppSession; phone?: Phone } = {},
): Promise<Response> {
  const body = options.json === undefined ? undefined : JSON.stringify(options.json);
  const headers: Record<string, string> = {};
  if (body !== undefined) headers["content-type"] = "application/json";
  if (options.phone) headers["installation-proof"] = await options.phone.proof(method, path, body);
  const send = options.session?.fetch ?? fetch;
  return send(`${relay.url}${path}`, { method, headers, body });
}

export interface PushTopicInput {
  index: number;
  kind: "inbox" | "chat";
  topic: string;
  channel: string;
  sender?: string;
  expiresAt: number;
}

/** P3 + P4: create the installation, read the challenge push and (optionally) activate. */
export async function install(
  relay: Relay,
  session: AppSession,
  phone: Phone,
  options: { activate?: boolean } = {},
) {
  const created = await push(relay, "POST", "/push/installations", {
    json: phone.registration(),
    session,
    phone,
  });
  expect(created.status).toBe(201);
  const body = (await created.json()) as { installationId: string; challengeSent: boolean };
  expect(body.challengeSent).toBe(true);
  phone.installationId = body.installationId;
  if (options.activate !== false) await activate(relay, session, phone);
}

export async function activate(relay: Relay, session: AppSession, phone: Phone) {
  const response = await push(
    relay,
    "POST",
    `/push/installations/${phone.installationId}/activate`,
    {
      json: { nonce: await phone.challengeNonce() },
      session,
      phone,
    },
  );
  expect(response.status).toBe(204);
}

export async function putRegistration(
  relay: Relay,
  session: AppSession,
  phone: Phone,
  registrationId: string,
  input: { protocol?: "solid" | "lws"; storage?: string; topics: PushTopicInput[] },
  attach = false,
) {
  return push(relay, "PUT", `/push/registrations/${registrationId}`, {
    json: {
      installationId: phone.installationId,
      webId: session.webId,
      protocol: input.protocol ?? "solid",
      storage: input.storage ?? session.pod,
      topics: input.topics,
    },
    session,
    ...(attach ? { phone } : {}),
  });
}

/** Attach an empty registration and return its secret inbox URL (shown once, on creation). */
export async function createRegistration(
  relay: Relay,
  session: AppSession,
  phone: Phone,
  input: { protocol?: "solid" | "lws"; storage?: string } = {},
) {
  const registrationId = randomUUID();
  const created = await putRegistration(
    relay,
    session,
    phone,
    registrationId,
    { ...input, topics: [] },
    true,
  );
  expect(created.status).toBe(201);
  const { inbox } = (await created.json()) as { inbox: string };
  expect(inbox.startsWith(`${relay.url}/inbox/${registrationId}/`)).toBe(true);
  return { registrationId, inbox };
}

/**
 * P7 as the app runs it: create the pod's inbox container, register, subscribe the container at
 * the pod with a WebhookChannel2023 whose `sendTo` is the relay inbox, then store the channel
 * the pod returned. No `sender` is stored (P6's secret-only mode). CSS 7.2.0 does name one, but
 * its sender token has no DPoP `ath` claim and an issuer without the trailing slash of its own
 * discovery document, so the relay's P2 verifier answers such a delivery with 401.
 */
export async function subscribeInbox(relay: Relay, css: string, session: AppSession, phone: Phone) {
  const container = `${session.pod}inbox/`;
  const made = await session.fetch(container, { method: "PUT" });
  expect([201, 205]).toContain(made.status);
  await made.body?.cancel();
  const { registrationId, inbox } = await createRegistration(relay, session, phone);
  const subscribed = await session.fetch(`${css}/.notifications/WebhookChannel2023/`, {
    method: "POST",
    headers: { "content-type": "application/ld+json" },
    body: JSON.stringify({
      "@context": ["https://www.w3.org/ns/solid/notification/v1"],
      type: "http://www.w3.org/ns/solid/notifications#WebhookChannel2023",
      topic: container,
      sendTo: inbox,
      endAt: new Date(Date.now() + 7 * 86_400_000).toISOString(),
    }),
  });
  expect(subscribed.status).toBe(200);
  const channel = (await subscribed.json()) as { id: string; endAt: string; sender?: string };
  const refreshed = await putRegistration(relay, session, phone, registrationId, {
    topics: [
      {
        index: 0,
        kind: "inbox",
        topic: container,
        channel: channel.id,
        expiresAt: Date.parse(channel.endAt),
      },
    ],
  });
  expect(refreshed.status).toBe(200);
  // The inbox URL is returned on creation only.
  expect(await refreshed.json()).toEqual({ registrationId });
  return { registrationId, inbox, container, channel };
}

/** A new item in the pod's inbox container, written with the owner's token. */
export async function writeItem(session: AppSession, container: string): Promise<string> {
  const response = await session.fetch(container, {
    method: "POST",
    headers: { "content-type": "text/plain" },
    body: `item ${randomUUID()}`,
  });
  expect(response.status).toBe(201);
  await response.body?.cancel();
  return response.headers.get("location") as string;
}

/**
 * The end-to-end assertion: exactly `count` activity pushes reached the provider for this
 * phone's token, each decrypts with the device keys to the P5 inbox payload, and the device
 * turns each into the notification the spec defines.
 */
export function expectInboxPushes(phone: Phone, registrationId: string, count: number) {
  const pushes = phone.activity();
  expect(pushes).toHaveLength(count);
  for (const payload of pushes) {
    expect(payload).toEqual({
      v: 1,
      id: expect.stringMatching(/^[a-f0-9]{32}$/u),
      kind: "inbox",
      registrationId,
      topicIndex: 0,
      sentAt: expect.any(Number),
    });
    expect(phone.text(payload, { 0: { label: "Inbox" } })).toBe("New item in your inbox");
  }
  expect(new Set(pushes.map(({ id }) => id)).size).toBe(count);
  return pushes;
}
