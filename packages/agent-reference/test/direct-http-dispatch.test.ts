import {
  createGuardedFetch,
  type GuardOptions,
  ResponseBodyTooLargeError,
  SsrfError,
} from "@jeswr/guarded-fetch";
import { expect, it, vi } from "vitest";
import { DirectHttpBinding, DirectHttpTransportError } from "../src/bindings/direct-http.js";
import { controlsFixture, required } from "./helpers/runtime-controls.js";

const transport = vi.hoisted(() => ({
  fetch: vi.fn<NonNullable<GuardOptions["pinningFetch"]>>(),
  errors: [] as unknown[],
}));

// Exercise the real guard with a synthetic transport; no sockets or external DNS.
vi.mock("../src/bindings/direct-http-guarded-fetch.js", () => ({
  createDirectHttpGuardedFetch: (options: GuardOptions) => {
    const guarded = createGuardedFetch({
      ...options,
      pinningFetch: transport.fetch,
      dnsLookup: async () => [{ address: "1.1.1.1", family: 4 }],
    });
    return async (...args: Parameters<NonNullable<GuardOptions["pinningFetch"]>>) => {
      try {
        return await guarded(...args);
      } catch (error) {
        transport.errors.push(error);
        throw error;
      }
    };
  },
}));

it("records guard refusals as not sent, permits a later send and keeps dispatched failures uncertain", async () => {
  const f = await controlsFixture();
  const runtime = await f.make();
  let endpoint = "https://127.0.0.1/awp/exchange";
  const binding = new DirectHttpBinding({
    receive: runtime.receive.bind(runtime),
    endpointsFor: () => [endpoint],
    mayRepeatReply: runtime.mayRepeatReply.bind(runtime),
    transmit: runtime.transmit.bind(runtime),
  });
  try {
    const out = required((await f.start(runtime)).outbound[0]);
    const refused = await binding.send(out).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(SsrfError);
    expect(refused).toBe(transport.errors[0]);
    expect(transport.fetch).not.toHaveBeenCalled();
    expect(runtime.transmissions()).toMatchObject([
      { messageId: out.id, status: "not-sent", attempts: 1 },
    ]);

    endpoint = "https://peer.example/awp/exchange";
    transport.fetch.mockResolvedValueOnce(new Response(null, { status: 202 }));
    expect(await binding.send(out)).toMatchObject({ response: { status: 202 } });
    expect(runtime.transmissions()).toMatchObject([
      { messageId: out.id, status: "sent", attempts: 2 },
    ]);

    const failed = required((await f.start(runtime)).outbound[0]);
    transport.fetch.mockRejectedValue(new Error("connection lost after dispatch"));
    await expect(binding.send(failed)).rejects.toBeInstanceOf(DirectHttpTransportError);
    expect(runtime.transmissions()).toContainEqual(
      expect.objectContaining({ messageId: failed.id, status: "uncertain", attempts: 2 }),
    );
    expect(transport.fetch).toHaveBeenCalledTimes(3);

    const oversized = required((await f.start(runtime)).outbound[0]);
    transport.fetch.mockResolvedValue(new Response(new Uint8Array(1024 * 1024)));
    const tooLarge = await binding.send(oversized).catch((error: unknown) => error);
    expect(tooLarge).toBeInstanceOf(ResponseBodyTooLargeError);
    expect(tooLarge).toBe(transport.errors.at(-1));
    expect(runtime.transmissions()).toContainEqual(
      expect.objectContaining({ messageId: oversized.id, status: "uncertain", attempts: 1 }),
    );
    expect(transport.fetch).toHaveBeenCalledTimes(4);
  } finally {
    runtime.close();
  }
});
