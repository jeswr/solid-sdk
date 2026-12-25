// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import { bob, fixture, manager, memoryAccess, owner, root } from "../../test/roles-helpers.js";
import { setGrants } from "./index.js";

const folder = `${root}a/b/`;

/** A pod whose folders above `folder` are all there, with rules on the root alone. */
async function pod(model: "wac" | "acp") {
  const mem = memoryAccess(model);
  for (const url of [folder, `${root}a/`, root]) mem.attach(url);
  mem.attach(root, await fixture(model, root, [manager], true));
  return mem;
}

// Between planning and writing, everything above was read a second time, one folder after the
// other: seconds before the first save on a server that is not nearby.
describe("making a new folder private", () => {
  it.each(["wac", "acp"] as const)("reads what is above it once (%s)", async (model) => {
    const mem = await pod(model);
    const result = await setGrants([folder], [manager], {
      ...mem.options,
      webId: owner,
      kind: "folder",
      ownOnly: true,
    });
    expect(result.applied).toEqual([folder]);
    // The write itself still refuses rules that appeared meanwhile.
    expect(new Headers(mem.writes()[0]?.init.headers).get("if-none-match")).toBe("*");
    const asked = mem.calls.map(({ url, init }) => `${init.method ?? "GET"} ${url}`);
    expect(new Set(asked).size).toBe(asked.length);
  });

  it("reads it again before a write that rests on it", async () => {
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
});
