// AUTHORED-BY Codex GPT-6.1-Sol

import { writeWac } from "@jeswr/pod-access";
import { readGrants } from "@jeswr/pod-access/roles";
import { createMemoryCache } from "@jeswr/storage-capabilities/cache";
import { createPodClient } from "@jeswr/storage-client";
import { GroupDirectory } from "@jeswr/suite-groups";
import { expect, it, vi } from "vitest";
import { applySharing, loadSharing, toGrants } from "../src/apps/drive/lib/sharing/adapter";
import { sharingSummary } from "../src/apps/drive/state/access";
import { applyRevoke, loadPermissions, planRevoke } from "../src/apps/home/lib/permissions";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { buildDemoSeed, DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/seed";
import { familySpaces } from "../src/shell/groups/family-spaces";
import { shareSubtitle } from "../src/shell/lib/share-options";
import { WacSharingAdapter } from "../src/shell/share/wac-adapter";

it("persists a group grant, preserves it across person edits, lists and revokes it in Permissions", async () => {
  const pod = createDemoPod({
    root: DEMO_ROOT,
    seed: await buildDemoSeed(Date.now(), { calendar: false }),
  });
  const session = { storageUrl: DEMO_ROOT, fetch: pod.fetch, webId: DEMO_WEBID };
  const { storage } = await createPodClient({
    storage: DEMO_ROOT,
    fetch: pod.fetch,
    capabilities: createMemoryCache(),
  });
  const notify = vi.fn().mockResolvedValue({ delivered: true, inbox: null });
  const directory = new GroupDirectory({ storage, fetch: pod.fetch, webId: DEMO_WEBID }, notify);
  expect((await directory.list()).map((group) => group.name)).toEqual(["Family", "Garden team"]);
  const group = await directory.create("Book club", ["https://bob.example.org/#me"]);
  const file = `${DEMO_ROOT}drive/notes.md`;
  await directory.share(group.id, file, "viewer");
  const first = await loadSharing(session, file);
  expect(first.state.groups).toEqual([group.id]);
  expect(sharingSummary(first.state, DEMO_WEBID)).toBe("Shared with groups");
  expect(
    shareSubtitle({
      people: [],
      groups: [group.id],
      general: { mode: "restricted" },
      canManage: true,
    }),
  ).toBe("Shared with groups");
  const selection = {
    ...first.state,
    people: [
      ...first.state.people,
      { webId: "https://carol.example/#me", role: "viewer" as const },
    ],
  };
  expect(toGrants(session, first, selection)?.grants).toEqual(
    expect.arrayContaining([expect.objectContaining({ agent: { type: "group", id: group.id } })]),
  );
  await applySharing(session, first, selection);
  const snapshot = await loadPermissions({
    fetch: pod.fetch,
    storage: DEMO_ROOT,
    webId: DEMO_WEBID,
  });
  const row = snapshot.rows.find((row) => row.kind === "group" && row.id === group.id);
  expect(row?.lines.flatMap((line) => line.resources.map((resource) => resource.url))).toContain(
    file,
  );
  const adapter = new WacSharingAdapter({ fetch: pod.fetch, webId: DEMO_WEBID });
  await adapter.load(file, new AbortController().signal);
  await adapter.setPerson(file, "https://dana.example/#me", "viewer");
  expect((await readGrants(file, { fetch: pod.fetch, root: DEMO_ROOT })).grants).toEqual(
    expect.arrayContaining([expect.objectContaining({ agent: { type: "group", id: group.id } })]),
  );
  if (!row) throw new Error("Missing group row");
  await applyRevoke(planRevoke(row, "all"), {
    fetch: pod.fetch,
    storage: DEMO_ROOT,
    webId: DEMO_WEBID,
  });
  expect(
    (await readGrants(file, { fetch: pod.fetch, root: DEMO_ROOT })).grants.some(
      (grant) => grant.agent.type === "group",
    ),
  ).toBe(false);
  await directory.removeMember(group.id, "https://bob.example.org/#me");
  await directory.delete(await directory.grants(group.id));
  expect((await directory.list()).some((item) => item.id === group.id)).toBe(false);
});

it("creates actual Family calendar, photo and task resources and grants the group access", async () => {
  const pod = createDemoPod({
    root: DEMO_ROOT,
    seed: await buildDemoSeed(Date.now(), { calendar: false }),
  });
  const session = { storageUrl: DEMO_ROOT, fetch: pod.fetch, webId: DEMO_WEBID };
  const { storage } = await createPodClient({
    storage: DEMO_ROOT,
    fetch: pod.fetch,
    capabilities: createMemoryCache(),
  });
  const directory = new GroupDirectory(
    { storage, fetch: pod.fetch, webId: DEMO_WEBID },
    vi.fn().mockResolvedValue({ delivered: true, inbox: null }),
  );
  const group = await directory.create("Family Two", []);
  const spaces = familySpaces(session, ["calendar", "photos", "tasks"], "editor");
  await directory.setupFamily(group.id, spaces);
  const state = JSON.parse(
    await (await storage.read(`${DEMO_ROOT}settings/group-sharing/state.json`)).text(),
  );
  const [calendar, events] = state.spaces[JSON.stringify([group.id, "calendar"])];
  // A fresh, uniquely named calendar: never the fixed calendar/family.ttl.
  expect(calendar).toMatch(/calendar\/family-[0-9a-f-]{36}\.ttl$/);
  expect(events).toBe(calendar.replace(/\.ttl$/, "/"));
  expect(pod.has(calendar)).toBe(true);
  expect(pod.has(`${DEMO_ROOT}calendar/family.ttl`)).toBe(false);
  expect(pod.has(`${DEMO_ROOT}photos/albums/family.ttl`)).toBe(true);
  expect(pod.has(`${DEMO_ROOT}tasks/projects/family.ttl`)).toBe(true);
  const calendarGrants = await readGrants(events, {
    fetch: pod.fetch,
    root: DEMO_ROOT,
    kind: "folder",
  });
  expect(calendarGrants.grants).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ agent: { type: "group", id: group.id }, role: "editor" }),
    ]),
  );
});

