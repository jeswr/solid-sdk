// AUTHORED-BY Claude Opus 5.6
// "Make private" in Permissions took the public Read off the account's own groups folder, which
// ended every share made with a group (review round 2, finding 1).
import { createPodClient } from "@jeswr/storage-client";
import { GROUP_UNSAFE, GroupDirectory } from "@jeswr/suite-groups";
import { describe, expect, it } from "vitest";
import {
  type AgentRow,
  applyRevoke,
  isGroupsFolderGrant,
  loadPermissions,
  type PermissionLine,
  planRevoke,
  splitGroupsFolder,
} from "../src/apps/home/lib/permissions";
import { GROUPS_STAY_PUBLIC, revokeCopy } from "../src/apps/home/lib/permissions/view";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { buildDemoSeed, DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/seed";

const GROUPS = `${DEMO_ROOT}groups/`;
const NOW = Date.UTC(2026, 10, 1);

async function setup() {
  const pod = createDemoPod({ root: DEMO_ROOT, seed: await buildDemoSeed(NOW) });
  const options = { fetch: pod.fetch, storage: DEMO_ROOT, webId: DEMO_WEBID };
  const { storage } = await createPodClient({ fetch: pod.fetch, storage: DEMO_ROOT });
  const directory = new GroupDirectory({ storage, fetch: pod.fetch, webId: DEMO_WEBID });
  const snapshot = () => loadPermissions(options);
  const acl = async () => (await pod.fetch(`${GROUPS}.acl`)).text();
  return { options, directory, snapshot, acl };
}
const publicRow = (rows: AgentRow[]) => rows.find((row) => row.kind === "public") as AgentRow;

describe("Make private and the groups folder on the demo pod", () => {
  it("removes other public access, never writes the groups folder's rules, and keeps groups working", async () => {
    const { options, directory, snapshot, acl } = await setup();
    const before = await snapshot();
    const rules = await acl();
    expect(publicRow(before.rows).lines.length).toBeGreaterThan(1);
    const plan = planRevoke(before, "make-private", DEMO_ROOT);
    expect(plan.changes.length).toBeGreaterThan(0);
    expect(plan.changes.filter((c) => (c.source + c.resource).includes("/groups/"))).toEqual([]);
    await applyRevoke(plan, options);
    expect(await acl()).toBe(rules);
    const left = publicRow((await snapshot()).rows);
    expect(splitGroupsFolder(left, DEMO_ROOT)).toEqual({
      row: { ...left, lines: [] },
      groups: left.lines,
    });
    expect((await directory.list()).map((group) => group.name)).toEqual(["Family", "Garden team"]);
  });
  it("repairs an account an earlier version broke", async () => {
    const { options, directory, snapshot } = await setup();
    const { groups } = splitGroupsFolder(publicRow((await snapshot()).rows), DEMO_ROOT);
    // What "Make private" used to do.
    for (const line of groups) await applyRevoke(planRevoke(line, "line"), options);
    await expect(directory.list()).rejects.toThrow(GROUP_UNSAFE);
    expect(await directory.repairable()).toBe(true);
    await directory.repairAccess();
    expect((await directory.list()).map((group) => group.name)).toEqual(["Family", "Garden team"]);
    const after = splitGroupsFolder(publicRow((await snapshot()).rows), DEMO_ROOT).groups;
    expect(after.flatMap((line) => line.modes)).toEqual(["read"]);
  });
});

describe("which grants are the groups folder's own", () => {
  const root = "https://pod.test/me/";
  const at = (url: string, more = {}) => ({ url, system: "wac" as const, ...more });
  const line = (...urls: string[]): PermissionLine => ({
    key: urls.join(),
    dataType: undefined,
    domainId: "other",
    role: "viewer",
    modes: ["read"],
    inherited: false,
    resources: urls.map((url) => ({
      url,
      isContainer: url.endsWith("/"),
      modes: ["read"],
      inherited: false,
      source: `${url}.acl`,
      node: `${url}.acl#public`,
      subject: { kind: "public" },
      system: "wac",
    })),
  });
  const row = (kind: AgentRow["kind"], ...lines: PermissionLine[]): AgentRow => ({
    key: kind,
    id: kind,
    kind,
    lines,
  });
  it("takes only what is set inside this storage's groups folder", () => {
    expect(isGroupsFolderGrant(at(`${root}groups/`), root)).toBe(true);
    expect(isGroupsFolderGrant(at(`${root}groups/team.ttl`), root)).toBe(true);
    for (const other of [
      at(`${root}groups-old/`),
      at(`${root}docs/groups/`),
      at("https://pod.test/groups/"),
      // Set on the whole pod: leaving it would leave everything public.
      at(`${root}groups/`, { inheritedFrom: root }),
      at(`${root}groups/`, { system: "acp" }),
      { url: `${root}groups/` },
    ])
      expect(isGroupsFolderGrant(other, root)).toBe(false);
  });
  it("splits a public row, but never a person's", () => {
    const own = line(`${root}groups/`);
    const mixed = line(`${root}groups/team.ttl`, `${root}docs/a.ttl`);
    expect(splitGroupsFolder(row("public", own, mixed), root)).toEqual({
      row: row("public", mixed),
      groups: [own],
    });
    expect(splitGroupsFolder(row("authenticated", mixed), root).groups).toEqual([]);
    expect(splitGroupsFolder(row("person", own), root).groups).toEqual([]);
    // One line can cover both: only the part outside the groups folder is taken.
    const plan = planRevoke(row("public", own, mixed), "make-private", root);
    expect(plan.changes.map((change) => change.resource)).toEqual([`${root}docs/a.ttl`]);
  });
  it("says in the question that the groups folder stays public", () => {
    const copy = revokeCopy(row("public", line(`${root}groups/`), line(`${root}a/`)), root);
    expect(copy.description).toBe(
      `Remove all other public and signed-in access. People, groups and apps you've shared with will keep their access. You can share again later. ${GROUPS_STAY_PUBLIC}`,
    );
    expect(revokeCopy(row("public", line(`${root}a/`)), root).description).toBe(
      "Remove all public and signed-in access. People, groups and apps you've shared with will keep their access. You can share again later.",
    );
  });
});
