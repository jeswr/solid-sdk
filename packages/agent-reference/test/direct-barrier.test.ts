// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06e-b)
import { expect, it, vi } from "vitest";
import { DirectBus } from "../src/bindings/direct.js";
import { controlsFixture, required, sender } from "./helpers/runtime-controls.js";

async function queued() {
  const f = await controlsFixture();
  const from = await f.make();
  const { runtime: to } = await f.cast.runtime(sender.name, [f.handler]);
  const out = required((await f.start(from)).outbound[0]);
  const bus = new DirectBus().register(to).send(from, [out]);
  return { bus, from, to, out };
}

it("awaits the barrier and checks permission again before delivering", async () => {
  const { bus, to } = await queued();
  const receive = vi.spyOn(to, "receive");
  let release: () => void = () => {
    throw new Error("The barrier was not installed");
  };
  const waiting = new Promise<void>((resolve) => {
    release = resolve;
  });
  const permit = vi.fn((): boolean | Promise<unknown> => false).mockReturnValueOnce(waiting);
  const run = bus.run(undefined, permit);
  expect(permit).toHaveBeenCalledTimes(1);
  expect(receive).not.toHaveBeenCalled();
  release();
  expect(await run).toEqual({ steps: 0, bounded: false });
  expect(permit).toHaveBeenCalledTimes(2);
  expect(receive).not.toHaveBeenCalled();
  expect(bus.trace).toMatchObject([{ disposition: "dropped-in-transit" }]);
});

it("can deliver after a barrier clears", async () => {
  const { bus, to } = await queued();
  const receive = vi.spyOn(to, "receive");
  const permit = vi.fn((): boolean | Promise<unknown> => true).mockResolvedValueOnce(undefined);
  await bus.run(undefined, permit);
  expect(permit).toHaveBeenCalledTimes(2);
  expect(receive).toHaveBeenCalledTimes(1);
});

it("checks the target selected by the interceptor", async () => {
  const { bus, from, to } = await queued();
  const receive = vi.spyOn(from, "receive");
  const result = await bus.run(
    () => ({ redirect: from }),
    (hop) => hop.to === to,
  );
  expect(result.steps).toBe(0);
  expect(receive).not.toHaveBeenCalled();
  expect(bus.trace).toMatchObject([{ to: from.identity.actor, disposition: "dropped-in-transit" }]);
});

it.each([
  undefined,
  1,
  {},
  Promise.resolve(),
])("bounds checks and refuses invalid permission %s", async (value) => {
  const { bus, to } = await queued();
  const receive = vi.spyOn(to, "receive");
  const permit = vi.fn(() => value as boolean | Promise<unknown>);
  // Fail promptly even if the implementation has an unbounded microtask loop.
  permit.mockImplementation(() => {
    if (permit.mock.calls.length > 32) throw new Error("delivery checks were not bounded");
    return value as boolean | Promise<unknown>;
  });
  expect((await bus.run(undefined, permit)).steps).toBe(0);
  if (!(value instanceof Promise)) expect(permit).toHaveBeenCalledTimes(1);
  expect(receive).not.toHaveBeenCalled();
});
