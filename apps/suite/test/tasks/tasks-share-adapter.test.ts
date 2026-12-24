// AUTHORED-BY Codex GPT-6.1-Sol
import { addGrant, readGrants } from "@jeswr/pod-access/roles";
import { AclResource, Authorization } from "@solid/object";
import { DataFactory, Parser, Store, Writer } from "n3";
import { describe, expect, it, vi } from "vitest";
import { NS, node, serialize } from "../../src/apps/tasks/lib/model/rdf";
import { TaskStore } from "../../src/apps/tasks/lib/model/store";
import {
  TasksSharingAdapter,
  tasksShareCapabilities,
} from "../../src/apps/tasks/lib/share/adapter";
import { TasksCache } from "../../src/apps/tasks/state/tasks-cache";
import { createDemoPod } from "../../src/lib/demo-pod/pod";
import { WacSharingAdapter } from "../../src/shell/share/wac-adapter";

const root = "https://alice.demo.pod/";
const owner = `${root}profile#me`;
const bob = "https://bob.example/profile#me";
const ACL = "http://www.w3.org/ns/auth/acl#";
async function fixture() {
  const pod = createDemoPod({ root });
  const store = new TaskStore({
    storage: root,
    webId: owner,
    fetch: pod.fetch,
    typeIndex: false,
    ensurePrivateTasksAccess: async () => true,
  });
  const project = await store.createProject("Home");
  const notice = vi.fn();
  const failures = vi.fn();
  const cache = new TasksCache(store, failures, owner, notice);
  await cache.start();
  await cache.loadTasks(project);
  const folder = project.tracker.stateStore as string;
  const requests: { url: string; init: RequestInit }[] = [];
  let intercept:
    | ((url: string, init: RequestInit) => Promise<Response | undefined> | Response | undefined)
    | undefined;
  const fetch: typeof globalThis.fetch = async (input, init = {}) => {
    requests.push({ url: String(input), init });
    return (await intercept?.(String(input), init)) ?? pod.fetch(input, init);
  };
  const ensurePrivate = vi.fn(async (_url: string, _owner: string) => true);
  const syncMembers = vi.fn(async (webId: string, granted: boolean) => {
    if (!(await cache.syncProjectMember(project, webId, granted, { silent: true })))
      throw new Error("Members sync failed");
  });
  const options = {
    fetch,
    webId: owner,
    trackerUrl: project.url,
    folderUrl: folder,
    storageUrl: root,
    projectsContainer: store.projects,
    ensurePrivate,
    syncMembers,
  };
  const adapter = new TasksSharingAdapter(options);
  const load = () => adapter.load(project.url, new AbortController().signal);
  const grants = async (url: string) => {
    const response = await pod.fetch(`${url}.acl`);
    const dataset = new Store(new Parser({ baseIRI: `${url}.acl` }).parse(await response.text()));
    return [...new AclResource(dataset, DataFactory).authorizations].map((grant) => ({
      agents: [...grant.agent],
      modes: [...grant.mode],
      accessTo: grant.accessTo,
      defaults: grant.default,
    }));
  };
  return {
    pod,
    store,
    project,
    folder,
    requests,
    options,
    adapter,
    load,
    grants,
    ensurePrivate,
    syncMembers,
    cache,
    notice,
    failures,
    intercept: (next: typeof intercept) => {
      intercept = next;
    },
  };
}
const puts = (f: Awaited<ReturnType<typeof fixture>>) =>
  f.requests.filter((request) => request.init.method === "PUT");

