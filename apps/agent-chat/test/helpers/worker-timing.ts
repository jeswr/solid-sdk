// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-21)
import { expect } from "vitest";
import type { Authorize, EngineOptions } from "../../src/engine/engine.js";
import { Session } from "../../src/engine/session.js";

const verified: Authorize = async (_bytes, _kind, challenge) => ({
  status: "verified",
  challenge,
});

async function maxMainThreadGap(work: () => Promise<void>) {
  // A timer cannot fire during a synchronous task or an uninterrupted microtask chain.
  let last = performance.now();
  let max = 0;
  const sample = () => {
    const now = performance.now();
    max = Math.max(max, now - last);
    last = now;
  };
  const timer = setInterval(sample, 5);
  try {
    await work();
    sample();
    return max;
  } finally {
    clearInterval(timer);
  }
}

export async function timeDemoFlows(openHost?: EngineOptions["openHost"]) {
  const session = new Session({ demoMode: true, commit: "worker-timing", openHost });
  const { engine } = session;
  const pending = () => {
    const request = engine.getState().pending?.request;
    if (!request) throw new Error("Expected a pending approval");
    return request;
  };
  const approve = () => engine.respond(pending().id, { kind: "approve" }, verified);
  const times: Record<string, number> = {};
  const flow = async (name: string, run: () => Promise<void>) => {
    times[name] = Math.round(await maxMainThreadGap(run));
  };
  try {
    await engine.ready;
    await engine.setup(await engine.draftSetup(), verified);
    await flow("Blocked upsell", async () => {
      await session.send("Find me running sneakers under $25");
      await session.choose("p:roadrunner", "size 8, grey", "Roadrunner Lite");
    });
    expect(engine.getState().activity.some(({ filter }) => filter === "blocked")).toBe(true);
    expect(pending().kind).toBe("approval");
    await flow("Set limit and pay", async () => {
      await engine.respond(
        pending().id,
        {
          kind: "limit",
          limit: {
            kind: "monthly",
            store: "store:stride",
            limit: { currency: "USD", minor: 10_000 },
          },
        },
        verified,
      );
    });
    expect(engine.getState().rules[0]?.used.minor).toBe(2000);
    await flow("Reorder socks", () => session.send("Reorder my usual socks"));
    expect(engine.getState().rules[0]?.used.minor).toBe(3200);
    await flow("Over-limit jacket", () => session.send("Buy the jacket"));
    expect(pending().limit).toMatchObject({ amount: 11_700, raising: true });
    await engine.respond(pending().id, { kind: "deny" }, verified);
    await flow("Mortgage, with income only", async () => {
      await session.send("Get a mortgage decision in principle");
      await session.send("Go with North Bank");
      await approve();
      await engine.respond(
        pending().id,
        { kind: "share-less", remove: ["deposit.balance"] },
        verified,
      );
      await approve();
    });
    expect(engine.getState().chats.flatMap(({ messages }) => messages)).toContainEqual(
      expect.objectContaining({ type: "offer", party: "North Bank", binding: false }),
    );
    return times;
  } finally {
    await engine.close();
  }
}