async function familyFixture() {
  const pod = createDemoPod({
    root: DEMO_ROOT,
    seed: await buildDemoSeed(Date.now(), { calendar: false }),
  });
  const session = { storageUrl: DEMO_ROOT, fetch: pod.fetch, webId: DEMO_WEBID };
  const { storage } = await createPodClient({
    storage: DEMO_ROOT,
    fetch: pod.fetch,
    capabilities: createMemoryCache(),
  });
  const directory = new GroupDirectory(
    { storage, fetch: pod.fetch, webId: DEMO_WEBID },
    vi.fn().mockResolvedValue({ delivered: true, inbox: null }),
  );
  return { pod, session, storage, directory };
}

it("never adopts or grants an existing private calendar/family/ events folder", async () => {
  const { pod, session, storage, directory } = await familyFixture();
  const existing = await storage.create(`${DEMO_ROOT}calendar/`, null, {
    name: "family",
    kind: "container",
  });
  const group = await directory.create("Family Three", []);
  await directory.setupFamily(group.id, familySpaces(session, ["calendar"], "viewer"));
  const grants = await readGrants(existing.url, {
    fetch: pod.fetch,
    root: DEMO_ROOT,
    kind: "folder",
  });
  expect(grants.grants.some((grant) => grant.agent.type === "group")).toBe(false);
  expect(pod.has(`${DEMO_ROOT}calendar/family.ttl`)).toBe(false);
});

it("refuses a Family Tasks space when the Tasks folder lets others append (raw ACL modes)", async () => {
  const { pod, session, directory } = await familyFixture();
  const tasks = `${DEMO_ROOT}tasks/`;
  // Owner management plus Append (folder and defaults) for every signed-in agent: Append maps to
  // no role, so a role projection hides it; the raw modes do not.
  const body = await writeWac(
    {
      denials: [],
      grants: [
        {
          who: [[{ kind: "agent", webId: DEMO_WEBID }]],
          modes: new Set(["read", "write", "control"]),
          except: [],
          appliesTo: "both",
          source: { url: `${tasks}.acl`, node: `${tasks}.acl#owner` },
        },
        {
          who: [[{ kind: "authenticated" }]],
          modes: new Set(["append"]),
          except: [],
          appliesTo: "both",
          source: { url: `${tasks}.acl`, node: `${tasks}.acl#append` },
        },
      ],
    },
    tasks,
    `${tasks}.acl`,
  );
  const put = await pod.fetch(`${tasks}.acl`, {
    method: "PUT",
    headers: { "content-type": "text/turtle" },
    body,
  });
  expect(put.ok).toBe(true);
  const group = await directory.create("Family Four", []);
  await expect(
    directory.setupFamily(group.id, familySpaces(session, ["tasks"], "editor")),
  ).rejects.toMatchObject({ status: 403 });
  expect(pod.has(`${DEMO_ROOT}tasks/projects/family.ttl`)).toBe(false);
});