describe("Tasks named sharing", () => {
  it("preserves group access on the tracker and task container across person edits", async () => {
    const f = await fixture();
    await f.adapter.setPerson(f.project.url, bob, "viewer");
    const id = `${root}groups/family.ttl#this`;
    for (const url of [f.project.url, f.folder]) {
      const result = await addGrant(
        [url],
        { agent: { type: "group", id }, role: "editor", inherited: false, source: "" },
        {
          fetch: f.pod.fetch,
          root,
          webId: owner,
          model: "wac",
          kind: url.endsWith("/") ? "folder" : "resource",
        },
      );
      expect(result.failed).toEqual([]);
    }
    expect((await f.load()).groups).toEqual([id]);
    await f.adapter.setPerson(f.project.url, bob, "editor");
    await f.adapter.setPerson(f.project.url, bob, "viewer");
    await f.adapter.setPerson(f.project.url, bob, null);
    for (const url of [f.project.url, f.folder]) {
      const policy = await readGrants(url, {
        fetch: f.pod.fetch,
        root,
        model: "wac",
        kind: url.endsWith("/") ? "folder" : "resource",
      });
      expect(policy.grants).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ agent: { type: "group", id }, role: "editor" }),
        ]),
      );
    }
  });

  it("keeps the original revoke pending when its conditional retry is rejected", async () => {
    const f = await fixture();
    await f.adapter.setPerson(f.project.url, bob, "editor");
    let delayed: (() => Promise<Response>) | undefined;
    f.intercept((url, init) => {
      if (url === `${f.project.url}.acl` && init.method === "PUT") {
        delayed = () => f.pod.fetch(url, init);
        throw new Error("Lost response");
      }
    });
    await expect(f.adapter.setPerson(f.project.url, bob, null)).rejects.toBeDefined();
    f.intercept((url, init) =>
      url === `${f.project.url}.acl` && init.method === "PUT"
        ? new Response(null, { status: 403 })
        : undefined,
    );
    await expect(f.adapter.setPerson(f.project.url, bob, null)).rejects.toMatchObject({
      code: "forbidden",
    });
    expect((await f.load()).pendingAccess).toBe(true);
    expect((await f.grants(f.folder)).some((grant) => grant.agents.includes(bob))).toBe(false);
    expect((await delayed?.())?.ok).toBe(true);
    expect((await f.load()).pendingAccess).toBe(false);
    expect((await f.grants(f.folder)).some((grant) => grant.agents.includes(bob))).toBe(false);
  });

  it.each([
    "original",
    "retry",
  ])("keeps a delayed revoke narrow when the %s conditional write wins", async (winner) => {
    const f = await fixture();
    await f.adapter.setPerson(f.project.url, bob, "editor");
    let delayed: (() => Promise<Response>) | undefined;
    f.intercept((url, init) => {
      if (url === `${f.project.url}.acl` && init.method === "PUT") {
        delayed = () => f.pod.fetch(url, init);
        throw new Error("Lost response while the write remains in flight");
      }
    });
    await expect(f.adapter.setPerson(f.project.url, bob, null)).rejects.toBeDefined();
    f.intercept(async (url, init) => {
      if (url !== `${f.project.url}.acl` || init.method !== "PUT") return;
      expect((await f.grants(f.folder)).some((grant) => grant.agents.includes(bob))).toBe(false);
      if (winner === "original") expect((await delayed?.())?.status).toBe(205);
    });
    const retry = f.adapter.setPerson(f.project.url, bob, null);
    if (winner === "original") await expect(retry).rejects.toMatchObject({ code: "conflict" });
    else {
      await retry;
      expect((await delayed?.())?.status).toBe(412);
    }
    expect((await f.load()).pendingAccess).toBe(false);
    expect((await f.grants(f.folder)).some((grant) => grant.agents.includes(bob))).toBe(false);
    expect((await f.grants(f.project.url)).some((grant) => grant.agents.includes(bob))).toBe(false);
  });

  it("settles a retry against a delayed original grant that commits before its base is checked", async () => {
    const f = await fixture();
    await f.load();
    const aclUrl = `${f.project.url}.acl`;
    let delayed: (() => Promise<Response>) | undefined;
    f.intercept((url, init) => {
      if (url === aclUrl && init.method === "PUT") {
        delayed = () => f.pod.fetch(url, init);
        throw new Error("Lost response while the write remains in flight");
      }
    });
    await expect(f.adapter.setPerson(f.project.url, bob, "editor")).rejects.toBeDefined();
    expect((await f.load()).pendingAccess).toBe(true);
    let trackerPuts = 0;
    let committed = false;
    f.intercept(async (url, init) => {
      if (init.method !== "PUT") return;
      if (url === aclUrl) trackerPuts++;
      // The original grant lands after the retry has read its snapshot, while it narrows.
      if (url === `${f.folder}.acl` && !committed) {
        committed = true;
        expect((await delayed?.())?.ok).toBe(true);
      }
    });
    await f.adapter.setPerson(f.project.url, bob, "editor");
    expect(committed).toBe(true);
    expect(trackerPuts).toBe(0);
    expect((await f.load()).pendingAccess).toBe(false);
    expect((await f.grants(f.folder)).some((grant) => grant.agents.includes(bob))).toBe(true);
  });

  it.each([
    "editor",
    null,
  ] as const)("retries an unchanged tracker write for %s without widening before confirmation", async (role) => {
    const f = await fixture();
    if (role === null) await f.adapter.setPerson(f.project.url, bob, "editor");
    else await f.load();
    const aclUrl = `${f.project.url}.acl`;
    const etag = (await f.pod.fetch(aclUrl)).headers.get("etag");
    f.intercept((url, init) => {
      if (url === aclUrl && init.method === "PUT") throw new Error("Connection failed");
    });
    await expect(f.adapter.setPerson(f.project.url, bob, role)).rejects.toBeDefined();
    expect((await f.pod.fetch(aclUrl)).headers.get("etag")).toBe(etag);
    expect((await f.load()).pendingAccess).toBe(true);
    expect((await f.grants(f.folder)).some((grant) => grant.agents.includes(bob))).toBe(false);

    let retries = 0;
    f.intercept(async (url, init) => {
      if (url !== aclUrl || init.method !== "PUT") return;
      retries++;
      expect(new Headers(init.headers).get("if-match")).toBe(etag);
      expect((await f.grants(f.folder)).some((grant) => grant.agents.includes(bob))).toBe(false);
    });
    await f.adapter.setPerson(f.project.url, bob, role);
    expect(retries).toBe(1);
    expect((await f.load()).pendingAccess).toBe(false);
    expect((await f.grants(f.folder)).some((grant) => grant.agents.includes(bob))).toBe(
      role !== null,
    );
  });

  it("stops if the tracker ACL disappears after narrowing the folder", async () => {
    const f = await fixture();
    await f.load();
    let narrowed = false;
    f.intercept((url, init) => {
      if (url === `${f.folder}.acl` && init.method === "PUT") narrowed = true;
      if (narrowed && url === `${f.project.url}.acl` && init.method !== "PUT")
        return new Response(null, { status: 404 });
    });
    const changing = vi.spyOn(WacSharingAdapter.prototype, "setPerson");
    try {
      await expect(f.adapter.setPerson(f.project.url, bob, "editor")).rejects.toMatchObject({
        code: "conflict",
      });
      expect(changing).not.toHaveBeenCalled();
      expect((await f.grants(f.folder)).some((grant) => grant.agents.includes(bob))).toBe(false);
    } finally {
      changing.mockRestore();
    }
  });

  it("keeps a second lost write narrow instead of recovering from the first write's ETag", async () => {
    const f = await fixture();
    await f.load();
    let revoke: (() => Promise<Response>) | undefined;
    let writes = 0;
    f.intercept(async (url, init) => {
      if (url !== `${f.project.url}.acl` || init.method !== "PUT") return;
      if (++writes === 1) await f.pod.fetch(url, init);
      else revoke = () => f.pod.fetch(url, init);
      throw new Error("Lost tracker response");
    });
    await expect(f.adapter.setPerson(f.project.url, bob, "editor")).rejects.toBeDefined();
    f.requests.length = 0;
    await expect(f.adapter.setPerson(f.project.url, bob, null)).rejects.toBeDefined();
    expect(revoke).toBeDefined();
    for (const request of puts(f).filter((request) => request.url === `${f.folder}.acl`)) {
      const dataset = new Store(new Parser().parse(String(request.init.body)));
      expect(
        [...new AclResource(dataset, DataFactory).authorizations].some((grant) =>
          [...grant.agent].includes(bob),
        ),
      ).toBe(false);
    }
    f.intercept(undefined);
    for (let attempt = 0; attempt < 3; attempt++) {
      expect((await f.load()).pendingAccess).toBe(true);
      expect((await f.grants(f.folder)).some((grant) => grant.agents.includes(bob))).toBe(false);
    }
    expect((await revoke?.())?.ok).toBe(true);
    expect((await f.grants(f.folder)).some((grant) => grant.agents.includes(bob))).toBe(false);
    expect((await f.load()).pendingAccess).toBe(false);
  });

  it("waits for member recovery before starting the next sharing write", async () => {
    const f = await fixture();
    const entered = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    f.syncMembers.mockImplementationOnce(async () => {
      entered.resolve();
      await resume.promise;
      throw new Error("Member recovery failed");
    });
    const grant = f.adapter.setPerson(f.project.url, bob, "editor");
    const result = expect(grant).rejects.toMatchObject({ code: "members-sync" });
    await entered.promise;
    const requests = f.requests.length;
    const revoke = f.adapter.setPerson(f.project.url, bob, null);
    await Promise.resolve();
    expect(f.requests).toHaveLength(requests);
    resume.resolve();
    await result;
    await revoke;
    expect((await f.grants(f.folder)).some((grant) => grant.agents.includes(bob))).toBe(false);
  });

  it("revokes an editor despite stray non-task and invalid-task Turtle documents", async () => {
    const f = await fixture();
    await f.adapter.setPerson(f.project.url, bob, "editor");
    const task = await f.cache.createTask(f.project, { title: "Assigned", assignee: bob });
    const keep = await f.cache.createTask(f.project, { title: "Keep", assignee: owner });
    if (!task || !keep) throw new Error("Missing tasks");
    const stray = `${f.folder}stray.ttl`;
    const invalid = `${f.folder}invalid.ttl`;
    for (const [url, dataset] of [
      [stray, new Store()],
      [invalid, new Store()],
    ] as const) {
      // A wf:Task with no title is invalid too, even when assigned to the revoked editor.
      if (url === invalid) {
        const value = node(`${url}#it`, dataset);
        value.types.add(`${NS.WF}Task`);
        value.setIri(`${NS.WF}assignee`, bob);
      }
      await f.pod.fetch(url, {
        method: "PUT",
        headers: { "Content-Type": "text/turtle", "If-None-Match": "*" },
        body: await serialize(dataset),
      });
    }
    f.requests.length = 0;
    await f.adapter.setPerson(f.project.url, bob, null);
    expect((await f.load()).people.some((person) => person.webId === bob)).toBe(false);
    expect((await f.store.readProject(f.project.url)).tracker.groupMembers).not.toContain(bob);
    expect((await f.store.readTask(task.url)).task.assignee).toBeUndefined();
    expect((await f.store.readTask(invalid)).task.assignee).toBeUndefined();
    expect((await f.store.readTask(keep.url)).task.assignee).toBe(owner);
    expect(f.failures).not.toHaveBeenCalled();
    expect(f.notice).not.toHaveBeenCalled();
    expect(puts(f).every((request) => request.url !== stray && request.url !== invalid)).toBe(true);
  });

  it("returns access with one inline warning on repeated load sync failures, then clears it", async () => {
    const f = await fixture();
    await f.adapter.setPerson(f.project.url, bob, "editor");
    await installAcl(f, f.project.url, [{ webId: owner, owner: true }]);
    const update = vi.spyOn(f.store, "updateProject").mockRejectedValue(new Error("Unavailable"));
    for (let attempt = 0; attempt < 3; attempt++) {
      const state = await f.load();
      expect(state).toMatchObject({
        people: [{ webId: owner, role: "owner" }],
        canManage: true,
        warning: "members-sync",
      });
    }
    expect(f.failures).not.toHaveBeenCalled();
    expect(f.notice).not.toHaveBeenCalled();
    update.mockRestore();
    expect((await f.load()).warning).toBeUndefined();
    expect((await f.store.readProject(f.project.url)).tracker.groupMembers).not.toContain(bob);
  });

  it("reports a committed grant whose response was lost, and widens only when asked", async () => {
    const f = await fixture();
    await f.load();
    f.intercept(async (url, init) => {
      if (url === `${f.project.url}.acl` && init.method === "PUT") {
        await f.pod.fetch(url, init);
        throw new Error("Lost tracker PUT response");
      }
    });
    await expect(f.adapter.setPerson(f.project.url, bob, "editor")).rejects.toBeDefined();
    expect((await f.grants(f.folder)).some((grant) => grant.agents.includes(bob))).toBe(false);
    f.intercept(undefined);
    const state = await f.load();
    expect(state.people).toContainEqual({ webId: bob, role: "editor" });
    expect(state.pendingAccess).toBe(false);
    expect(state.behind).toEqual({ people: [bob], resource: "the project's tasks" });
    expect((await f.grants(f.folder)).some((grant) => grant.agents.includes(bob))).toBe(false);
    await f.adapter.matchAccess(f.project.url, [bob]);
    expect((await f.load()).behind).toBeUndefined();
    expect((await f.grants(f.folder)).find((grant) => grant.agents.includes(bob))?.modes).toContain(
      `${ACL}Write`,
    );
  });

  it("never widens after a failed revoke that commits after the recovery read", async () => {
    const f = await fixture();
    await f.adapter.setPerson(f.project.url, bob, "editor");
    let delayed: (() => Promise<Response>) | undefined;
    f.intercept((url, init) => {
      if (url === `${f.project.url}.acl` && init.method === "PUT" && !delayed) {
        delayed = () => f.pod.fetch(url, init);
        throw new Error("Lost response while PUT remains in flight");
      }
    });
    await expect(f.adapter.setPerson(f.project.url, bob, null)).rejects.toBeDefined();
    let committed = false;
    let trackerReads = 0;
    f.intercept(async (url, init) => {
      if (url === `${f.project.url}.acl` && init.method !== "PUT" && ++trackerReads === 2) {
        // Capture the load's access snapshot before the delayed revoke commits.
        const response = await f.pod.fetch(url, init);
        committed = true;
        if (!delayed) throw new Error("Missing delayed revoke");
        expect((await delayed()).ok).toBe(true);
        return response;
      }
    });
    f.requests.length = 0;
    await f.load();
    expect(committed).toBe(true);
    expect((await f.grants(f.project.url)).some((grant) => grant.agents.includes(bob))).toBe(false);
    expect((await f.grants(f.folder)).some((grant) => grant.agents.includes(bob))).toBe(false);
    expect(puts(f).filter((request) => request.url === `${f.folder}.acl`)).toHaveLength(0);
  });

  it("reconciles members and assignments after a committed tracker revoke loses its response", async () => {
    const f = await fixture();
    await f.adapter.setPerson(f.project.url, bob, "editor");
    const task = await f.cache.createTask(f.project, { title: "Assigned", assignee: bob });
    if (!task) throw new Error("Missing task");
    let lost = false;
    f.intercept(async (url, init) => {
      if (url === `${f.project.url}.acl` && init.method === "PUT" && !lost) {
        lost = true;
        await f.pod.fetch(url, init);
        throw new Error("Lost tracker PUT response");
      }
    });
    await expect(f.adapter.setPerson(f.project.url, bob, null)).rejects.toBeDefined();
    expect((await f.store.readProject(f.project.url)).tracker.groupMembers).not.toContain(bob);
    expect((await f.store.readTask(task.url)).task.assignee).toBeUndefined();
    expect(f.notice).not.toHaveBeenCalled();
    expect((await f.grants(f.folder)).some((grant) => grant.agents.includes(bob))).toBe(false);
    f.intercept(undefined);
    await f.load();
    expect(f.notice).not.toHaveBeenCalled();
  });

  it("syncs a committed grant even when folder widening returns 412, then repairs on request", async () => {
    const f = await fixture();
    await f.load();
    let folderWrites = 0;
    f.intercept((url, init) =>
      url === `${f.folder}.acl` && init.method === "PUT" && ++folderWrites === 2
        ? new Response(null, { status: 412 })
        : undefined,
    );
    await expect(f.adapter.setPerson(f.project.url, bob, "editor")).rejects.toMatchObject({
      code: "conflict",
    });
    expect((await f.store.readProject(f.project.url)).tracker.groupMembers).toContain(bob);
    expect((await f.grants(f.folder)).some((grant) => grant.agents.includes(bob))).toBe(false);
    f.intercept(undefined);
    const fresh = new TasksSharingAdapter(f.options);
    const state = await fresh.load(f.project.url, new AbortController().signal);
    expect(state.behind?.people).toEqual([bob]);
    expect((await f.grants(f.folder)).some((grant) => grant.agents.includes(bob))).toBe(false);
    await fresh.matchAccess(f.project.url, [bob]);
    expect((await f.grants(f.folder)).find((grant) => grant.agents.includes(bob))?.modes).toContain(
      `${ACL}Write`,
    );
  });

  it("repairs an interrupted revoke on the next load with a fresh adapter", async () => {
    const f = await fixture();
    await f.adapter.setPerson(f.project.url, bob, "editor");
    const task = await f.cache.createTask(f.project, { title: "Assigned", assignee: bob });
    if (!task) throw new Error("Missing task");
    let lost = false;
    f.intercept(async (url, init) => {
      if (url === `${f.project.url}.acl` && init.method === "PUT") {
        await f.pod.fetch(url, init);
        lost = true;
        throw new Error("Lost response");
      }
      if (lost) return new Response(null, { status: 503 });
    });
    await expect(f.adapter.setPerson(f.project.url, bob, null)).rejects.toBeDefined();
    expect((await f.store.readProject(f.project.url)).tracker.groupMembers).toContain(bob);
    f.intercept(undefined);
    // Also repair a pre-existing folder grant left by an interrupted older client.
    await installAcl(f, f.folder, [
      { webId: owner, owner: true },
      { webId: bob, editor: true },
    ]);
    await new TasksSharingAdapter(f.options).load(f.project.url, new AbortController().signal);
    expect((await f.grants(f.folder)).some((grant) => grant.agents.includes(bob))).toBe(false);
    expect((await f.store.readProject(f.project.url)).tracker.groupMembers).not.toContain(bob);
    expect((await f.store.readTask(task.url)).task.assignee).toBeUndefined();
    expect(f.notice).not.toHaveBeenCalled();
  });

  it("never grants another tracker owner's folder Control during narrowing", async () => {
    const f = await fixture();
    await installAcl(f, f.project.url, [
      { webId: owner, owner: true },
      { webId: bob, owner: true },
    ]);
    await installAcl(f, f.folder, [{ webId: owner, owner: true }]);
    f.requests.length = 0;
    f.intercept((url, init) =>
      url === `${f.project.url}.acl` && init.method === "PUT"
        ? new Response(null, { status: 412 })
        : undefined,
    );
    await expect(
      f.adapter.setPerson(f.project.url, "https://carol.test/#me", "viewer"),
    ).rejects.toMatchObject({ code: "conflict" });
    for (const request of puts(f).filter((request) => request.url === `${f.folder}.acl`)) {
      const dataset = new Store(new Parser().parse(String(request.init.body)));
      const grants = [...new AclResource(dataset, DataFactory).authorizations];
      expect(grants.some((grant) => [...grant.agent].includes(bob))).toBe(false);
      expect(
        grants.some(
          (grant) => [...grant.agent].includes(owner) && [...grant.mode].includes(`${ACL}Control`),
        ),
      ).toBe(true);
    }
    f.intercept(undefined);
    await f.adapter.setPerson(f.project.url, "https://carol.test/#me", "viewer");
    expect((await f.load()).behind?.people).toEqual([bob]);
    await f.adapter.matchAccess(f.project.url, [bob]);
    expect((await f.grants(f.folder)).find((grant) => grant.agents.includes(bob))?.modes).toContain(
      `${ACL}Control`,
    );
  });

  it("does not widen the folder or sync members when a sharee loads access", async () => {
    const f = await fixture();
    await f.adapter.setPerson(f.project.url, bob, "editor");
    await installAcl(f, f.folder, [{ webId: owner, owner: true }]);
    f.requests.length = 0;
    f.syncMembers.mockClear();
    await new TasksSharingAdapter({ ...f.options, webId: bob }).load(
      f.project.url,
      new AbortController().signal,
    );
    expect(puts(f)).toEqual([]);
    expect(f.syncMembers).not.toHaveBeenCalled();
  });

  it("creates a missing folder ACL to match tracker grants only when the owner asks", async () => {
    const f = await fixture();
    await installAcl(f, f.project.url, [
      { webId: owner, owner: true },
      { webId: bob, editor: true },
    ]);
    f.requests.length = 0;
    expect((await f.load()).behind?.people).toEqual([bob]);
    expect(puts(f)).toEqual([]);
    await f.adapter.matchAccess(f.project.url, [bob]);
    expect(puts(f).map((request) => request.url)).toEqual([`${f.folder}.acl`]);
    expect(new Headers(puts(f)[0]?.init.headers).get("if-none-match")).toBe("*");
    expect((await f.grants(f.folder)).find((grant) => grant.agents.includes(bob))?.modes).toContain(
      `${ACL}Write`,
    );
    expect((await f.store.readProject(f.project.url)).tracker.groupMembers).toContain(bob);
    f.requests.length = 0;
    f.syncMembers.mockClear();
    await f.load();
    expect(puts(f)).toEqual([]);
    expect(f.syncMembers).not.toHaveBeenCalled();
  });

  it("keeps folder access that was taken away elsewhere away until the owner gives it back", async () => {
    const f = await fixture();
    const carol = "https://carol.example/profile#me";
    await f.adapter.setPerson(f.project.url, bob, "editor");
    await installAcl(f, f.folder, [{ webId: owner, owner: true }]);
    const has = async (webId: string) =>
      (await f.grants(f.folder)).some((grant) => grant.agents.includes(webId));
    f.requests.length = 0;
    const state = await new TasksSharingAdapter(f.options).load(
      f.project.url,
      new AbortController().signal,
    );
    expect(puts(f)).toEqual([]);
    expect(state.people).toContainEqual({ webId: bob, role: "editor" });
    expect(state.behind).toEqual({ people: [bob], resource: "the project's tasks" });
    // Changing one person's access says nothing about another's.
    await f.adapter.setPerson(f.project.url, carol, "viewer");
    expect([await has(carol), await has(bob)]).toEqual([true, false]);
    await f.adapter.setPerson(f.project.url, carol, null);
    expect([await has(carol), await has(bob)]).toEqual([false, false]);
    await f.adapter.matchAccess(f.project.url, [bob]);
    expect(await has(bob)).toBe(true);
    expect((await f.load()).behind).toBeUndefined();
  });

  it("narrows an outdated editor folder grant to the tracker's viewer role on load", async () => {
    const f = await fixture();
    await f.adapter.setPerson(f.project.url, bob, "editor");
    await installAcl(f, f.project.url, [{ webId: owner, owner: true }, { webId: bob }]);
    f.requests.length = 0;
    await f.load();
    expect(puts(f).map((request) => request.url)).toEqual([`${f.folder}.acl`]);
    expect((await f.grants(f.folder)).find((grant) => grant.agents.includes(bob))?.modes).toEqual([
      `${ACL}Read`,
    ]);
  });

  it("keeps removals retryable when the folder cannot yet be narrowed", async () => {
    const f = await fixture();
    await f.adapter.setPerson(f.project.url, bob, "editor");
    const task = await f.cache.createTask(f.project, { title: "Assigned", assignee: bob });
    if (!task) throw new Error("Missing task");
    await installAcl(f, f.project.url, [{ webId: owner, owner: true }]);
    f.syncMembers.mockClear();
    f.intercept((url, init) =>
      url === `${f.folder}.acl` && init.method === "PUT"
        ? new Response(null, { status: 412 })
        : undefined,
    );
    await expect(f.load()).rejects.toMatchObject({ code: "conflict" });
    expect(f.syncMembers).not.toHaveBeenCalled();
    f.intercept(undefined);
    await f.load();
    expect((await f.store.readTask(task.url)).task.assignee).toBeUndefined();
    expect((await f.store.readProject(f.project.url)).tracker.groupMembers).not.toContain(bob);
    expect(f.notice).not.toHaveBeenCalled();
  });

  it("bootstraps only a verified private tracker, conditionally", async () => {
    const f = await fixture();
    expect(await f.load()).toMatchObject({
      canManage: true,
      people: [{ webId: owner, role: "owner" }],
    });
    expect(puts(f)).toHaveLength(1);
    expect(new Headers(puts(f)[0]?.init.headers).get("if-none-match")).toBe("*");
    expect(f.ensurePrivate).toHaveBeenCalledWith(f.project.url, owner);
    expect(tasksShareCapabilities).toMatchObject({
      publicLinks: false,
      notifyAgents: false,
      accessRequests: false,
    });
  });
  it("does not bootstrap when privacy is unavailable", async () => {
    const f = await fixture();
    f.ensurePrivate.mockResolvedValue(false);
    await expect(f.load()).rejects.toMatchObject({ code: "unsupported" });
    expect(puts(f)).toEqual([]);
  });
  it.each([
    "viewer",
    "editor",
  ] as const)("grants %s with folder → tracker → folder, owner Control and conditional headers", async (role) => {
    const f = await fixture();
    await f.load();
    f.requests.length = 0;
    await f.adapter.setPerson(f.project.url, bob, role);
    expect(puts(f).map((request) => request.url)).toEqual([
      `${f.folder}.acl`,
      `${f.project.url}.acl`,
      `${f.folder}.acl`,
    ]);
    expect(new Headers(puts(f)[0]?.init.headers).get("if-none-match")).toBe("*");
    for (const request of puts(f)) {
      expect(
        new Headers(request.init.headers).has("if-match") ||
          new Headers(request.init.headers).get("if-none-match") === "*",
      ).toBe(true);
      const dataset = new Store(new Parser().parse(String(request.init.body)));
      const owners = [...new AclResource(dataset, DataFactory).authorizations].filter((grant) =>
        [...grant.agent].includes(owner),
      );
      expect(owners.some((grant) => [...grant.mode].includes(`${ACL}Control`))).toBe(true);
    }
    const grant = (await f.grants(f.folder)).find((grant) => grant.agents.includes(bob));
    expect(grant?.accessTo).toBe(f.folder);
    expect(grant?.defaults).toBe(f.folder);
    expect(grant?.modes.includes(`${ACL}Write`)).toBe(role === "editor");
    expect(f.syncMembers).toHaveBeenCalledWith(bob, true);
    expect(await f.load()).toMatchObject({
      people: expect.arrayContaining([{ webId: bob, role }]),
    });
  });
  it.each([
    "viewer",
    null,
  ] as const)("narrows editor to %s before touching the tracker", async (role) => {
    const f = await fixture();
    await f.adapter.setPerson(f.project.url, bob, "editor");
    f.requests.length = 0;
    await f.adapter.setPerson(f.project.url, bob, role);
    const first = puts(f)[0];
    const dataset = new Store(new Parser().parse(String(first?.init.body)));
    const rules = [...new AclResource(dataset, DataFactory).authorizations].filter((grant) =>
      [...grant.agent].includes(bob),
    );
    expect(rules.some((grant) => [...grant.mode].includes(`${ACL}Write`))).toBe(false);
    expect(rules.length).toBe(role ? 1 : 0);
    expect(f.syncMembers).toHaveBeenLastCalledWith(bob, role !== null);
  });
  it.each([0, 1, 2])("fails closed at write %s, including lost responses", async (step) => {
    const f = await fixture();
    await f.adapter.setPerson(f.project.url, bob, "editor");
    f.requests.length = 0;
    let writes = 0;
    f.intercept(async (url, init) => {
      if (init.method === "PUT" && writes++ === step) {
        await f.pod.fetch(url, init);
        throw new Error("Lost response");
      }
      return undefined;
    });
    await expect(f.adapter.setPerson(f.project.url, bob, null)).rejects.toBeDefined();
    expect((await f.grants(f.folder)).some((grant) => grant.agents.includes(bob))).toBe(false);
    expect(
      (await f.grants(f.folder)).some(
        (grant) => grant.agents.includes(owner) && grant.modes.includes(`${ACL}Control`),
      ),
    ).toBe(true);
    f.intercept(undefined);
    await f.adapter.setPerson(f.project.url, bob, null);
    expect(f.syncMembers).toHaveBeenLastCalledWith(bob, false);
  });
  it("does not widen on a no-op change while an earlier lost tracker write may still land", async () => {
    const f = await fixture();
    await f.adapter.setPerson(f.project.url, bob, "editor");
    let held: (() => Promise<Response>) | undefined;
    f.intercept(async (url, init) => {
      if (init.method === "PUT" && url === `${f.project.url}.acl` && !held) {
        held = () => f.pod.fetch(url, init);
        throw new Error("Lost response");
      }
      return undefined;
    });
    await expect(f.adapter.setPerson(f.project.url, bob, null)).rejects.toBeDefined();
    f.intercept(undefined);
    // The dialog still lists bob as an editor; refuse another change until the revoke settles.
    await expect(f.adapter.setPerson(f.project.url, bob, "editor")).rejects.toMatchObject({
      code: "network",
    });
    expect((await f.grants(f.folder)).some((grant) => grant.agents.includes(bob))).toBe(false);
    expect((await f.load()).pendingAccess).toBe(true);
    expect((await f.grants(f.folder)).some((grant) => grant.agents.includes(bob))).toBe(false);
    // The delayed revoke lands: the folder must still be no wider than the tracker.
    expect((await held?.())?.ok).toBe(true);
    expect((await f.grants(f.folder)).some((grant) => grant.agents.includes(bob))).toBe(false);
    expect((await f.load()).pendingAccess).toBe(false);
    // The settled revoke allows another change to widen again.
    await f.adapter.setPerson(f.project.url, bob, "viewer");
    expect((await f.grants(f.folder)).some((grant) => grant.agents.includes(bob))).toBe(true);
  });
  it.each([403, 404, 500])("does not bootstrap on tracker HEAD %s", async (status) => {
    const f = await fixture();
    f.intercept((url, init) =>
      url === f.project.url && init.method === "HEAD" ? new Response(null, { status }) : undefined,
    );
    await expect(f.load()).rejects.toBeDefined();
    expect(puts(f)).toEqual([]);
  });
  it("rejects unsupported ACL links and missing ETags", async () => {
    const f = await fixture();
    await f.load();
    f.intercept((url, init) =>
      init.method === "HEAD" && url === f.project.url
        ? new Response(null, { headers: { link: '<https://evil.test/acl>; rel="acl"' } })
        : undefined,
    );
    await expect(f.load()).rejects.toMatchObject({ code: "unsupported" });
    f.intercept(async (url, init) => {
      if (url !== `${f.project.url}.acl` || init.method === "PUT") return;
      const response = await f.pod.fetch(url, init);
      response.headers.delete("etag");
      return response;
    });
    await expect(f.load()).rejects.toMatchObject({ code: "unsupported" });
  });
  it("rejects owner changes, unsupported roles, general grants and durations before writes", async () => {
    const f = await fixture();
    await f.load();
    f.requests.length = 0;
    await expect(f.adapter.setPerson(f.project.url, owner, null)).rejects.toMatchObject({
      code: "forbidden",
    });
    for (const role of ["manager", "commenter"] as const)
      await expect(f.adapter.setPerson(f.project.url, bob, role)).rejects.toMatchObject({
        code: "unsupported",
      });
    await expect(
      f.adapter.setPerson(f.project.url, "javascript:alert(1)", "editor"),
    ).rejects.toMatchObject({ code: "unsupported" });
    await expect(
      f.adapter.setPerson(f.project.url, bob, "editor", { expires: new Date() }),
    ).rejects.toMatchObject({ code: "unsupported" });
    await expect(
      f.adapter.setPerson(f.project.url, bob, "editor", { purpose: "test" }),
    ).rejects.toMatchObject({ code: "unsupported" });
    await expect(f.adapter.setGeneral()).rejects.toMatchObject({ code: "unsupported" });
    expect(puts(f)).toEqual([]);
  });
  it.each([
    "https://other.test/x",
    "https://u:p@alice.demo.pod/x",
    "https://alice.demo.pod/x?q=1",
    "https://alice.demo.pod/x#it",
    "https://alice.demo.pod/",
  ])("rejects invalid tracker %s", async (trackerUrl) => {
    const f = await fixture();
    const adapter = new TasksSharingAdapter({ ...f.options, trackerUrl });
    await expect(adapter.load(trackerUrl, new AbortController().signal)).rejects.toMatchObject({
      code: "unsupported",
    });
  });
  it("rejects wrong binding and folder scope", async () => {
    const f = await fixture();
    await expect(f.adapter.load(root, new AbortController().signal)).rejects.toBeDefined();
    for (const folderUrl of ["https://elsewhere.test/folder/", "https://alice.demo.pod/file"])
      await expect(
        new TasksSharingAdapter({ ...f.options, folderUrl }).load(
          f.project.url,
          new AbortController().signal,
        ),
      ).rejects.toBeDefined();
  });
  it("reports conditional conflicts and sync errors; the queue remains usable", async () => {
    const f = await fixture();
    await f.load();
    f.intercept((_url, init) =>
      init.method === "PUT" ? new Response(null, { status: 412 }) : undefined,
    );
    await expect(f.adapter.setPerson(f.project.url, bob, "editor")).rejects.toMatchObject({
      code: "conflict",
    });
    f.intercept(undefined);
    f.syncMembers.mockRejectedValueOnce(new Error("members unavailable"));
    await expect(f.adapter.setPerson(f.project.url, bob, "editor")).rejects.toMatchObject({
      code: "members-sync",
      message: "Access was saved, but the project's member list wasn't updated.",
    });
    expect((await f.grants(f.folder)).find((grant) => grant.agents.includes(bob))?.modes).toContain(
      `${ACL}Write`,
    );
    await f.adapter.setPerson(f.project.url, bob, "editor");
  });
  it("rejects unverified folder creation and malformed or public ACLs", async () => {
    const f = await fixture();
    await f.load();
    f.ensurePrivate.mockResolvedValue(false);
    await expect(f.load()).rejects.toMatchObject({ code: "unsupported" });
    f.ensurePrivate.mockResolvedValue(true);
    await f.adapter.setPerson(f.project.url, bob, "viewer");
    const dataset = new Store();
    const grant = new Authorization(DataFactory.blankNode(), dataset, DataFactory);
    grant.type.add(`${ACL}Authorization`);
    grant.accessTo = f.project.url;
    grant.agentClass.add("http://xmlns.com/foaf/0.1/Agent");
    grant.mode.add(`${ACL}Read`);
    const body = await new Promise<string>((resolve, reject) => {
      const writer = new Writer();
      writer.addQuads([...dataset]);
      writer.end((err, body) => (err ? reject(err) : resolve(body)));
    });
    const response = await f.pod.fetch(`${f.project.url}.acl`);
    await f.pod.fetch(`${f.project.url}.acl`, {
      method: "PUT",
      headers: {
        "content-type": "text/turtle",
        "if-match": response.headers.get("etag") as string,
      },
      body,
    });
    await expect(f.load()).rejects.toMatchObject({ code: "unsupported" });
  });
});

