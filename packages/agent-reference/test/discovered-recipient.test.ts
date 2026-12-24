// AUTHORED-BY Claude Opus 5.6 (sst-ans.290)
import { expect, it } from "vitest";
import { type PinnedKey, TrustStore } from "../src/mechanisms/trust.js";
import { controlsFixture, principal, required, sender } from "./helpers/runtime-controls.js";

/** A receiver that holds no pin for the sender; a directory vouches for the sender's key. */
async function fixture(window: Partial<PinnedKey> = {}) {
  const f = await controlsFixture();
  const data = required(f.cast.trust.get(principal.name));
  const key = required(data.keys.find((k) => k.role === "actor" && k.subject === sender.actor));
  const trust = await TrustStore.load({ ...data, keys: data.keys.filter((k) => k !== key) });
  const runtime = await f.make({
    trust,
    gates: {
      sink: f.trace.sink(principal.name),
      // The own list accepts the party, so only its unpinned key can stop a message to it.
      resolver: f.cast.ownListResolver(principal.name, await TrustStore.load(data)),
      webId: {
        resolve: async () => ({ ok: true, key: { ...key, ...window } }),
        recipient: async () => undefined,
      },
    },
  });
  return { ...f, runtime };
}

it("answers a sender whose key a directory verified, in that conversation only", async () => {
  const f = await fixture();
  const answered = await f.runtime.receive(await f.signed(1));
  expect(answered).toMatchObject({ disposition: "accepted", admitted: true });
  expect(answered.outbound).toHaveLength(1);
  expect(answered.outbound[0]?.message.to).toMatchObject({ actor: sender.actor });

  const elsewhere = await f.start(f.runtime);
  expect(elsewhere).toMatchObject({ reason: "not-authorised", outbound: [] });
});

it("does not answer once the verified key's window has closed", async () => {
  const f = await fixture({ validUntil: "2026-11-13T09:00:01.000Z" });
  const answer = required(f.onInvoke.getMockImplementation());
  f.onInvoke.mockImplementationOnce((ctx) => {
    f.advance(1000);
    return answer(ctx);
  });
  const result = await f.runtime.receive(await f.signed(1));
  expect(f.onInvoke).toHaveBeenCalledOnce();
  expect(result.outbound).toEqual([]);
});
