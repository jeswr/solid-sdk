// AUTHORED-BY Claude Fable 5.2
import { DataFactory } from "n3";
import { expect, it, vi } from "vitest";
import { Provenance } from "../provenance.js";
import { createFakeTwoWayAdapter, createMemorySyncPod } from "./fake-platform.js";
import { runTwoWaySync } from "./runner.js";

// The real bound is 1,000 sources per run; a small one keeps this fixture tiny.
vi.mock("../import-session.js", async (original) => ({
  ...(await original<typeof import("../import-session.js")>()),
  MAX_RUN_SOURCES: 2,
}));

it("bounds the sources recorded on the outbound activity without dropping any item", async () => {
  const pod = createMemorySyncPod();
  const { adapter, platform } = createFakeTwoWayAdapter("account");
  for (const name of ["a", "b", "c"]) await pod.put(`account/items/${name}.ttl`, name);
  const report = await runTwoWaySync(
    adapter,
    { account: "account", writeBack: true },
    { podWriter: pod.writer, sourceAuth: { fetch: vi.fn() }, scopes: ["fake:write"] },
  );
  expect(report.outbound.created).toBe(3);
  expect(platform.items.size).toBe(3);
  const [url, stored] =
    [...pod.documents].find(([key]) => /\/account\/outbound-[^/]+\.ttl$/.test(key)) ?? [];
  expect(new Provenance(`${url}#activity`, stored?.dataset as never, DataFactory).used.size).toBe(
    2,
  );
});