async function installAcl(
  f: Awaited<ReturnType<typeof fixture>>,
  resource: string,
  people: { webId: string; owner?: boolean; editor?: boolean }[],
  defaults = true,
) {
  const dataset = new Store();
  for (const person of people) {
    const grant = new Authorization(DataFactory.blankNode(), dataset, DataFactory);
    grant.type.add(`${ACL}Authorization`);
    grant.accessTo = resource;
    if (resource.endsWith("/") && defaults) grant.default = resource;
    grant.agent.add(person.webId);
    grant.mode.add(`${ACL}Read`);
    if (person.owner || person.editor) grant.mode.add(`${ACL}Write`);
    if (person.owner) grant.mode.add(`${ACL}Control`);
  }
  const writer = new Writer();
  writer.addQuads([...dataset]);
  const body = await new Promise<string>((resolve, reject) =>
    writer.end((error, text) => (error ? reject(error) : resolve(text))),
  );
  const previous = await f.pod.fetch(`${resource}.acl`);
  await f.pod.fetch(`${resource}.acl`, {
    method: "PUT",
    headers: {
      "content-type": "text/turtle",
      ...(previous.ok
        ? { "if-match": previous.headers.get("etag") as string }
        : { "if-none-match": "*" }),
    },
    body,
  });
}
it("checks tracker privacy independently and refuses an already shared folder before bootstrap", async () => {
  const f = await fixture();
  f.ensurePrivate.mockImplementation(async (url: string) => url === f.folder);
  await expect(f.load()).rejects.toMatchObject({ code: "unsupported" });
  expect(puts(f)).toEqual([]);
  f.ensurePrivate.mockResolvedValue(true);
  await installAcl(f, f.folder, [
    { webId: owner, owner: true },
    { webId: bob, owner: true },
  ]);
  await expect(f.load()).rejects.toMatchObject({ code: "unsupported" });
  await installAcl(f, f.folder, [{ webId: owner, owner: true }]);
  expect(await f.load()).toMatchObject({ canManage: true });
});
it("rejects invalid IRIs, absent ACL links, unsupported folder defaults and forbidden ACL GETs", async () => {
  const f = await fixture();
  await expect(
    new TasksSharingAdapter({ ...f.options, trackerUrl: "javascript:alert(1)" }).load(
      "javascript:alert(1)",
      new AbortController().signal,
    ),
  ).rejects.toMatchObject({ code: "unsupported" });
  f.intercept((_url, init) => (init.method === "HEAD" ? new Response() : undefined));
  await expect(f.load()).rejects.toMatchObject({ code: "unsupported" });
  f.intercept((url) =>
    url === `${f.project.url}.acl` ? new Response(null, { status: 403 }) : undefined,
  );
  await expect(f.load()).rejects.toMatchObject({ code: "forbidden" });
  f.intercept(undefined);
  await installAcl(f, f.folder, [{ webId: owner, owner: true }], false);
  await expect(f.load()).rejects.toMatchObject({ code: "unsupported" });
});
it("requires Control on both resources and rechecks privacy before folder creation", async () => {
  const f = await fixture();
  await f.load();
  const recipient = new TasksSharingAdapter({ ...f.options, webId: bob });
  await expect(
    recipient.setPerson(f.project.url, "https://carol.test/#me", "viewer"),
  ).rejects.toMatchObject({ code: "forbidden" });
  await installAcl(f, f.folder, [{ webId: owner }]);
  await expect(f.adapter.setPerson(f.project.url, bob, "viewer")).rejects.toMatchObject({
    code: "forbidden",
  });
  const previous = await f.pod.fetch(`${f.folder}.acl`);
  await f.pod.fetch(`${f.folder}.acl`, {
    method: "DELETE",
    headers: { "if-match": previous.headers.get("etag") as string },
  });
  let checks = 0;
  f.ensurePrivate.mockImplementation(async () => ++checks === 1);
  await expect(f.adapter.setPerson(f.project.url, bob, "viewer")).rejects.toMatchObject({
    code: "unsupported",
  });
});
it("intersects mismatched folder grants before expanding them again", async () => {
  const f = await fixture();
  await f.adapter.setPerson(f.project.url, bob, "editor");
  for (const present of [false, true]) {
    await installAcl(f, f.folder, [
      { webId: owner, owner: true },
      ...(present ? [{ webId: bob }] : []),
    ]);
    f.requests.length = 0;
    await f.adapter.setPerson(f.project.url, bob, "editor");
    const dataset = new Store(new Parser().parse(String(puts(f)[0]?.init.body)));
    const rules = [...new AclResource(dataset, DataFactory).authorizations];
    expect(rules.map((grant) => [...grant.agent])).toEqual(present ? [[owner], [bob]] : [[owner]]);
    expect(
      rules.filter((grant) => [...grant.agent].includes(bob)).map((grant) => [...grant.mode]),
    ).toEqual(present ? [[`${ACL}Read`]] : []);
    expect((await f.grants(f.folder)).find((grant) => grant.agents.includes(bob))?.modes).toEqual([
      `${ACL}Read`,
      `${ACL}Write`,
    ]);
    expect(await f.load()).toMatchObject({
      people: expect.arrayContaining([{ webId: bob, role: "editor" }]),
    });
  }
});
it.each([
  "control",
  "read-only",
  "public",
] as const)("refuses to expand the folder after tracker access becomes %s", async (failure) => {
  const f = await fixture();
  await f.load();
  f.requests.length = 0;
  const state = {
    people: [{ webId: owner, role: "owner" as const }],
    general: { mode: "restricted" as const },
    canManage: true,
  };
  const loading = vi
    .spyOn(WacSharingAdapter.prototype, "load")
    .mockResolvedValueOnce(state)
    .mockResolvedValueOnce({
      ...state,
      ...(failure === "control"
        ? { canManage: false }
        : failure === "read-only"
          ? { readOnly: "forbidden" as const }
          : { general: { mode: "link" as const } }),
    });
  const changing = vi.spyOn(WacSharingAdapter.prototype, "setPerson").mockResolvedValueOnce();
  try {
    await expect(f.adapter.setPerson(f.project.url, bob, "editor")).rejects.toMatchObject({
      code: "forbidden",
    });
    expect(puts(f)).toHaveLength(1);
  } finally {
    loading.mockRestore();
    changing.mockRestore();
  }
});