// AUTHORED-BY Claude Opus 5.5
// Re-review r2 finding 5: a Photos folder the Family space creates is set up owner-only, as
// Photos' own writes do, before the album is written; an existing shared one is still refused.
it("seals the Photos folders a Family photos space creates under a root others can read", async () => {
  const { pod, session, directory } = await familyFixture();
  for (const path of ["photos/albums/", "photos/"]) {
    const url = `${DEMO_ROOT}${path}`;
    if (pod.has(url)) await pod.fetch(url, { method: "DELETE" });
  }
  expect(pod.has(`${DEMO_ROOT}photos/`)).toBe(false);
  // The root (and so anything created below it) is readable by every signed-in agent.
  const rootAcl = await writeWac(
    {
      denials: [],
      grants: [
        {
          who: [[{ kind: "agent", webId: DEMO_WEBID }]],
          modes: new Set(["read", "write", "control"]),
          except: [],
          appliesTo: "both",
          source: { url: `${DEMO_ROOT}.acl`, node: `${DEMO_ROOT}.acl#owner` },
        },
        {
          who: [[{ kind: "authenticated" }]],
          modes: new Set(["read"]),
          except: [],
          appliesTo: "both",
          source: { url: `${DEMO_ROOT}.acl`, node: `${DEMO_ROOT}.acl#read` },
        },
      ],
    },
    DEMO_ROOT,
    `${DEMO_ROOT}.acl`,
  );
  const put = await pod.fetch(`${DEMO_ROOT}.acl`, {
    method: "PUT",
    headers: { "content-type": "text/turtle" },
    body: rootAcl,
  });
  expect(put.ok).toBe(true);
  const group = await directory.create("Family Five", []);
  await directory.setupFamily(group.id, familySpaces(session, ["photos"], "viewer"));
  const albums = await readGrants(`${DEMO_ROOT}photos/albums/`, {
    fetch: pod.fetch,
    root: DEMO_ROOT,
    model: "wac",
    kind: "folder",
  });
  expect(albums.grants.length).toBeGreaterThan(0);
  expect(albums.grants.every((grant) => grant.agent.type === "webid")).toBe(true);
  expect(pod.has(`${DEMO_ROOT}photos/albums/family.ttl`)).toBe(true);
});

/** Strips the demo pod's no-enforcement marker, as a real pod would never send it. */
function withoutDemoMarker(fetch: typeof globalThis.fetch): typeof globalThis.fetch {
  return async (input, init) => {
    const response = await fetch(input, init);
    const headers = new Headers(response.headers);
    headers.delete("X-Solid-Demo-Access-Control");
    return new Response(response.body, { status: response.status, headers });
  };
}

it("a demo session's Family spaces take the demo pod's owner-only check (sst-74s0)", async () => {
  const { pod, directory } = await familyFixture();
  const group = await directory.create("Family Five", []);
  // The demo check proves only the demo pod's marker: without it, nothing is created.
  const unmarked = {
    storageUrl: DEMO_ROOT,
    fetch: withoutDemoMarker(pod.fetch),
    webId: DEMO_WEBID,
    mode: "demo" as const,
  };
  await expect(
    directory.setupFamily(group.id, familySpaces(unmarked, ["tasks"], "editor")),
  ).rejects.toThrow();
  expect(pod.has(`${DEMO_ROOT}tasks/projects/family.ttl`)).toBe(false);
  const demo = { ...unmarked, fetch: pod.fetch };
  await directory.setupFamily(group.id, familySpaces(demo, ["tasks"], "editor"));
  expect(pod.has(`${DEMO_ROOT}tasks/projects/family.ttl`)).toBe(true);
});

it("a signed-in session's Family spaces read the effective policy, never the demo marker", async () => {
  const { pod, directory } = await familyFixture();
  const group = await directory.create("Family Six", []);
  const solid = {
    storageUrl: DEMO_ROOT,
    fetch: withoutDemoMarker(pod.fetch),
    webId: DEMO_WEBID,
    mode: "solid" as const,
  };
  await directory.setupFamily(group.id, familySpaces(solid, ["tasks", "calendar"], "editor"));
  expect(pod.has(`${DEMO_ROOT}tasks/projects/family.ttl`)).toBe(true);
});

// AUTHORED-BY Claude Opus 5.5
// Review L7: the Family album is checked for a pre-set access document before it is written,
// as Photos' own writes are (presetGuard), since the album is about to be granted to a group.
it("refuses a Family photos album whose document already has a pre-set shared ACL", async () => {
  const { pod, session, directory } = await familyFixture();
  const album = `${DEMO_ROOT}photos/albums/family.ttl`;
  expect(pod.has(album)).toBe(false);
  const preset = await writeWac(
    {
      denials: [],
      grants: [
        {
          who: [[{ kind: "agent", webId: DEMO_WEBID }]],
          modes: new Set(["read", "write", "control"]),
          except: [],
          appliesTo: "resource",
          source: { url: `${album}.acl`, node: `${album}.acl#owner` },
        },
        {
          who: [[{ kind: "authenticated" }]],
          modes: new Set(["read"]),
          except: [],
          appliesTo: "resource",
          source: { url: `${album}.acl`, node: `${album}.acl#read` },
        },
      ],
    },
    album,
    `${album}.acl`,
  );
  const put = await pod.fetch(`${album}.acl`, {
    method: "PUT",
    headers: { "content-type": "text/turtle" },
    body: preset,
  });
  expect(put.ok).toBe(true);
  const group = await directory.create("Family Seven", []);
  await expect(
    directory.setupFamily(group.id, familySpaces(session, ["photos"], "viewer")),
  ).rejects.toThrow();
  expect(pod.has(album)).toBe(false);
});
