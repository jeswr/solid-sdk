// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it, vi } from "vitest";
import { IssuesTaskStore } from "../../src/apps/tasks/lib/issues/store";
import { ProjectFolderError } from "../../src/apps/tasks/lib/model/errors";
import { NS, node, serialize } from "../../src/apps/tasks/lib/model/rdf";
import {
  type StoredProject,
  type StoredTask,
  TaskStore,
} from "../../src/apps/tasks/lib/model/store";
import { TasksSharingAdapter } from "../../src/apps/tasks/lib/share/adapter";
import { TasksCache } from "../../src/apps/tasks/state/tasks-cache";
import { now, Pod, storage, webId } from "./pod";

const elsewhere = "https://other.test/drop/";
const own = `${storage}public/`;

async function setup(Kind: typeof TaskStore = IssuesTaskStore) {
  const pod = new Pod();
  const store = new Kind({
    storage,
    webId,
    fetch: pod.fetch,
    now: () => now,
    ensurePrivateTasksAccess: pod.ensurePrivateIndexAccess,
    ensurePrivateIndexAccess: pod.ensurePrivateIndexAccess,
  });
  const failure = vi.fn();
  const cache = new TasksCache(store, failure, webId);
  await cache.start();
  const project = await store.createProject("Home");
  const other = await store.createProject("Work");
  await cache.refreshProjects();
  const current = (url: string) =>
    cache.getSnapshot().projects.find((item) => item.url === url) as StoredProject;
  return { pod, store, cache, project, other, failure, current };
}
async function change(
  pod: Pod,
  url: string,
  edit: (dataset: Awaited<ReturnType<Pod["dataset"]>>) => void,
) {
  const dataset = await pod.dataset(url);
  edit(dataset);
  pod.seed(url, await serialize(dataset));
}
const repoint = (pod: Pod, url: string, folder: string) =>
  change(pod, url, (dataset) => node(`${url}#this`, dataset).setIri(`${NS.WF}stateStore`, folder));
const touched = (pod: Pod, folder: string) =>
  pod.requests.filter((request) => request.url.startsWith(folder));