it("refuses another folder binding, and keeps to the project's own folder when its tracker names another", async () => {
  const f = await fixture();
  const other = new TasksSharingAdapter({ ...f.options, folderUrl: `${root}drive/` });
  await expect(other.setPerson(f.project.url, bob, "editor")).rejects.toMatchObject({
    code: "unsupported",
  });
  await f.store.updateProject(f.project, (tracker) => {
    tracker.stateStore = `${root}drive/`;
  });
  f.requests.length = 0;
  // The owner can still see and change who has access, for example to take it away.
  await f.load();
  await f.adapter.setPerson(f.project.url, bob, "editor");
  await f.adapter.setPerson(f.project.url, bob, null);
  expect(f.syncMembers).not.toHaveBeenCalled();
  expect(new Set(puts(f).map((request) => request.url))).toEqual(
    new Set([`${f.project.url}.acl`, `${f.folder}.acl`]),
  );
  expect(f.requests.some((request) => request.url.startsWith(`${root}drive/`))).toBe(false);
});
it("refuses an owned tracker outside the direct projects container", async () => {
  const f = await fixture();
  const trackerUrl = `${f.store.projects}nested/home.ttl`;
  const adapter = new TasksSharingAdapter({
    ...f.options,
    trackerUrl,
    folderUrl: trackerUrl.replace(/\.ttl$/, "/"),
  });
  await expect(adapter.load(trackerUrl, new AbortController().signal)).rejects.toMatchObject({
    code: "unsupported",
  });
  expect(f.requests).toEqual([]);
});
it("keeps folder-only Control holders by refusing to rewrite their ACL", async () => {
  const f = await fixture();
  await f.load();
  await installAcl(f, f.folder, [
    { webId: owner, owner: true },
    { webId: bob, owner: true },
  ]);
  f.requests.length = 0;
  await expect(
    f.adapter.setPerson(f.project.url, "https://carol.test/#me", "viewer"),
  ).rejects.toMatchObject({ code: "conflict" });
  expect(puts(f)).toEqual([]);
  expect((await f.grants(f.folder)).find((grant) => grant.agents.includes(bob))?.modes).toContain(
    `${ACL}Control`,
  );
});

