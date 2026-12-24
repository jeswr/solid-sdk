// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it, vi } from "vitest";
import { bob, fixture, manager, memoryAccess, owner, root } from "../../test/roles-helpers.js";
import { readGrants, setGrants } from "./index.js";

const folder = `${root}a/b/c/`;
const above = [`${root}a/b/`, `${root}a/`, root];

/** A pod whose folders above `folder` are all there, with rules on the root alone. */
async function pod(model: "wac" | "acp") {
  const mem = memoryAccess(model);
  for (const url of [folder, ...above]) mem.attach(url);
  mem.attach(root, await fixture(model, root, [manager], true));
  return mem;
}

/** `fetch`, and how many requests in a row, each waiting for the one before, it was given. */
function counted(fetch: typeof globalThis.fetch) {
  const seen = { requests: 0, rounds: 0 };
  let round = 0;
  const wrapped: typeof globalThis.fetch = async (input, init) => {
    const mine = round + 1;
    seen.requests++;
    seen.rounds = Math.max(seen.rounds, mine);
    await new Promise((resolve) => setTimeout(resolve, 2));
    round = Math.max(round, mine);
    return fetch(input, init);
  };
  return { seen, fetch: wrapped };
}

describe("reading the access that comes from above", () => {
  // One folder at a time took two requests in a row for each of them, twice over for a write:
  // seconds before the first save on a server that is not nearby.
  it.each(["wac", "acp"] as const)("asks for every folder at once (%s)", async (model) => {
    const mem = await pod(model);
    const { seen, fetch } = counted(mem.fetch);
    const { grants } = await readGrants(folder, { ...mem.options, fetch });
    expect(grants).toMatchObject([{ role: "manager", inherited: true }]);
    // The folder, its access document, everything above, their access documents.
    expect(seen).toEqual({ requests: 8, rounds: 4 });
  });

  it("makes a new folder private without reading everything a second time", async () => {
    const mem = await pod("acp");
    const { seen, fetch } = counted(mem.fetch);
    const result = await setGrants([folder], [manager], {
      ...mem.options,
      fetch,
      webId: owner,
      kind: "folder",
      ownOnly: true,
    });
    expect(result.applied).toEqual([folder]);
    expect(new Headers(mem.writes()[0]?.init.headers).get("if-none-match")).toBe("*");
    expect(seen).toEqual({ requests: 9, rounds: 5 });
  });

  it("reads again before a write that rests on what is above", async () => {
    const mem = await pod("acp");
    let reads = 0;
    mem.intercept(async (url, init) => {
      if (url === `${root}.acr` && init.method !== "PUT" && ++reads === 2)
        mem.put(url, await fixture("acp", root, [manager], true), '"2"');
      return undefined;
    });
    const viewer = { agent: { type: "webid" as const, id: bob }, role: "viewer" as const };
    const result = await setGrants([folder], [{ ...viewer, inherited: false, source: folder }], {
      ...mem.options,
      webId: owner,
      kind: "folder",
      ownOnly: true,
    });
    // The caller's own Control comes only from the root, whose rules changed meanwhile.
    expect(result.failed[0]?.error).toMatchObject({ code: "conflict" });
    expect(mem.writes()).toEqual([]);
  });

  it.each([
    ["has no usable address", { link: '<x>; rel="acl"; anchor="y"' }],
    ["names two access documents", { link: '<x>; rel="acl", <y>; rel="acl"' }],
    ["keeps its access document elsewhere", { link: '<https://else.example/x>; rel="acl"' }],
  ])("refuses a folder above that %s", async (_, headers) => {
    const mem = await pod("acp");
    mem.heads.set(`${root}a/`, headers);
    await expect(readGrants(folder, mem.options)).rejects.toMatchObject({
      name: expect.any(String),
    });
  });

  it("passes on a failure met while asking ahead, and is not troubled by one it never needs", async () => {
    const mem = await pod("wac");
    const failure = new TypeError("Failed to fetch");
    const failing = (at: string) =>
      vi.fn<typeof globalThis.fetch>(async (input, init) => {
        if (String(input) === at) throw failure;
        return mem.fetch(input, init);
      });
    await expect(readGrants(folder, { ...mem.options, fetch: failing(`${root}a/`) })).rejects.toBe(
      failure,
    );
    mem.attach(`${root}a/b/`, await fixture("wac", `${root}a/b/`, [manager], true));
    const { grants } = await readGrants(folder, { ...mem.options, fetch: failing(`${root}a/`) });
    expect(grants).toMatchObject([{ role: "manager" }]);
  });
});
