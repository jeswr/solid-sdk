// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-37)
import { AgentRuntime, verifyLedger } from "@jeswr/agent-reference/host";
import { afterEach, expect, it, vi } from "vitest";
import { DISCARDED, type EngineSnapshot } from "../src/engine/host/persist.js";
import { PROVIDER } from "../src/engine/host/world.js";
import { trustStorage } from "./helpers/trust-storage.js";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("opens a checkpoint with 5,000 historical rows without reading those rows", async () => {
  const f = trustStorage();
  const create = AgentRuntime.create.bind(AgentRuntime);
  const spy = vi.spyOn(AgentRuntime, "create").mockImplementation(async (options) => {
    const runtime = await create(options);
    if (options.identity.party === PROVIDER) {
      for (let i = 0; i < 5_000; i++)
        options.ledger?.append({ type: "test-history" }, "2026-11-29T10:00:00Z");
    }
    return runtime;
  });
  const host = await f.open();
  await host.close();
  spy.mockRestore();
  const sealed = [...f.rows.keys()].filter((key) => key.startsWith("engine-ledger:"));
  expect(sealed.length).toBeGreaterThan(5_000);

  const before = f.countLedgerReads();
  const restored = await f.open();
  expect(restored.notices).toEqual([]);
  expect(f.countLedgerReads() - before).toBeLessThan(100);
  for (const key of sealed) expect(f.rows.has(key)).toBe(true);
  await restored.close();

  // An explicit history read can still verify the complete chain.
  const history = (await f.storage.load()).snapshot as EngineSnapshot;
  const entries = history.runtimes[PROVIDER]?.entries ?? [];
  expect(entries.length).toBeGreaterThan(5_000);
  expect(verifyLedger(entries).ok).toBe(true);

  const boundary = f.checkpoint().runtimes[PROVIDER]?.ledgerFrom;
  const boundaryRow = f.rows.get(`engine-ledger:${JSON.stringify([PROVIDER, boundary])}`);
  if (!boundary || !boundaryRow) throw new Error("Missing ledger boundary");
  Object.assign(boundaryRow, { prev: "changed" });
  const damaged = await f.open();
  expect(damaged.notices).toContain(DISCARDED);
  await damaged.close();
});