it("rejects documents that cease to be trackers before writing access", async () => {
  const f = await fixture();
  await f.store.updateProject(f.project, (tracker) => {
    node(tracker.id, tracker.dataset).types.delete(`${NS.WF}Tracker`);
  });
  f.requests.length = 0;
  await expect(f.adapter.setPerson(f.project.url, bob, "editor")).rejects.toMatchObject({
    code: "unsupported",
  });
  expect(puts(f)).toEqual([]);
});

it("takes a removed person off tasks that have their own access", async () => {
  const f = await fixture();
  await f.adapter.setPerson(f.project.url, bob, "viewer");
  const task = await f.store.createTask(f.project, { title: "Own sharing", state: "open" });
  const access = { fetch: f.pod.fetch, root, webId: owner, model: "wac" as const };
  const carol = { type: "webid" as const, id: "https://carol.test/#me" };
  await addGrant(
    [task.url],
    { agent: carol, role: "viewer", inherited: false, source: "" },
    access,
  );
  const named = async () => (await f.grants(task.url)).flatMap((grant) => grant.agents);
  expect(await named()).toContain(bob);
  await f.adapter.setPerson(f.project.url, bob, null);
  const { changed } = await f.adapter.clearInside(f.folder, { type: "webid", id: bob });
  expect(changed).toEqual([task.url]);
  expect(await named()).not.toContain(bob);
  expect(await named()).toContain(carol.id);
  await expect(
    f.adapter.clearInside(`${root}drive/`, { type: "webid", id: bob }),
  ).rejects.toMatchObject({ code: "unsupported" });
});
