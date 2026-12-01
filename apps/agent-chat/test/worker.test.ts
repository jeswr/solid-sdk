// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-21)
import { expect, it, vi } from "vitest";
import { EngineHost } from "../src/engine/host/host.js";
import { type Authorize, signingChallenge } from "../src/engine/host/persist.js";
import type { ClientEndpoint, FromHost, ToHost } from "../src/engine/worker/protocol.js";
import { openBrowserHost, WorkerHost } from "../src/engine/worker/proxy.js";
import { channelWorker } from "./helpers/worker.js";

const options = { demoMode: true, commit: "worker-test" };
const verified: Authorize = async (_bytes, _kind, challenge) => ({
  status: "verified",
  challenge,
});

it("falls back to the in-thread host when Worker is unavailable", async () => {
  vi.stubGlobal("Worker", undefined);
  const create = vi.fn<() => Worker>();
  try {
    const host = await openBrowserHost(options, create);
    try {
      expect(host).toBeInstanceOf(EngineHost);
      expect(create).not.toHaveBeenCalled();
      await host.setMandate(await host.mandateDraft(), verified);
      expect(host.hasMandate).toBe(true);
    } finally {
      await host.close();
    }
  } finally {
    vi.unstubAllGlobals();
  }
});

it("round-trips a digest-bound ceremony and forwards only its verdict", async () => {
  const outbound: ToHost[] = [];
  const host = await WorkerHost.open(
    channelWorker(undefined, (message) => outbound.push(message)),
    {
      ...options,
      demoMode: false,
    },
  );
  try {
    const draft = await host.mandateDraft();
    await expect(host.setMandate(draft)).rejects.toMatchObject({ name: "AuthorizationError" });
    await expect(
      host.setMandate(draft, async () => ({ status: "failed", reason: "Cancelled at the window" })),
    ).rejects.toThrow("Cancelled at the window");
    await expect(
      host.setMandate(draft, async () => ({ status: "verified", challenge: "wrong challenge" })),
    ).rejects.toThrow("could not be verified");
    expect(host.hasMandate).toBe(false);

    const authorize = vi.fn<Authorize>(async (bytes, kind, challenge) => {
      expect(kind).toBe("awp-mandate+jws");
      expect(await signingChallenge(bytes)).toBe(challenge);
      expect(JSON.parse(new TextDecoder().decode(bytes))).toHaveLength(2);
      return { status: "verified", challenge, assertion: "private-passkey-assertion" };
    });
    await host.setMandate(draft, authorize);
    expect(authorize).toHaveBeenCalledOnce();
    expect(host.hasMandate).toBe(true);
    const result = outbound.filter((message) => message.type === "verification").at(-1);
    expect(result?.result).toEqual({
      status: "verified",
      challenge: authorize.mock.calls[0]?.[2],
    });
    expect(await host.exportRecords()).toMatchObject({
      mode: "passkey",
      publicKey: { kty: "EC", crv: "P-256" },
      records: expect.any(Array),
    });
    expect(JSON.stringify(await host.exportRecords())).not.toMatch(/"d":/);
    expect(JSON.stringify(outbound)).not.toContain("private-passkey-assertion");

    expect(() => host.chooseVariant("p:roadrunner", "invalid")).toThrow("invalid variant");
    expect(host.chooseVariant("p:roadrunner", "size 8, grey")).toBe("size 8, grey");
    expect(() => host.describeProduct("invalid")).toThrow("unknown product");
  } finally {
    await host.close();
  }
  await expect(host.tools.explainRules()).rejects.toThrow("closed");
});

it("handles Stop while a verification is outstanding and refuses the stale reply", async () => {
  const host = await WorkerHost.open(channelWorker(), options);
  try {
    await host.setMandate(await host.mandateDraft());
    await host.tools.buyProduct("p:socks");
    const [ask] = host.pending();
    if (!ask) throw new Error("Missing payment approval");

    let enter!: () => void;
    let release!: () => void;
    const entered = new Promise<void>((resolve) => {
      enter = resolve;
    });
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const answer = host.answerApproval(ask, "approve", async (_bytes, _kind, challenge) => {
      enter();
      await held;
      return { status: "verified", challenge };
    });
    const refused = expect(answer).rejects.toThrow();
    await entered;
    await host.stop();
    expect(host.stopped).toBe(true);
    expect(host.pending()).toEqual([]);
    release();
    await refused;
    expect(host.receipts()).toEqual([]);
    await host.resume(verified);
    expect(host.stopped).toBe(false);
  } finally {
    await host.close();
  }
});

it("rejects a failed open and terminates a worker that fails during a request", async () => {
  await expect(
    WorkerHost.open(
      channelWorker(async () => {
        throw new Error("open failed");
      }),
      options,
    ),
  ).rejects.toThrow("open failed");

  const events = new EventTarget();
  const channel = channelWorker();
  const terminate = vi.fn(() => channel.terminate());
  const endpoint: ClientEndpoint = {
    ...channel,
    addEventListener(type: string, listener: (event: MessageEvent<FromHost>) => void) {
      if (type === "message") channel.addEventListener(type, listener);
      else events.addEventListener(type, listener as EventListener);
    },
    terminate,
  };
  vi.stubGlobal("Worker", function FakeWorker() {});
  try {
    const host = await openBrowserHost(options, () => endpoint as unknown as Worker);
    const update = vi.fn();
    host.subscribe(update);
    const read = host.tools.explainRules();
    events.dispatchEvent(new Event("messageerror"));
    await expect(read).rejects.toThrow("worker stopped");
    expect(host).toMatchObject({ readOnly: true, halted: true, stopped: true });
    expect(host.notices[0]).toMatch(/Reload/);
    expect(terminate).toHaveBeenCalledOnce();
    expect(update).toHaveBeenCalledOnce();
    await host.close();
  } finally {
    vi.unstubAllGlobals();
  }
});