describe("a project whose tracker names another task folder", () => {
  it.each([
    ["another pod", elsewhere],
    ["another folder of this pod", own],
  ])("is listed but never read or written there: %s", async (_name, target) => {
    const { pod, store, cache, project, other, failure, current } = await setup();
    await pod.emptyContainer(target);
    const inOther = await store.createTask(other, { title: "Move me", state: "open" });
    await repoint(pod, project.url, target);
    await cache.refreshProjects();
    for (const item of cache.getSnapshot().projects) await cache.loadTasks(item);
    pod.requests.length = 0;
    const redirected = current(project.url);
    expect(redirected.tracker.title).toBe("Home");
    expect(cache.isOwnProject(project.url)).toBe(true);
    expect(cache.getSnapshot().tasks[project.url]).toMatchObject({
      status: "error",
      error: expect.any(ProjectFolderError),
    });

    await cache.createTask(redirected, { title: "Private" });
    await cache.importTasks(
      redirected,
      [{ id: "1", sourceId: "1", parentId: null, data: { title: "Imported" } }],
      new AbortController().signal,
      () => {},
    );
    const item = cache.getSnapshot().tasks[other.url]?.items[0];
    if (!item) throw new Error("Expected a task");
    await cache.moveTaskToProject(item, redirected);
    await cache.addSection(redirected, "Later");
    await cache.deleteSection(redirected, `${project.url}#section-later`);
    await cache.syncProjectMember(redirected, `${storage}bob#me`, false);
    // The store refuses on its own too, whatever its caller holds.
    await expect(store.createTask(redirected, { title: "Private", state: "open" })).rejects.toThrow(
      ProjectFolderError,
    );
    expect(() => store.prepareTaskMove(inOther, other, redirected)).toThrow(ProjectFolderError);
    expect(() => store.prepareTaskMove(inOther, redirected, other)).toThrow(ProjectFolderError);
    expect(() => store.comments(redirected, inOther)).toThrow(ProjectFolderError);
    await expect(store.deleteSection(redirected, `${project.url}#s`)).rejects.toThrow(
      ProjectFolderError,
    );
    await expect(store.readProject(project.url)).rejects.toThrow(ProjectFolderError);
    expect(touched(pod, target)).toEqual([]);
    expect(pod.mutations()).toEqual([]);
    expect(failure).toHaveBeenCalled();
    expect(pod.files.has(item.url)).toBe(true);
  });

  it("does not stop work in other projects", async () => {
    const { pod, cache, store, project, other, current } = await setup();
    await repoint(pod, project.url, elsewhere);
    const task = await store.createTask(other, { title: "Move me", state: "open" });
    await cache.refreshProjects();
    await cache.loadTasks(current(other.url));
    const inbox = current(cache.inboxUrl);
    expect(await cache.moveTaskToProject(task, inbox)).toBeDefined();
    const work = current(other.url);
    expect(await cache.archiveProject(work)).toBe(true);
    expect(await cache.deleteProject(work)).toBe(true);
    expect(pod.files.has(other.url)).toBe(false);
  });

  it("still brings in changes made to other projects", async () => {
    const { pod, cache, store, project, other, failure, current } = await setup();
    const listed = async () => {
      const task = await store.createTask(other, { title: "New", state: "open" });
      await cache.invalidate(task.url);
      expect(failure).not.toHaveBeenCalled();
      expect(cache.getSnapshot().tasks[other.url]?.items.map(({ url }) => url)).toContain(task.url);
    };
    await cache.loadTasks(current(other.url));
    // The other project's folder named, and then no folder at all.
    await repoint(pod, project.url, other.tracker.stateStore as string);
    await cache.refreshProjects();
    await listed();
    await change(pod, project.url, (dataset) =>
      node(`${project.url}#this`, dataset).setIri(`${NS.WF}stateStore`, undefined),
    );
    await cache.refreshProjects();
    await listed();
  });

  it("has no say over the project whose folder it names", async () => {
    const { pod, cache, store, project, other, failure, current } = await setup();
    const task = await store.createTask(other, { title: "Done", state: "open" });
    await cache.loadTasks(current(other.url));
    await repoint(pod, project.url, other.tracker.stateStore as string);
    await cache.refreshProjects();
    // A change to the other project lists it after this one.
    await cache.addSection(current(other.url), "Later");
    await cache.loadTasks(current(other.url));
    expect(cache.getSnapshot().projects.at(-1)?.url).toBe(other.url);
    const item = cache.getSnapshot().tasks[other.url]?.items.find(({ url }) => url === task.url);
    expect(await cache.deleteTask(item as StoredTask)).toBe(true);
    expect(failure).not.toHaveBeenCalled();
    expect(pod.files.has(task.url)).toBe(false);
  });

  it("is named when completed tasks can't be cleared because of it", async () => {
    const { pod, cache, project } = await setup();
    expect(cache.projectsToRepair()).toEqual([]);
    await repoint(pod, project.url, elsewhere);
    await cache.refreshProjects();
    expect(await cache.refreshCompletedDeletion()).toBeUndefined();
    expect(cache.projectsToRepair()).toEqual(["Home"]);
  });

  it.each([
    "#Priority category",
    "no task folder at all",
  ])("is not mistaken for an Issues tracker: %s", async (kind) => {
    const { pod, cache, project } = await setup();
    await change(pod, project.url, (dataset) => {
      const tracker = node(`${project.url}#this`, dataset);
      if (kind === "#Priority category") {
        tracker.iris(`${NS.WF}issueCategory`).add(`${project.url}#Priority`);
        tracker.setIri(`${NS.WF}stateStore`, elsewhere);
      } else tracker.setIri(`${NS.WF}stateStore`, undefined);
    });
    await cache.refreshProjects();
    expect(cache.getSnapshot().tasks[project.url]?.error).toBeInstanceOf(ProjectFolderError);
  });

  it("can be repaired in one conditional write, which brings its tasks back", async () => {
    const { pod, cache, store, project, current } = await setup();
    await store.createTask(project, { title: "Kept", state: "open" });
    await repoint(pod, project.url, elsewhere);
    await cache.refreshProjects();
    pod.requests.length = 0;
    expect(await cache.repairProject(current(project.url))).toBeDefined();
    const [write, ...rest] = pod.mutations();
    expect(rest).toEqual([]);
    expect(write).toMatchObject({ url: project.url, method: "PUT" });
    expect(write?.headers.get("If-Match")).toBeTruthy();
    expect((await store.readProject(project.url)).tracker.stateStore).toBe(
      project.tracker.stateStore,
    );
    await cache.loadTasks(current(project.url));
    expect(cache.getSnapshot().tasks[project.url]?.items.map(({ task }) => task.title)).toEqual([
      "Kept",
    ]);
    expect(touched(pod, elsewhere)).toEqual([]);
  });

  it("can be deleted with its own tasks, leaving the other folder alone", async () => {
    const { pod, cache, store, project, current } = await setup();
    const task = await store.createTask(project, { title: "Mine", state: "open" });
    await pod.emptyContainer(own);
    pod.seed(`${own}keep.ttl`, pod.files.get(task.url)?.body ?? "");
    await repoint(pod, project.url, own);
    await cache.refreshProjects();
    pod.requests.length = 0;
    expect(await cache.deleteProject(current(project.url))).toBe(true);
    expect(pod.files.has(project.url)).toBe(false);
    expect(pod.files.has(task.url)).toBe(false);
    expect(pod.files.has(`${own}keep.ttl`)).toBe(true);
    expect(touched(pod, own)).toEqual([]);
  });

  it("opens Share and removes an editor", async () => {
    const { pod, store, project } = await setup();
    const bob = "https://bob.test/#me";
    const synced = vi.fn(async () => {});
    const linked: typeof fetch = async (input, init) => {
      if (init?.method === "HEAD") {
        const url = String(input);
        return new Response(null, { headers: { Link: `<${url}.acl>; rel="acl"` } });
      }
      const response = await pod.fetch(input, init);
      const headers = new Headers(response.headers);
      headers.set("Link", `<${String(input)}.acl>; rel="acl"`);
      return new Response(response.body, { status: response.status, headers });
    };
    const adapter = new TasksSharingAdapter({
      fetch: linked,
      webId,
      trackerUrl: project.url,
      folderUrl: project.tracker.stateStore as string,
      storageUrl: storage,
      projectsContainer: store.projects,
      ensurePrivate: async () => true,
      syncMembers: synced,
    });
    const load = () => adapter.load(project.url, new AbortController().signal);
    await load();
    await adapter.setPerson(project.url, bob, "editor");
    synced.mockClear();
    await repoint(pod, project.url, own);
    expect((await load()).people.map((person) => person.webId)).toContain(bob);
    await adapter.setPerson(project.url, bob, null);
    expect((await load()).people.map((person) => person.webId)).toEqual([webId]);
    for (const resource of [project.url, project.tracker.stateStore])
      expect(pod.files.get(`${resource}.acl`)?.body).not.toContain(bob);
    // The member list waits for the repair: syncing it needs the project's tasks.
    expect(synced).not.toHaveBeenCalled();
    expect(touched(pod, own)).toEqual([]);
  });

  it("keeps Tasks usable when the project is the Inbox", async () => {
    const { pod, store, project, current, cache } = await setup();
    await repoint(pod, cache.inboxUrl, elsewhere);
    const reopened = new TasksCache(store, vi.fn(), webId);
    await reopened.start();
    expect(reopened.getSnapshot().status).toBe("ready");
    expect(reopened.getSnapshot().tasks[cache.inboxUrl]?.error).toBeInstanceOf(ProjectFolderError);
    const inbox = reopened.getSnapshot().projects.find((item) => item.url === cache.inboxUrl);
    expect(await reopened.repairProject(inbox as StoredProject)).toBeDefined();
    expect(reopened.getSnapshot().tasks[cache.inboxUrl]?.error).toBeUndefined();
    expect(current(project.url)).toBeDefined();
    expect(touched(pod, elsewhere)).toEqual([]);
  });

  it("never resumes an Inbox cleanup outside the Inbox's own folder", async () => {
    const { pod, store, cache } = await setup();
    await pod.emptyContainer(own);
    await change(pod, cache.inboxUrl, (dataset) => {
      const tracker = node(`${cache.inboxUrl}#this`, dataset);
      tracker.setIri(`${NS.WF}stateStore`, own);
      tracker.setText(`${NS.SCHEDULING}initializationState`, "cleanup");
      tracker.setIri(`${NS.SCHEDULING}cleanupResources`, own);
      node(own, dataset).setText(`${NS.SCHEDULING}cleanupEtag`, '"1"');
    });
    await expect(store.bootstrapInbox()).rejects.toThrow();
    expect(pod.files.has(own)).toBe(true);
  });

  it("is left out of a plain listing, and only the app's own projects can be repaired", async () => {
    const { pod, store, project, other } = await setup(TaskStore);
    await repoint(pod, project.url, elsewhere);
    const listed = (await store.listProjects()).map(({ url }) => url);
    expect(listed).toContain(other.url);
    expect(listed).not.toContain(project.url);
    expect(store.canRepairProjectFolder(project.url)).toBe(true);
    expect(store.canRepairProjectFolder(`${own}tracker.ttl`)).toBe(false);
  });

  it("is not rewritten when its folder is already right", async () => {
    const { pod, store, project } = await setup();
    pod.requests.length = 0;
    expect((await store.repairProjectFolder(project.url)).url).toBe(project.url);
    expect(pod.mutations()).toEqual([]);
  });
});
