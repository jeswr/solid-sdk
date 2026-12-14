// AUTHORED-BY Codex GPT-6

import { StorageError } from "@jeswr/storage-client";
import { createLwsBackend } from "@jeswr/storage-client/lws";
import { createSolidBackend } from "@jeswr/storage-client/solid";
import { expect, test, vi } from "vitest";
import { storageCases } from "./cases.js";
import { evaluateCase } from "./harness.js";
import { jsonLdDataset } from "./jsonld.js";
import { memoryTarget } from "./targets/memory.js";

const scenarios = storageCases.filter((scenario) =>
  /^SC-RDF-(turtle|jsonld|jsonld-dataset)$/.test(scenario.id),
);

test("all JSON-LD round trips are in the conformance catalog", () => {
  expect(scenarios.map((item) => item.id)).toEqual([
    "SC-RDF-turtle",
    "SC-RDF-jsonld",
    "SC-RDF-jsonld-dataset",
  ]);
});

test.each(
  scenarios,
)("$id requires successful JSON-LD writes on both memory protocols", async (scenario) => {
  for (const protocol of ["solid", "lws"] as const) {
    const target = await memoryTarget(protocol).start();
    try {
      expect(target.jsonLdWrites).toBe(true);
      await scenario.run(target);
    } finally {
      await target.stop();
    }
  }
});

test.each(
  scenarios.flatMap((scenario) =>
    ["refused", "network", "corrupt", "wrong-media-type", "stale-write"].map((fault) => ({
      scenario,
      fault,
    })),
  ),
)("$scenario.id rejects a $fault JSON-LD writer", async ({ scenario, fault }) => {
  const target = await memoryTarget("solid").start();
  const writeRdf = target.storage.writeRdf.bind(target.storage);
  const writer = vi.spyOn(target.storage, "writeRdf").mockImplementation((url, dataset, opts) => {
    if (opts.contentType !== "application/ld+json") return writeRdf(url, dataset, opts);
    if (fault === "refused") throw new StorageError("unsupported", { method: "PUT", url });
    if (fault === "network") throw new StorageError("network", { method: "PUT", url });
    if (fault === "corrupt") return writeRdf(url, [], opts);
    if (fault === "wrong-media-type")
      return writeRdf(url, dataset, { ...opts, contentType: "text/turtle" });
    return writeRdf(url, dataset, { ...opts, ifMatch: "*" });
  });
  try {
    await expect(scenario.run(target)).rejects.toThrow();
    expect(writer.mock.calls.some(([, , opts]) => opts.contentType === "application/ld+json")).toBe(
      true,
    );
  } finally {
    await target.stop();
  }
});

test.each(
  scenarios,
)("$id exercises both HTTP adapters over the public memory transport", async (scenario) => {
  for (const protocol of ["solid", "lws"] as const) {
    const target = await memoryTarget(protocol).start();
    const requests: Request[] = [];
    const fetch: typeof globalThis.fetch = async (input, init) => {
      const request = new Request(input, init);
      requests.push(request);
      const response = await target.fetch(input, init);
      if (request.headers.get("if-none-match") === response.headers.get("etag") && response.ok) {
        await response.body?.cancel();
        return new Response(null, { status: 304, headers: response.headers });
      }
      return response;
    };
    const backend = protocol === "solid" ? createSolidBackend : createLwsBackend;
    const storage = backend({ root: target.root, fetch });
    // Only seed through memory. Every read, conditional write and failure uses the HTTP backend.
    storage.create = target.storage.create.bind(target.storage);
    try {
      await scenario.run({
        ...target,
        storage,
        fetch,
        jsonLdWrites: false,
        requestCount: () => requests.length,
      });
      const puts = requests.filter(
        (r) => r.method === "PUT" && r.headers.get("content-type") === "application/ld+json",
      );
      expect(puts.length).toBeGreaterThanOrEqual(2);
      for (const put of puts) {
        expect(put.headers.get("if-match")).toBeTruthy();
        const body = await put.text();
        expect(body).not.toContain('"@context"');
        expect(JSON.parse(body)).toBeInstanceOf(Array);
      }
    } finally {
      await target.stop();
    }
  }
});

test.each([
  "solid",
  "lws",
] as const)("%s 415 is reported as a failed JSON-LD write, never a skip", async (protocol) => {
  const target = await memoryTarget(protocol).start();
  let puts = 0;
  let before: string | null = null;
  let url = "";
  const fetch: typeof globalThis.fetch = async (input, init) => {
    if (init?.method !== "PUT") return target.fetch(input, init);
    puts++;
    url = String(input);
    const headers = new Headers(init.headers);
    expect(headers.get("content-type")).toBe("application/ld+json");
    before = headers.get("if-match");
    return new Response(null, { status: 415 });
  };
  const storage = (protocol === "solid" ? createSolidBackend : createLwsBackend)({
    root: target.root,
    fetch,
  });
  storage.create = target.storage.create.bind(target.storage);
  try {
    expect(
      await evaluateCase(jsonLdDataset, { ...target, storage, fetch }, storage.features),
    ).toMatchObject([{ status: "fail", reason: "server-rejected:jsonld" }]);
    expect(puts).toBe(1);
    expect(before).toBeTruthy();
    const unchanged = await target.storage.read(url);
    expect(unchanged.etag).toBe(before);
    expect(await unchanged.text()).toBe("");
  } finally {
    await target.stop();
  }
});
