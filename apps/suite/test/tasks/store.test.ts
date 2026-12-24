// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import type { OwnerOnlySweep } from "@jeswr/pod-access";
import { Writer } from "n3";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  classifyError,
  ModelError,
  ProjectFolderError,
} from "../../src/apps/tasks/lib/model/errors";
import { RdfIO, requireEtag } from "../../src/apps/tasks/lib/model/io";
import {
  DataFactory,
  Node,
  NS,
  node,
  parse,
  Store,
  serialize,
} from "../../src/apps/tasks/lib/model/rdf";
import { TaskStore } from "../../src/apps/tasks/lib/model/store";
import { createTracker } from "../../src/apps/tasks/lib/model/tracker";
import { TypeIndex } from "../../src/apps/tasks/lib/model/type-index";
import { now, Pod, storage, webId } from "./pod";

const projects = `${storage}tasks/projects/`;
const indexUrl = `${storage}settings/privateTypeIndex.ttl`;
const preferencesUrl = `${storage}settings/prefs.ttl`;
const initializationState = `${NS.SCHEDULING}initializationState`;
const initializationOwner = `${NS.SCHEDULING}initializationOwner`;
const cleanupResources = `${NS.SCHEDULING}cleanupResources`;
const cleanupEtag = `${NS.SCHEDULING}cleanupEtag`;
function store(pod: Pod, extra = {}) {
  return new TaskStore({
    storage,
    webId,
    fetch: pod.fetch,
    ensurePrivateTasksAccess: pod.ensurePrivateIndexAccess,
    ensurePrivateIndexAccess: pod.ensurePrivateIndexAccess,
    now: () => now,
    uuid: () => "task-1",
    ...extra,
  });
}
afterEach(() => vi.restoreAllMocks());

/** An Inbox whose creator never recorded that it finished, so opening it must adopt it. */
async function unfinish(pod: Pod, url: string) {
  const dataset = await pod.dataset(url);
  node(`${url}#this`, dataset).clear(initializationState);
  pod.seed(url, await serialize(dataset));
}
describe("project discovery and first use", () => {
  it.each([
    "create",
    "inbox",
  ])("requires a privacy verifier before %s initialization", async (mode) => {
    const pod = new Pod();
    const tasks = store(pod, { ensurePrivateTasksAccess: undefined, typeIndex: false });
    await expect(
      mode === "create" ? tasks.createProject("Private") : tasks.bootstrapInbox(),
    ).rejects.toThrow("Tasks ACL/ACP access verifier");
    expect(pod.mutations()).toEqual([]);
  });
  it.each([
    false,
    true,
  ])("fails closed on unconfirmed Tasks privacy (existing root: %s)", async (existing) => {
    const pod = new Pod();
    const root = `${storage}tasks/`;
    if (existing) pod.seed(root, `<${root}> a <${NS.LDP}BasicContainer>.`);
    const verify = vi.fn(async () => false);
    const tasks = store(pod, { ensurePrivateTasksAccess: verify });
    await expect(tasks.createProject("Private")).rejects.toMatchObject({ status: 403, url: root });
    expect(verify).toHaveBeenCalledWith(root, webId);
    expect(pod.mutations().every((request) => request.url === root)).toBe(true);
    expect(pod.files.has(projects)).toBe(false);
  });
  it("awaits root privacy before writing project data and rechecks before Inbox adoption", async () => {
    const pod = new Pod();
    const root = `${storage}tasks/`;
    let protectedRoot = false;
    let release = () => {};
    let entered = () => {};
    const protection = new Promise<void>((resolve) => {
      release = resolve;
    });
    const checking = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const verify = vi.fn(async (url: string, owner: string) => {
      expect(owner).toBe(webId);
      if (url === root) {
        expect((await pod.dataset(root)).size).toBe(1);
        entered();
        await protection;
        protectedRoot = true;
      }
      // The projects folder is only looked at beside the root; nothing is written until both pass.
      else if (url !== projects) expect(protectedRoot).toBe(true);
      return true;
    });
    pod.intercept = (request) => {
      if (request.method !== "GET" && request.url.startsWith(projects))
        expect(protectedRoot).toBe(true);
      return undefined;
    };
    const tasks = store(pod, { ensurePrivateTasksAccess: verify, typeIndex: false });
    const bootstrap = tasks.bootstrapInbox();
    await checking;
    expect(pod.files.has(projects)).toBe(false);
    expect(pod.mutations().map((request) => request.url)).toEqual([root]);
    release();
    await bootstrap;
    const writes = pod.mutations().length;
    verify.mockResolvedValue(false);
    await expect(tasks.bootstrapInbox()).rejects.toMatchObject({ status: 403, url: root });
    expect(pod.mutations()).toHaveLength(writes);
    verify.mockRejectedValue(new Error("Unreadable policy"));
    await expect(tasks.createProject("Another")).rejects.toThrow("Unreadable policy");
    expect(pod.mutations()).toHaveLength(writes);
  });
  it("preserves deliberate grants on other projects during creation and Inbox adoption", async () => {
    const pod = new Pod();
    const tasks = store(pod, { typeIndex: false });
    const shared = await tasks.createProject("Shared");
    const sharedTask = await tasks.createTask(shared, { title: "Shared task", state: "open" });
    const bob = "https://bob.test/profile#me";
    const grants = new Map([
      [shared.url, [webId, bob]],
      [shared.tracker.stateStore, [webId, bob]],
      [sharedTask.url, [webId, bob]],
    ]);
    const savedGrants = structuredClone(grants);
    const savedFiles = [shared.url, shared.tracker.stateStore as string, sharedTask.url].map(
      (url) => [url, { ...pod.files.get(url) }] as const,
    );
    const verify = vi.fn(async (url: string, owner: string) => {
      expect(owner).toBe(webId);
      // Each target's effective policy is checked; unrelated project grants remain valid.
      return !grants.has(url);
    });
    const privateTasks = store(pod, { ensurePrivateTasksAccess: verify, typeIndex: false });
    const privateProject = await privateTasks.createProject("Private");
    const inbox = await privateTasks.bootstrapInbox();
    expect((await privateTasks.bootstrapInbox()).tracker.id).toBe(inbox.tracker.id);
    const checked = new Set(verify.mock.calls.map(([url]) => url));
    expect(checked).toEqual(
      new Set([
        `${storage}tasks/`,
        projects,
        privateProject.url,
        privateProject.tracker.stateStore,
        inbox.url,
        inbox.tracker.stateStore,
      ]),
    );
    expect(grants).toEqual(savedGrants);
    for (const [url, file] of savedFiles) expect(pod.files.get(url)).toEqual(file);
  });
  it.each([
    projects,
    `${projects}private.ttl`,
    `${projects}private/`,
  ])("checks effective privacy at %s before initializing project data", async (denied) => {
    const pod = new Pod();
    const verify = vi.fn(async (url: string) => url !== denied);
    const tasks = store(pod, { ensurePrivateTasksAccess: verify, typeIndex: false });
    await expect(tasks.createProject("Private")).rejects.toMatchObject({
      status: 403,
      url: denied,
    });
    expect(verify).toHaveBeenCalledWith(denied, webId);
    expect(
      pod.mutations().every((request) => [projects, `${storage}tasks/`].includes(request.url)),
    ).toBe(true);
    expect(pod.files.has(`${projects}private.ttl`)).toBe(false);
    expect(pod.files.has(`${projects}private/`)).toBe(false);
  });
  it.each([
    projects,
    `${projects}inbox.ttl`,
    `${projects}inbox/`,
  ])("rejects an unconfirmed policy at %s before adopting the Inbox", async (denied) => {
    const pod = new Pod();
    const inbox = await store(pod, { typeIndex: false }).bootstrapInbox();
    const tracker = { ...pod.files.get(inbox.url) };
    const container = { ...pod.files.get(inbox.tracker.stateStore as string) };
    const writes = pod.mutations().length;
    const verify = vi.fn(
      async (url: string, _owner: string, _sweep?: OwnerOnlySweep) => url !== denied,
    );
    const tasks = store(pod, { ensurePrivateTasksAccess: verify, typeIndex: false });
    await expect(tasks.bootstrapInbox()).rejects.toMatchObject({ status: 403, url: denied });
    // Reopening shares reads, except for the folder that tasks are written into next.
    expect(verify).toHaveBeenCalledWith(denied, webId, expect.anything());
    const sweeps = new Map(verify.mock.calls.map(([url, , sweep]) => [url, sweep]));
    expect(sweeps.get(`${projects}inbox.ttl`)).toBe(sweeps.get(projects));
    expect(sweeps.get(`${projects}inbox/`)).not.toBe(sweeps.get(projects));
    expect(pod.mutations()).toHaveLength(writes);
    expect(pod.files.get(inbox.url)).toEqual(tracker);
    expect(pod.files.get(inbox.tracker.stateStore as string)).toEqual(container);
  });
  it.each([
    "create",
    "adopt",
  ])("shares no privacy reads between the checks that %s an Inbox", async (mode) => {
    const pod = new Pod();
    if (mode === "adopt") {
      await store(pod).bootstrapInbox();
      // Finished except for its registration, which has to be written again.
      pod.seed(indexUrl, "");
    }
    const calls: unknown[][] = [];
    const verify = async (...target: [string, string, unknown?]) => {
      calls.push([...target, pod.mutations().length]);
      return true;
    };
    const before = pod.mutations().length;
    await store(pod, {
      ensurePrivateTasksAccess: verify,
      ensurePrivateIndexAccess: verify,
    }).bootstrapInbox();
    expect(pod.mutations().length).toBeGreaterThan(before);
    // Shared reads belong to the first look alone: none once a check has gone without them,
    // and nothing is written while checks still share.
    const first = calls.findIndex((call) => call.length === 3);
    expect(calls.slice(first).every((call) => call.length === 3)).toBe(true);
    for (const call of calls.slice(0, first)) expect(call.at(-1)).toBe(before);
    const alone = (target: string) => calls.some((call) => call[0] === target && call.length === 3);
    for (const target of [
      `${storage}tasks/`,
      projects,
      `${projects}inbox.ttl`,
      `${projects}inbox/`,
      indexUrl,
    ])
      expect(alone(target), target).toBe(true);
  });
  it("checks a new project's tracker and folder side by side, and writes only after both", async () => {
    // One after another, these two walks made the first ever visit to Tasks half a second slower.
    const pod = new Pod();
    const targets = [`${projects}private.ttl`, `${projects}private/`];
    const waiting = new Map<string, () => void>();
    const verify = vi.fn((url: string) =>
      targets.includes(url)
        ? new Promise<boolean>((resolve) => waiting.set(url, () => resolve(true)))
        : Promise.resolve(true),
    );
    const tasks = store(pod, { ensurePrivateTasksAccess: verify, typeIndex: false });
    const creating = tasks.createProject("Private");
    await vi.waitFor(() => expect([...waiting.keys()]).toEqual(targets));
    for (const target of targets) {
      expect(pod.files.has(`${projects}private.ttl`)).toBe(false);
      expect(pod.files.has(`${projects}private/`)).toBe(false);
      waiting.get(target)?.();
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    await expect(creating).resolves.toMatchObject({ url: targets[0] });
  });
  it.each(["create", "adopt"])("awaits stateStore privacy before %s writes", async (mode) => {
    const pod = new Pod();
    if (mode === "adopt") await store(pod, { typeIndex: false }).bootstrapInbox();
    const name = mode === "create" ? "private" : "inbox";
    let release = () => {};
    let entered = () => {};
    const protection = new Promise<void>((resolve) => {
      release = resolve;
    });
    const checking = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const verify = vi.fn(async (url: string) => {
      if (url === `${projects}${name}/`) {
        entered();
        await protection;
      }
      return true;
    });
    const tasks = store(pod, { ensurePrivateTasksAccess: verify, typeIndex: false });
    const writes = pod.mutations().length;
    const pending = mode === "create" ? tasks.createProject("Private") : tasks.bootstrapInbox();
    await checking;
    expect(
      pod
        .mutations()
        .slice(writes)
        .every((request) => [projects, `${storage}tasks/`].includes(request.url)),
    ).toBe(true);
    release();
    expect((await pending).url).toBe(`${projects}${name}.ttl`);
  });
  it.each([
    "container",
    "registration",
  ])("compensates failed %s creation and reuses the project slug on retry", async (failure) => {
    const pod = new Pod();
    const tasks = store(pod);
    const url = `${projects}home.ttl`;
    pod.intercept = (request) =>
      request.method === "PUT" &&
      request.url === (failure === "container" ? `${projects}home/` : indexUrl)
        ? new Response(null, { status: 503 })
        : undefined;
    await expect(tasks.createProject("Home")).rejects.toMatchObject({ status: 503 });
    expect(pod.files.has(url)).toBe(false);
    expect(await tasks.listProjects()).toEqual([]);
    expect(
      pod.requests
        .find((request) => request.method === "DELETE" && request.url === url)
        ?.headers.get("If-Match"),
    ).toBe('"2"');
    pod.intercept = undefined;
    // A new model instance also reuses the identity after compensation.
    expect((await store(pod).createProject("Home")).url).toBe(url);
    expect((await tasks.listProjects()).map((project) => project.url)).toEqual([url]);
    expect(await new RdfIO(pod.fetch).list(`${projects}home/`)).toEqual([]);
  });
  it("blocks the same project reservation until recoverable compensation succeeds", async () => {
    const pod = new Pod();
    const tasks = store(pod, { typeIndex: false });
    const url = `${projects}home.ttl`;
    pod.intercept = (request) =>
      request.method === "DELETE" ||
      (request.method === "PUT" && request.url === `${projects}home/`)
        ? new Response(null, { status: 503 })
        : undefined;
    await expect(tasks.createProject("Home")).rejects.toThrow(AggregateError);
    const reservations = () =>
      pod
        .mutations()
        .filter(
          (request) =>
            request.method === "PUT" &&
            request.url.endsWith(".ttl") &&
            request.headers.get("If-None-Match") === "*",
        );
    await expect(tasks.createProject("Home")).rejects.toMatchObject({ status: 503 });
    expect(reservations()).toHaveLength(1);
    expect((await tasks.createProject("Unrelated")).tracker.title).toBe("Unrelated");
    pod.intercept = undefined;
    expect((await tasks.createProject("Home")).url).toBe(url);
    expect(reservations().map((request) => request.url)).toEqual([
      url,
      `${projects}unrelated.ttl`,
      url,
    ]);
  });
  it("does not compensate over concurrent edits and accepts an already removed tracker", async () => {
    const pod = new Pod();
    const tasks = store(pod, { typeIndex: false });
    const url = `${projects}home.ttl`;
    pod.intercept = (request) => {
      if (request.method === "PUT" && request.url === `${projects}home/`) {
        pod.seed(
          url,
          `<#this> a <${NS.WF}Tracker>; <${NS.WF}stateStore> <home/>; <${NS.DCT}title> "Concurrent".`,
        );
        return new Response(null, { status: 503 });
      }
      return undefined;
    };
    await expect(tasks.createProject("Home")).rejects.toMatchObject({ status: 503 });
    expect((await tasks.readProject(url)).tracker.title).toBe("Concurrent");
    pod.intercept = undefined;
    expect((await tasks.createProject("Another")).tracker.title).toBe("Another");
    expect((await tasks.createProject("Home")).url).toBe(`${projects}home-2.ttl`);
    expect((await tasks.readProject(url)).tracker.title).toBe("Concurrent");
    pod.intercept = (request) =>
      request.method === "DELETE" ? new Response(null, { status: 404 }) : undefined;
    pod.files.delete(url);
    expect((await tasks.createProject("Home")).url).toBe(url);
  });
  it.each([
    "registration",
    "finalization",
  ])("preserves an Inbox adopted during the creator's failed %s", async (phase) => {
    const pod = new Pod();
    const url = `${projects}inbox.ttl`;
    const container = `${projects}inbox/`;
    await new TypeIndex(
      new RdfIO(pod.fetch),
      storage,
      webId,
      pod.ensurePrivateIndexAccess,
    ).register([]);
    const entered = Promise.withResolvers<void>();
    const released = Promise.withResolvers<void>();
    let blocked = false;
    let failRegistration = phase === "registration";
    const creatorFetch: typeof fetch = async (input, init) => {
      const target = String(input);
      if (init?.method === "PUT" && target === indexUrl) {
        if (!blocked) {
          blocked = true;
          entered.resolve();
          await released.promise;
        }
        if (failRegistration) {
          failRegistration = false;
          return new Response(null, { status: 503 });
        }
      }
      return pod.fetch(input, init);
    };
    const creator = store(pod, { fetch: creatorFetch });
    const creation = creator.bootstrapInbox();
    const failed =
      phase === "registration"
        ? expect(creation).rejects.toMatchObject({ status: 503 })
        : expect(creation).resolves.toMatchObject({ url });
    await entered.promise;
    const previousTracker = pod.files.get(url)?.body;
    const previousContainer = pod.files.get(container)?.body;
    const adopter = store(pod);
    let adopted: Awaited<ReturnType<TaskStore["bootstrapInbox"]>>;
    try {
      adopted = await adopter.bootstrapInbox();
      expect(adopted.tracker.title).toBe("Inbox");
      expect(pod.files.get(url)?.body).not.toBe(previousTracker);
      expect(pod.files.get(container)?.body).toBe(previousContainer);
    } finally {
      released.resolve();
    }
    await failed;
    expect(pod.files.has(url)).toBe(true);
    expect(pod.files.has(container)).toBe(true);
    expect((await adopter.readProject(url)).tracker.title).toBe(adopted.tracker.title);
    expect(
      (await adopter.createTask(adopted, { title: "Survives", state: "open" })).task.title,
    ).toBe("Survives");
    // Stale compensation is retired and cannot block another project.
    expect((await creator.createProject("Another")).tracker.title).toBe("Another");
    expect(pod.files.has(url)).toBe(true);
    expect(pod.files.has(container)).toBe(true);
  });
  it.each([
    "claim",
    "finalization",
  ])("retries a conditional Inbox %s conflict and preserves the concurrent revision", async (phase) => {
    const pod = new Pod();
    const tasks = store(pod, { typeIndex: false });
    const inbox = await tasks.bootstrapInbox();
    await unfinish(pod, inbox.url);
    let writes = 0;
    let conflicted = false;
    pod.intercept = async (request) => {
      if (request.url === inbox.url && request.method === "PUT") {
        writes++;
        if (writes === (phase === "claim" ? 1 : 2)) {
          conflicted = true;
          const dataset = await pod.dataset(inbox.url);
          node(inbox.tracker.id, dataset).setText(`${NS.DCT}title`, "Adopted elsewhere");
          pod.seed(inbox.url, await serialize(dataset));
        }
      }
      return undefined;
    };
    const adopted = await tasks.bootstrapInbox();
    expect(conflicted).toBe(true);
    expect(adopted.tracker.title).toBe("Adopted elsewhere");
    expect(adopted.tracker.modified?.getTime()).toBeGreaterThan(
      inbox.tracker.modified?.getTime() as number,
    );
    expect(pod.mutations().some((request) => request.method === "DELETE")).toBe(false);
  });
  it("resumes active cleanup and fences delayed deletes from the previous owner", async () => {
    const pod = new Pod();
    pod.contentEtags = true;
    const url = `${projects}inbox.ttl`;
    const container = `${projects}inbox/`;
    const entered = Promise.withResolvers<void>();
    const released = Promise.withResolvers<void>();
    const creator = store(pod, {
      fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
        if (init?.method === "PUT" && String(input) === indexUrl)
          return new Response(null, { status: 503 });
        if (init?.method === "DELETE" && String(input) === container) {
          entered.resolve();
          await released.promise;
        }
        return pod.fetch(input, init);
      },
    });
    const failed = expect(creator.bootstrapInbox()).rejects.toMatchObject({ status: 503 });
    await entered.promise;
    const previousContainer = pod.files.get(container)?.body;
    const adopter = store(pod);
    try {
      const adopted = await adopter.bootstrapInbox();
      expect(pod.files.has(url)).toBe(true);
      expect(pod.files.get(container)?.body).not.toBe(previousContainer);
      expect((await adopter.createTask(adopted, { title: "Safe", state: "open" })).task.title).toBe(
        "Safe",
      );
    } finally {
      released.resolve();
    }
    await failed;
    expect(pod.files.has(url)).toBe(true);
    expect(pod.files.has(container)).toBe(true);
    const adopted = await adopter.bootstrapInbox();
    expect((await adopter.listTasks(adopted.tracker.stateStore as string))[0]?.task.title).toBe(
      "Safe",
    );
  });
  it.each([
    "container",
    "tracker",
  ])("resumes interrupted %s deletion after discarding the original store", async (phase) => {
    const pod = new Pod();
    pod.omitPutEtags = true;
    const url = `${projects}inbox.ttl`;
    const container = `${projects}inbox/`;
    pod.intercept = (request) =>
      (request.method === "PUT" && request.url === indexUrl) ||
      (request.method === "DELETE" && request.url === (phase === "container" ? container : url))
        ? new Response(null, { status: 503 })
        : undefined;
    await expect(store(pod).bootstrapInbox()).rejects.toThrow(AggregateError);
    const dataset = await pod.dataset(url);
    const marker = node(`${url}#this`, dataset);
    expect(marker.text(initializationState)).toBe("cleanup");
    expect(marker.text(initializationOwner)).toBeTruthy();
    expect([...marker.iris(cleanupResources)]).toEqual([container]);
    expect(node(container, dataset).text(cleanupEtag)).toBe('"1"');
    const markerEtag = `"${pod.files.get(url)?.version}"`;
    const start = pod.requests.length;
    pod.intercept = undefined;
    const restarted = store(pod);
    const inbox = await restarted.bootstrapInbox();
    const recovery = pod.requests.slice(start);
    const claim = recovery.find((request) => request.url === url && request.method === "PUT");
    expect(claim?.headers.get("If-Match")).toBe(markerEtag);
    const claimed = await parse(url, claim?.body as string);
    expect(node(`${url}#this`, claimed).text(initializationOwner)).not.toBe(
      marker.text(initializationOwner),
    );
    expect(recovery.findIndex((request) => request.method === "DELETE")).toBeGreaterThan(
      recovery.indexOf(claim as (typeof recovery)[number]),
    );
    expect(
      recovery
        .filter((request) => request.method === "DELETE")
        .map((request) => [request.url, request.headers.get("If-Match")]),
    ).toEqual([
      [container, '"1"'],
      [url, '"3"'],
    ]);
    expect(inbox.url).toBe(url);
    expect(node(inbox.tracker.id, inbox.dataset).text(initializationState)).toBe("ready");
    expect(
      (await restarted.createTask(inbox, { title: "Recovered", state: "open" })).task.title,
    ).toBe("Recovered");
  });
  it("preserves adoption that wins the restarted cleanup's conditional marker claim", async () => {
    const pod = new Pod();
    const url = `${projects}inbox.ttl`;
    const container = `${projects}inbox/`;
    pod.intercept = (request) =>
      (request.method === "PUT" && request.url === indexUrl) || request.method === "DELETE"
        ? new Response(null, { status: 503 })
        : undefined;
    await expect(store(pod).bootstrapInbox()).rejects.toThrow(AggregateError);
    let adopted = false;
    const start = pod.requests.length;
    pod.intercept = async (request) => {
      if (!adopted && request.method === "PUT" && request.url === url) {
        adopted = true;
        const dataset = await pod.dataset(url);
        const marker = node(`${url}#this`, dataset);
        marker.clear(initializationState);
        marker.setText(initializationOwner, "another-owner");
        marker.setText(`${NS.DCT}title`, "Adopted");
        pod.seed(url, await serialize(dataset));
      }
      return undefined;
    };
    const inbox = await store(pod).bootstrapInbox();
    expect(inbox.tracker.title).toBe("Adopted");
    expect(pod.files.has(container)).toBe(true);
    expect(pod.requests.slice(start).filter((request) => request.method === "DELETE")).toEqual([]);
  });
  it.each([
    "owner",
    "resource",
    "validator",
  ])("rejects a persisted cleanup marker with invalid %s before deleting resources", async (field) => {
    const pod = new Pod();
    const url = `${projects}inbox.ttl`;
    const container = `${projects}inbox/`;
    const tasks = store(pod, { typeIndex: false });
    const inbox = await tasks.bootstrapInbox();
    const dataset = new Store([...inbox.dataset]);
    const marker = node(inbox.tracker.id, dataset);
    marker.setText(initializationState, "cleanup");
    if (field === "owner") marker.clear(initializationOwner);
    else marker.setText(initializationOwner, "cleanup-owner");
    const target = field === "resource" ? `${storage}unrelated/` : container;
    marker.iris(cleanupResources).add(target);
    if (field !== "validator") node(target, dataset).setText(cleanupEtag, '"1"');
    pod.seed(url, await serialize(dataset));
    const start = pod.requests.length;
    const bootstrap = store(pod, { typeIndex: false }).bootstrapInbox();
    if (field === "validator") await expect(bootstrap).rejects.toThrow("ETag");
    else await expect(bootstrap).rejects.toMatchObject({ status: 412 });
    expect(pod.requests.slice(start).filter((request) => request.method !== "GET")).toEqual([]);
    expect(pod.files.has(container)).toBe(true);
  });
  it("resumes cleanup that starts between the Inbox lookup and the adoption read", async () => {
    const pod = new Pod();
    const tasks = store(pod, { typeIndex: false });
    const inbox = await tasks.bootstrapInbox();
    const container = inbox.tracker.stateStore as string;
    await unfinish(pod, inbox.url);
    let reads = 0;
    pod.intercept = async (request) => {
      if (request.method === "GET" && request.url === inbox.url && ++reads === 3) {
        const dataset = await pod.dataset(inbox.url);
        const marker = node(inbox.tracker.id, dataset);
        marker.setText(initializationState, "cleanup");
        marker.setText(initializationOwner, "another-cleaner");
        marker.iris(cleanupResources).add(container);
        node(container, dataset).setText(cleanupEtag, '"1"');
        pod.seed(inbox.url, await serialize(dataset));
      }
      return undefined;
    };
    const recovered = await tasks.bootstrapInbox();
    expect(recovered.tracker.title).toBe("Inbox");
    expect(node(recovered.tracker.id, recovered.dataset).text(initializationState)).toBe("ready");
    expect(
      pod.requests.some((request) => request.method === "DELETE" && request.url === container),
    ).toBe(true);
  });
  it("reopens a finished Inbox without writing, and records that an adopted one is finished", async () => {
    const pod = new Pod();
    const inbox = await store(pod).bootstrapInbox();
    const writes = pod.mutations().length;
    const again = await store(pod).bootstrapInbox();
    expect(again.etag).toBe(inbox.etag);
    expect(again.tracker.title).toBe("Inbox");
    expect(pod.mutations()).toHaveLength(writes);
    await unfinish(pod, inbox.url);
    await store(pod).bootstrapInbox();
    const adopted = pod.mutations().length;
    expect(adopted).toBeGreaterThan(writes);
    await store(pod).bootstrapInbox();
    expect(pod.mutations()).toHaveLength(adopted);
  });
  it.each([
    "folder",
    "registration",
    "index",
  ])("repairs a finished Inbox whose %s has gone", async (missing) => {
    const pod = new Pod();
    const inbox = await store(pod).bootstrapInbox();
    const container = inbox.tracker.stateStore as string;
    if (missing === "folder") pod.files.delete(container);
    else if (missing === "registration") {
      const dataset = await pod.dataset(indexUrl);
      for (const quad of dataset.match(null, null, DataFactory.namedNode(container)))
        dataset.delete(quad);
      pod.seed(indexUrl, await serialize(dataset));
    } else {
      const preferences = `${storage}settings/prefs.ttl`;
      const dataset = await pod.dataset(preferences);
      node(webId, dataset).clear(`${NS.SOLID}privateTypeIndex`);
      pod.seed(preferences, await serialize(dataset));
    }
    await store(pod).bootstrapInbox();
    expect(pod.files.has(container)).toBe(true);
    expect(
      (await pod.dataset(indexUrl)).match(null, null, DataFactory.namedNode(container)).size,
    ).toBe(1);
  });
  it("refuses to reopen a finished Inbox when the private Type Index is not private", async () => {
    const pod = new Pod();
    await store(pod).bootstrapInbox();
    const writes = pod.mutations().length;
    await expect(
      store(pod, { ensurePrivateIndexAccess: async () => false }).bootstrapInbox(),
    ).rejects.toMatchObject({ status: 403, url: indexUrl });
    await expect(
      store(pod, { ensurePrivateIndexAccess: undefined }).bootstrapInbox(),
    ).rejects.toThrow("access verifier");
    expect(pod.mutations()).toHaveLength(writes);
  });
  it("refuses to reopen a finished Inbox without a privacy verifier", async () => {
    const pod = new Pod();
    await store(pod).bootstrapInbox();
    const writes = pod.mutations().length;
    await expect(
      store(pod, { ensurePrivateTasksAccess: undefined }).bootstrapInbox(),
    ).rejects.toThrow("Tasks ACL/ACP access verifier");
    expect(pod.mutations()).toHaveLength(writes);
  });
  it("creates no project beside an access document it cannot read", async () => {
    const pod = new Pod();
    pod.intercept = (request) =>
      request.url === `${projects}garden/.acl` ? new Response(null, { status: 503 }) : undefined;
    await expect(store(pod).createProject("Garden")).rejects.toMatchObject({ status: 503 });
    expect(pod.files.has(`${projects}garden.ttl`)).toBe(false);
  });
  it("drops its own unfinished cleanup when someone else has finished the Inbox", async () => {
    const pod = new Pod();
    const url = `${projects}inbox.ttl`;
    const tasks = store(pod, { typeIndex: false });
    pod.intercept = async (request) =>
      request.url === `${projects}inbox/` && request.method === "PUT"
        ? new Response(null, { status: 500 })
        : request.method === "DELETE"
          ? new Response(null, { status: 503 })
          : undefined;
    await expect(tasks.bootstrapInbox()).rejects.toThrow();
    pod.intercept = undefined;
    await store(pod, { typeIndex: false }).bootstrapInbox();
    expect((await tasks.bootstrapInbox()).url).toBe(url);
    expect(pod.files.has(url)).toBe(true);
    const writes = pod.mutations().length;
    await tasks.bootstrapInbox();
    expect(pod.mutations()).toHaveLength(writes);
  });
  it("fails to list projects when the Type Index cannot be read", async () => {
    const pod = new Pod();
    await store(pod).bootstrapInbox();
    pod.intercept = async (request) =>
      request.url === indexUrl ? new Response(null, { status: 500 }) : undefined;
    await expect(store(pod).listProjects()).rejects.toMatchObject({ status: 500 });
  });
  it("adopts an existing Inbox without a modification timestamp", async () => {
    const pod = new Pod();
    const url = `${projects}inbox.ttl`;
    const tasks = store(pod, { typeIndex: false });
    await tasks.bootstrapInbox();
    const dataset = await pod.dataset(url);
    node(`${url}#this`, dataset).clear(`${NS.DCT}modified`);
    pod.seed(url, await serialize(dataset));
    await unfinish(pod, url);
    expect((await tasks.bootstrapInbox()).tracker.modified).toEqual(new Date(now.getTime() + 1));
  });
  it("creates and adopts projects when all successful PUTs omit ETags", async () => {
    const pod = new Pod();
    pod.omitPutEtags = true;
    const tasks = store(pod);
    const project = await tasks.createProject("Home");
    expect(project.etag).toBeTruthy();
    const inbox = await tasks.bootstrapInbox();
    const adopted = await store(pod).bootstrapInbox();
    expect(adopted.tracker.id).toBe(inbox.tracker.id);
    expect((await tasks.createTask(project, { title: "Works", state: "open" })).etag).toBeTruthy();
    expect(
      pod
        .mutations()
        .filter((request) => request.url.endsWith("/") && request.headers.has("If-Match")),
    ).toEqual([]);
    expect(await new RdfIO(pod.fetch).list(project.tracker.stateStore as string)).toHaveLength(1);
  });
  it("compensates with read-back validators when successful PUTs omit ETags", async () => {
    const pod = new Pod();
    pod.omitPutEtags = true;
    const tasks = store(pod);
    pod.intercept = (request) =>
      request.method === "PUT" && request.url === indexUrl
        ? new Response(null, { status: 503 })
        : undefined;
    await expect(tasks.createProject("Home")).rejects.toMatchObject({ status: 503 });
    expect(pod.files.has(`${projects}home.ttl`)).toBe(false);
    expect(pod.files.has(`${projects}home/`)).toBe(false);
    pod.intercept = undefined;
    expect((await tasks.createProject("Home")).url).toBe(`${projects}home.ttl`);
  });
  it.each([
    "missing",
    "conflicting",
    "additional",
  ])("does not compensate a container with a %s generation token in read-back", async (token) => {
    const pod = new Pod();
    pod.omitPutEtags = true;
    const container = `${projects}home/`;
    let replaced = false;
    pod.intercept = async (request) => {
      if (
        request.method === "GET" &&
        request.url === container &&
        pod.files.has(container) &&
        !replaced
      ) {
        replaced = true;
        const dataset = await pod.dataset(container);
        const marker = node(container, dataset);
        if (token === "missing") marker.clear(initializationOwner);
        else if (token === "conflicting") marker.setText(initializationOwner, "another-owner");
        else
          marker
            .nodes(initializationOwner)
            .add(new Node(DataFactory.literal("another-owner"), dataset, DataFactory));
        pod.seed(container, await serialize(dataset));
      }
      if (request.method === "PUT" && request.url === indexUrl)
        return new Response(null, { status: 503 });
      return undefined;
    };
    await expect(store(pod).createProject("Home")).rejects.toMatchObject({ status: 503 });
    expect(replaced).toBe(true);
    expect(pod.files.has(container)).toBe(true);
    expect(pod.files.has(`${projects}home.ttl`)).toBe(false);
    expect(
      pod
        .mutations()
        .filter((request) => request.method === "DELETE")
        .map((request) => request.url),
    ).toEqual([`${projects}home.ttl`]);
  });
  it.each([
    "matching",
    "different slug",
    "duplicate slug",
    "conflicting owner",
    "nonempty",
    "missing ETag",
    "weak ETag",
    "edited before DELETE",
  ])("fences cleanup after CSS discards the container PUT body (%s)", async (scenario) => {
    const pod = new Pod();
    pod.omitPutEtags = true;
    const tasks = store(pod, { typeIndex: false });
    const tracker = `${projects}home.ttl`;
    const container = `${projects}home/`;
    const cssSlug = "urn:npm:solid:community-server:http:slug";
    let failed = false;
    pod.intercept = async ({ method, url, headers }) => {
      if (method === "PUT" && url === container) {
        // CSS stores request metadata, drops the body, and omits the PUT ETag.
        const dataset = new Store();
        const value = node(url, dataset);
        value.types.add(`${NS.LDP}BasicContainer`);
        const slug = headers.get("Slug");
        if (slug) value.setText(cssSlug, scenario === "different slug" ? "other" : slug);
        if (scenario === "duplicate slug")
          value.nodes(cssSlug).add(new Node(DataFactory.literal("other"), dataset, DataFactory));
        if (scenario === "conflicting owner") value.setText(initializationOwner, "other");
        if (scenario === "nonempty") await pod.emptyContainer(`${url}child/`);
        const body = await serialize(dataset);
        if (scenario === "missing ETag") pod.files.set(url, { body, version: 1, etag: null });
        else if (scenario === "weak ETag") pod.files.set(url, { body, version: 1, etag: 'W/"1"' });
        else pod.seed(url, body);
        return new Response(null, { status: 201, headers: { Location: url } });
      }
      if (method === "PUT" && url === tracker && headers.has("If-Match") && !failed) {
        failed = true;
        if (scenario === "edited before DELETE") await pod.emptyContainer(container);
        return new Response(null, { status: 503 });
      }
      return undefined;
    };
    await expect(tasks.createProject("Home")).rejects.toMatchObject({ status: 503 });
    expect(failed).toBe(true);
    const puts = pod.mutations().filter(({ method }) => method === "PUT");
    const create = puts.find(({ url }) => url === container);
    const submitted = node(container, await parse(container, create?.body ?? ""));
    const token = submitted.text(initializationOwner);
    expect(token).toBeTruthy();
    expect(create?.headers.get("If-None-Match")).toBe("*");
    expect(create?.headers.get("Slug")).toBe(token);
    expect(puts.filter(({ headers }) => headers.has("Slug"))).toEqual([create]);
    const deletes = pod.mutations().filter(({ method }) => method === "DELETE");
    expect(deletes.map(({ url, headers }) => [url, headers.get("If-Match")])).toEqual(
      scenario === "matching" || scenario === "edited before DELETE"
        ? [
            [container, '"1"'],
            [tracker, '"2"'],
          ]
        : [[tracker, '"2"']],
    );
    expect(pod.files.has(container)).toBe(scenario !== "matching");
    expect(pod.files.has(tracker)).toBe(false);
  });
  it("uses a container without a read-back generation token without claiming cleanup ownership", async () => {
    const pod = new Pod();
    pod.omitPutEtags = true;
    const container = `${projects}home/`;
    pod.intercept = async (request) => {
      if (request.method === "PUT" && request.url === container) {
        await pod.emptyContainer(container);
        return new Response(null, { status: 201 });
      }
      return undefined;
    };
    const tasks = store(pod, { typeIndex: false });
    const project = await tasks.createProject("Home");
    expect((await tasks.createTask(project, { title: "Usable", state: "open" })).task.title).toBe(
      "Usable",
    );
    expect(pod.mutations().filter((request) => request.method === "DELETE")).toEqual([]);
  });
  it("creates and updates scheduled tasks after blank-node relabelling without PUT ETags", async () => {
    const pod = new Pod();
    pod.omitPutEtags = true;
    const tasks = store(pod, { typeIndex: false });
    const project = await tasks.bootstrapInbox();
    const created = await tasks.createTask(project, {
      title: "Scheduled",
      state: "open",
      dueDate: now,
      recurrence: { frequency: "DAILY", interval: 1 },
      reminders: [{ offset: "-PT15M" }],
    });
    expect(created.etag).toBe('"1"');
    expect(created.task.recurrence).toMatchObject({ frequency: "DAILY", interval: 1 });
    expect(created.task.reminders).toMatchObject([{ offset: "-PT15M" }]);
    // Parsing the persisted bytes again allocates fresh blank-node labels.
    expect((await pod.dataset(created.url)).equals(created.dataset)).toBe(false);
    const updated = await tasks.updateTask(created, (task) => {
      task.title = "Updated schedule";
      task.recurrence = { frequency: "WEEKLY", interval: 2 };
      task.reminders = [{ offset: "-PT30M" }];
    });
    expect(updated.etag).toBe('"2"');
    const read = await tasks.readTask(created.url);
    expect(read.task.title).toBe("Updated schedule");
    expect(read.task.recurrence).toMatchObject({ frequency: "WEEKLY", interval: 2 });
    expect(read.task.reminders).toMatchObject([{ offset: "-PT30M" }]);
    expect(
      pod
        .mutations()
        .filter((request) => request.url === created.url)
        .map((request) => [request.headers.get("If-None-Match"), request.headers.get("If-Match")]),
    ).toEqual([
      ["*", null],
      [null, created.etag],
    ]);
  });
  it("rejects a changed named identity in scheduled-task validator read-back", async () => {
    const pod = new Pod();
    pod.omitPutEtags = true;
    const tasks = store(pod, { typeIndex: false });
    const project = await tasks.bootstrapInbox();
    const url = `${projects}inbox/task-1.ttl`;
    pod.intercept = async (request) => {
      if (request.method === "GET" && request.url === url) {
        const dataset = await pod.dataset(url);
        node(`${url}#it`, dataset).setIri(`${NS.WF}tracker`, `${projects}other.ttl#this`);
        pod.seed(url, await serialize(dataset));
      }
      return undefined;
    };
    await expect(
      tasks.createTask(project, {
        title: "Scheduled",
        state: "open",
        dueDate: now,
        recurrence: { frequency: "DAILY", interval: 1 },
        reminders: [{ offset: "-PT15M" }],
      }),
    ).rejects.toMatchObject({ status: 412 });
  });
  it.each([
    404, 412, 503,
  ])("handles container cleanup %s without deleting an edited container", async (status) => {
    const pod = new Pod();
    const tasks = store(pod);
    const url = `${projects}home.ttl`;
    const container = `${projects}home/`;
    let deleteCount = 0;
    pod.intercept = (request) => {
      if (request.method === "PUT" && request.url === indexUrl)
        return new Response(null, { status: 503 });
      if (request.method === "DELETE" && request.url === container) {
        deleteCount++;
        if (status === 404) pod.files.delete(container);
        if (status === 412)
          pod.seed(
            container,
            `<${container}> a <${NS.LDP}BasicContainer>; <${NS.DCT}title> "Edited".`,
          );
        return new Response(null, { status });
      }
      return undefined;
    };
    const failed = tasks.createProject("Home");
    if (status === 503) await expect(failed).rejects.toThrow(AggregateError);
    else await expect(failed).rejects.toMatchObject({ status: 503 });
    expect(pod.files.has(url)).toBe(status === 503);
    pod.intercept = undefined;
    expect((await tasks.createProject("Home")).tracker.title).toBe("Home");
    expect(deleteCount).toBe(1);
    if (status === 412)
      expect(node(container, await pod.dataset(container)).text(`${NS.DCT}title`)).toBe("Edited");
  });
  it("retires stale tracker deletion after compensation has acquired its cleanup fence", async () => {
    const pod = new Pod();
    const tasks = store(pod);
    const url = `${projects}home.ttl`;
    let deletions = 0;
    pod.intercept = (request) => {
      if (request.method === "PUT" && request.url === indexUrl)
        return new Response(null, { status: 503 });
      if (request.method === "DELETE" && request.url === url) {
        deletions++;
        pod.seed(
          url,
          `<#this> a <${NS.WF}Tracker>; <${NS.WF}stateStore> <home/>; <${NS.DCT}title> "Adopted".`,
        );
      }
      return undefined;
    };
    await expect(tasks.createProject("Home")).rejects.toMatchObject({ status: 503 });
    pod.intercept = undefined;
    expect((await tasks.createProject("Another")).tracker.title).toBe("Another");
    expect((await tasks.createProject("Home")).url).toBe(`${projects}home-2.ttl`);
    expect(deletions).toBe(1);
    expect((await tasks.readProject(url)).tracker.title).toBe("Adopted");
  });
  it("creates the Inbox, its hierarchy and private Type Index registrations idempotently", async () => {
    const pod = new Pod();
    const tasks = store(pod);
    expect(tasks.projects).toBe(projects);
    expect(await tasks.listProjects()).toEqual([]);
    const inbox = await tasks.bootstrapInbox();
    expect(inbox.url).toBe(`${projects}inbox.ttl`);
    expect(inbox.tracker.title).toBe("Inbox");
    expect(inbox.tracker.stateStore).toBe(`${projects}inbox/`);
    expect(inbox.tracker.groupMembers).toEqual([webId]);
    expect(pod.files.has(`${storage}tasks/`)).toBe(true);
    expect(pod.files.has(`${projects}inbox/`)).toBe(true);
    const registrations = await pod.dataset(indexUrl);
    expect(registrations.match(null, DataFactory.namedNode(`${NS.SOLID}forClass`)).size).toBe(2);
    expect(
      registrations.match(
        null,
        DataFactory.namedNode(`${NS.SOLID}instanceContainer`),
        DataFactory.namedNode(`${projects}inbox/`),
      ).size,
    ).toBe(1);
    const index = new TypeIndex(new RdfIO(pod.fetch), storage, webId, pod.ensurePrivateIndexAccess);
    expect(await index.locations(`${NS.WF}Task`)).toEqual([
      { forClass: `${NS.WF}Task`, location: `${projects}inbox/`, kind: "instanceContainer" },
    ]);
    expect(registrations.match(null, DataFactory.namedNode(`${NS.SOLID}instance`)).size).toBe(0);
    expect(
      registrations.match(
        null,
        DataFactory.namedNode(`${NS.SOLID}instanceContainer`),
        DataFactory.namedNode(projects),
      ).size,
    ).toBe(1);
    expect([...node(indexUrl, registrations).types]).toEqual([
      `${NS.SOLID}TypeIndex`,
      `${NS.SOLID}UnlistedDocument`,
    ]);
    const before = pod.files.get(indexUrl)?.version;
    const again = await tasks.bootstrapInbox();
    expect(again.tracker.id).toBe(inbox.tracker.id);
    expect(pod.files.get(indexUrl)?.version).toBe(before);
    expect((await tasks.listProjects()).map((project) => project.tracker.title)).toEqual(["Inbox"]);
    for (const request of pod.mutations())
      expect(request.headers.has("If-Match") || request.headers.get("If-None-Match") === "*").toBe(
        true,
      );
  });
  it("hands over a new Inbox before it is registered, and marks it ready afterwards", async () => {
    const pod = new Pod();
    const tasks = store(pod);
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    pod.intercept = async (request) => {
      if (request.url === indexUrl && request.method !== "GET") await held;
      return undefined;
    };
    let finishing: Promise<unknown> | undefined;
    const inbox = await tasks.bootstrapInbox((rest) => {
      finishing = rest;
    });
    const stateOf = async () =>
      node(inbox.tracker.id, await pod.dataset(inbox.url)).text(initializationState);
    expect(pod.files.has(indexUrl)).toBe(false);
    expect(await stateOf()).not.toBe("ready");
    // It already takes tasks.
    expect((await tasks.createTask(inbox, { title: "First", state: "open" })).task.title).toBe(
      "First",
    );
    // Someone else changes the tracker while the first claim on it is on its way.
    let raced = false;
    pod.intercept = (request) => {
      if (request.url === inbox.url && request.method === "PUT" && !raced) {
        raced = true;
        pod.seed(inbox.url, pod.files.get(inbox.url)?.body as string);
      }
      return undefined;
    };
    release();
    expect(await finishing).toMatchObject({ url: inbox.url });
    expect(raced).toBe(true);
    expect(await stateOf()).toBe("ready");
    expect(
      (await pod.dataset(indexUrl)).match(null, DataFactory.namedNode(`${NS.SOLID}forClass`)).size,
    ).toBe(2);
    // Finished: opening again has nothing to hand over or to write.
    const writes = pod.mutations().length;
    const later = vi.fn();
    await tasks.bootstrapInbox(later);
    expect(later).not.toHaveBeenCalled();
    expect(pod.mutations()).toHaveLength(writes);
  });
  it("registers an Inbox on the next open when that failed the first time", async () => {
    const pod = new Pod();
    const tasks = store(pod);
    pod.intercept = (request) =>
      request.url === indexUrl && request.method === "PUT"
        ? new Response(null, { status: 503 })
        : undefined;
    let finishing: Promise<unknown> | undefined;
    await tasks.bootstrapInbox((rest) => {
      finishing = rest;
    });
    await expect(finishing).rejects.toMatchObject({ status: 503 });
    expect(pod.files.has(indexUrl)).toBe(false);
    pod.intercept = undefined;
    await tasks.bootstrapInbox();
    expect(
      (await pod.dataset(indexUrl)).match(null, DataFactory.namedNode(`${NS.SOLID}forClass`)).size,
    ).toBe(2);
  });
  it("gives up marking an Inbox ready when it changes every time", async () => {
    const pod = new Pod();
    const tasks = store(pod);
    let finishing: Promise<unknown> | undefined;
    await tasks.bootstrapInbox((rest) => {
      finishing = rest;
      pod.intercept = (request) =>
        request.url === `${projects}inbox.ttl` && request.method === "PUT"
          ? new Response(null, { status: 412 })
          : undefined;
    });
    await expect(finishing).rejects.toMatchObject({ status: 412 });
  });
  it("says whether it made a folder, and refuses one it cannot make", async () => {
    const pod = new Pod();
    const io = new RdfIO(pod.fetch);
    const url = `${storage}made/`;
    expect(await io.folder(url)).toBe(true);
    expect(await io.folder(url)).toBe(false);
    pod.seed(`${storage}file/`, `<${storage}file/> <${NS.DCT}title> "Not a folder".`);
    await expect(io.folder(`${storage}file/`)).rejects.toThrow();
    // Someone else makes it between the look and the request.
    const raced = `${storage}raced/`;
    pod.intercept = (request) => {
      if (request.method === "PUT" && !pod.files.has(raced))
        pod.seed(raced, `<${raced}> a <${NS.LDP}BasicContainer>.`);
      return undefined;
    };
    expect(await io.folder(raced)).toBe(false);
    pod.intercept = (request) =>
      request.method === "PUT"
        ? new Response(null, { status: request.url.includes("denied") ? 403 : 409 })
        : undefined;
    await expect(io.folder(`${storage}denied/`)).rejects.toMatchObject({ status: 403 });
    await expect(io.folder(`${storage}conflict/`)).rejects.toMatchObject({ status: 409 });
  });
  it("uses deterministic slugs and retries a concurrent project reservation", async () => {
    const pod = new Pod();
    const tasks = store(pod);
    expect((await tasks.createProject("Café home")).url).toBe(`${projects}cafe-home.ttl`);
    expect((await tasks.createProject("Café home")).url).toBe(`${projects}cafe-home-2.ttl`);
    let raced = false;
    pod.intercept = (request) => {
      if (!raced && request.method === "PUT" && request.url === `${projects}work.ttl`) {
        raced = true;
        return new Response(null, { status: 412 });
      }
      return undefined;
    };
    expect((await tasks.createProject("Work")).url).toBe(`${projects}work-2.ttl`);
    await expect(tasks.createProject(" ")).rejects.toThrow("title");
    pod.intercept = (request) =>
      request.method === "PUT" && request.url.endsWith(".ttl")
        ? new Response(null, { status: 403 })
        : undefined;
    await expect(tasks.createProject("Forbidden")).rejects.toMatchObject({ status: 403 });
  });
  it("bounds slug conflicts", async () => {
    const pod = new Pod();
    pod.intercept = (request) =>
      request.method === "PUT" && request.url.endsWith(".ttl")
        ? new Response(null, { status: 412 })
        : undefined;
    await expect(store(pod).createProject("Collision")).rejects.toMatchObject({ status: 409 });
    expect(pod.mutations().filter((request) => request.url.endsWith(".ttl"))).toHaveLength(100);
  });
  it("repairs a concurrently created Inbox and propagates other failures", async () => {
    const pod = new Pod();
    let raced = false;
    pod.intercept = async (request) => {
      if (!raced && request.url === `${projects}inbox.ttl` && request.method === "PUT") {
        raced = true;
        const { dataset } = createTracker(request.url, "Inbox", `${projects}inbox/`, [webId], now);
        pod.seed(request.url, await serialize(dataset));
        return new Response(null, { status: 412 });
      }
      return undefined;
    };
    expect((await store(pod).bootstrapInbox()).tracker.title).toBe("Inbox");
    const invalid = new Pod();
    invalid.seed(`${projects}inbox.ttl`, `<#this> a <${NS.WF}Tracker>.`);
    await expect(store(invalid).bootstrapInbox()).rejects.toThrow(ProjectFolderError);
    const conflicting = new Pod();
    conflicting.intercept = (request) =>
      request.method === "PUT" && request.url === `${projects}inbox.ttl`
        ? new Response(null, { status: 412 })
        : undefined;
    await expect(store(conflicting).bootstrapInbox()).rejects.toMatchObject({ status: 412 });
    expect(
      conflicting.mutations().filter((request) => request.url.endsWith("inbox.ttl")),
    ).toHaveLength(3);
    const denied = new Pod();
    denied.intercept = (request) =>
      request.method === "PUT" && request.url.endsWith(".ttl")
        ? new Response(null, { status: 403 })
        : undefined;
    await expect(store(denied).bootstrapInbox()).rejects.toMatchObject({ status: 403 });
  });
  it("discovers Issues projects via direct and container registrations, deduplicates and preserves archived metadata", async () => {
    const pod = new Pod();
    const tasks = store(pod);
    const home = await tasks.createProject("Home");
    const team = `${storage}issues/team.ttl`;
    const teamDataset = createTracker(team, "Team", `${storage}issues/team/`, [webId], now).dataset;
    node(`${team}#this`, teamDataset).setIri(`${NS.WF}issueClass`, `${storage}workflow#Issue`);
    pod.seed(team, await serialize(teamDataset));
    const foreign = `${storage}foreign/`;
    await pod.emptyContainer(foreign);
    const archive = createTracker(
      `${foreign}archive.ttl`,
      "Archived",
      `${foreign}archive/`,
      [],
      now,
    );
    archive.tracker.position = -1;
    archive.tracker.archivedAt = now;
    pod.seed(`${foreign}archive.ttl`, await serialize(archive.dataset));
    pod.seed(`${projects}stray.ttl`, `<#it> a <${NS.WF}Task>.`);
    pod.seed(`${projects}readme.txt`, "not RDF");
    const index = new TypeIndex(new RdfIO(pod.fetch), storage, webId, pod.ensurePrivateIndexAccess);
    await index.register([
      { forClass: `${NS.WF}Tracker`, location: `${team}#this`, kind: "instance" },
      { forClass: `${NS.WF}Tracker`, location: foreign, kind: "instanceContainer" },
      { forClass: `${NS.WF}Tracker`, location: `${home.url}#this`, kind: "instance" },
    ]);
    const all = await tasks.listProjects();
    expect(all.map((project) => project.tracker.title)).toEqual(["Archived", "Home", "Team"]);
    expect(all[0]?.tracker.archivedAt).toEqual(now);
    expect(all[2]?.tracker.issueClass).toBe(`${storage}workflow#Issue`);
    expect((await tasks.readProject(`${team}#this`)).url).toBe(team);
    await expect(tasks.readProject(`${projects}stray.ttl`)).rejects.toThrow("wf:Tracker");
    const changed = await tasks.updateProject(home, (tracker) => {
      tracker.title = "Renamed";
      tracker.description = "Keep slug";
      tracker.defineCategory("Section", "Doing", 2);
      tracker.defineCategory("Label", "bills");
      tracker.setGroupMembers([webId, `${storage}bob#me`]);
      tracker.archivedAt = now;
    });
    expect(changed.url).toBe(home.url);
    expect(changed.tracker.modified).toEqual(now);
    expect(changed.tracker.sections[0]?.name).toBe("Doing");
    expect(changed.tracker.groupMembers).toHaveLength(2);
    expect(home.tracker.title).toBe("Home");
    await expect(
      tasks.updateProject(home, (tracker) => {
        tracker.title = "Stale";
      }),
    ).rejects.toMatchObject({ status: 412 });
    await expect(
      tasks.updateProject(changed, (tracker) => {
        tracker.title = "";
      }),
    ).rejects.toThrow("title");
  });
  it("supports listing and bootstrap when Type Index is disabled", async () => {
    const pod = new Pod();
    const tasks = store(pod, { typeIndex: false });
    await tasks.bootstrapInbox();
    expect(await tasks.listProjects()).toHaveLength(1);
    expect(
      pod.requests.some(
        (request) => request.url.includes("profile/") || request.url.includes("TypeIndex"),
      ),
    ).toBe(false);
  });
  it.each([404, 410])("skips stale tracker registrations returning %s", async (status) => {
    const pod = new Pod();
    const tasks = store(pod);
    const inbox = await tasks.bootstrapInbox();
    const deleted = `${storage}issues/deleted.ttl`;
    const active = `${storage}issues/active.ttl`;
    const tracker = createTracker(active, "Active", `${storage}issues/active/`, [webId], now);
    pod.seed(active, await serialize(tracker.dataset));
    const index = new TypeIndex(new RdfIO(pod.fetch), storage, webId, pod.ensurePrivateIndexAccess);
    await index.register([
      { forClass: `${NS.WF}Tracker`, location: `${deleted}#this`, kind: "instance" },
      { forClass: `${NS.WF}Tracker`, location: `${active}#this`, kind: "instance" },
    ]);
    pod.intercept = (request) =>
      request.url === deleted && status === 410 ? new Response(null, { status }) : undefined;
    pod.requests.length = 0;
    for (let attempt = 0; attempt < 2; attempt++)
      expect((await tasks.listProjects()).map((project) => project.url)).toEqual([
        inbox.url,
        active,
      ]);
    expect(pod.requests.some((request) => request.url === deleted)).toBe(true);
    expect(pod.mutations()).toEqual([]);
    await expect(tasks.readProject(deleted)).rejects.toMatchObject({ status });
  });
});
describe.each(["project", "task"] as const)("%s listing errors", (kind) => {
  it.each([401, 403, 503])("propagates resource failures returning %s", async (status) => {
    const pod = new Pod();
    const container = kind === "project" ? projects : `${projects}home/`;
    const url = `${container}unavailable.ttl`;
    await pod.emptyContainer(container);
    pod.seed(url, "");
    pod.intercept = (request) => (request.url === url ? new Response(null, { status }) : undefined);
    const tasks = store(pod, { typeIndex: false });
    await expect(
      kind === "project" ? tasks.listProjects() : tasks.listTasks(container),
    ).rejects.toMatchObject({ status, url });
  });
  it("propagates unexpected resource read errors", async () => {
    const error = new Error("Unexpected read failure");
    const container = kind === "project" ? projects : `${projects}home/`;
    vi.spyOn(RdfIO.prototype, "list").mockResolvedValue([`${container}broken.ttl`]);
    vi.spyOn(RdfIO.prototype, "read").mockRejectedValue(error);
    const tasks = store(new Pod(), { typeIndex: false });
    await expect(
      kind === "project" ? tasks.listProjects() : tasks.listTasks(container),
    ).rejects.toBe(error);
  });
});
describe("task conditional CRUD", () => {
  it.each([404, 410])("continues after a concurrent task deletion returning %s", async (status) => {
    const pod = new Pod();
    let id = 0;
    const tasks = store(pod, { typeIndex: false, uuid: () => `task-${++id}` });
    const otherClient = store(pod, { typeIndex: false });
    const home = await tasks.createProject("Home");
    const first = await tasks.createTask(home, { title: "First", state: "open" });
    const deleted = await tasks.createTask(home, { title: "Deleted", state: "open" });
    const last = await tasks.createTask(home, { title: "Last", state: "open" });
    pod.requests.length = 0;
    pod.intercept = async (request) => {
      if (request.method !== "GET" || request.url !== deleted.url) return undefined;
      // The container GET has already advertised this task to the listing client.
      expect(pod.requests[0]?.url).toBe(home.tracker.stateStore);
      await otherClient.deleteTask(deleted);
      return status === 410 ? new Response(null, { status }) : undefined;
    };
    expect(
      (await tasks.listTasks(home.tracker.stateStore as string)).map((task) => task.url),
    ).toEqual([first.url, last.url]);
    expect(pod.files.has(deleted.url)).toBe(false);
    expect(pod.mutations()).toHaveLength(1);
    expect(pod.mutations()[0]?.headers.get("If-Match")).toBe(deleted.etag);
  });
  it.each([
    "both triggers",
    "neither trigger",
    "invalid time",
  ])("repairs a persisted reminder with %s through updateTask", async (kind) => {
    const pod = new Pod();
    const tasks = store(pod, { typeIndex: false });
    const url = `${storage}repair.ttl`;
    const fields =
      kind === "both triggers"
        ? `<${NS.SCHEDULING}triggerOffset> "-PT1H"; <${NS.SCHEDULING}triggerTime> "2026-10-25T12:00:00Z";`
        : kind === "invalid time"
          ? `<${NS.SCHEDULING}triggerTime> "not-a-date";`
          : "";
    for (const id of ["<#alarm>", "_:alarm"]) {
      for (const clear of [true, false]) {
        pod.seed(
          url,
          `<#it> a <${NS.WF}Task>; <${NS.DCT}title> "Repair";
          <${NS.WF}dateDue> "2026-10-25T12:00:00Z"^^<${NS.XSD}dateTime>;
          <${NS.SCHEDULING}hasReminder> ${id}.
          ${id} a <${NS.SCHEDULING}Reminder>; ${fields}
          <${NS.DCT}description> "Keep this annotation".`,
        );
        const item = await tasks.readTask(url);
        const previous = [
          ...node(item.task.id, item.dataset).nodes(`${NS.SCHEDULING}hasReminder`),
        ][0] as Node;
        const replacement = {
          id: id === "<#alarm>" ? `${url}#alarm` : undefined,
          offset: "-PT30M",
        };
        const updated = await tasks.updateTask(item, (task) => {
          task.reminders = clear ? [] : [replacement];
        });
        const expected = clear ? [] : [{ offset: "-PT30M" }];
        expect(updated.task.reminders).toMatchObject(expected);
        expect((await tasks.readTask(url)).task.reminders).toMatchObject(expected);
        if (!clear && id === "<#alarm>") {
          const repaired = [
            ...node(updated.task.id, updated.dataset).nodes(`${NS.SCHEDULING}hasReminder`),
          ][0];
          expect(repaired?.value).toBe(previous.value);
          expect(repaired?.text(`${NS.DCT}description`)).toBe("Keep this annotation");
        }
        expect(pod.mutations().at(-1)?.headers.get("If-Match")).toBe(item.etag);
      }
    }
  });
  it("rejects redirected tasks, projects and container listings before adopting their identities", async () => {
    const pod = new Pod();
    const tasks = store(pod, { typeIndex: false });
    const home = `${storage}canonical/home.ttl`;
    const container = `${storage}canonical/tasks/`;
    const taskUrl = `${container}item.ttl`;
    const projectAlias = `${projects}home.ttl`;
    const taskAlias = `${projects}home/item.ttl`;
    const containerAlias = `${projects}home/`;
    await pod.emptyContainer(`${storage}canonical/`);
    await pod.emptyContainer(container);
    pod.seed(
      home,
      `<#this> a <${NS.WF}Tracker>; <${NS.DCT}title> "Home"; <${NS.WF}stateStore> <tasks/>.`,
    );
    pod.seed(taskUrl, `<#it> a <${NS.WF}Task>, <${NS.WF}Open>; <${NS.DCT}title> "Task".`);
    const redirects = new Map([
      [
        projects,
        {
          url: `${storage}canonical/projects/`,
          body: `<> a <${NS.LDP}BasicContainer>; <${NS.LDP}contains> <${projectAlias}>.`,
        },
      ],
      [projectAlias, { url: home, body: pod.files.get(home)?.body as string }],
      [
        containerAlias,
        {
          url: container,
          body: `<> a <${NS.LDP}BasicContainer>; <${NS.LDP}contains> <${taskAlias}>.`,
        },
      ],
      [taskAlias, { url: taskUrl, body: pod.files.get(taskUrl)?.body as string }],
    ]);
    pod.intercept = (request) => {
      const redirect = redirects.get(request.url);
      if (!redirect) return undefined;
      if (request.method === "PUT") return new Response(null, { status: 412 });
      const response = new Response(redirect.body, {
        headers: {
          "Content-Type": "text/turtle",
          ETag: '"1"',
        },
      });
      Object.defineProperty(response, "url", { value: redirect.url });
      return response;
    };
    const io = new RdfIO(pod.fetch);
    const message = "The RDF response URL must match the requested resource.";
    await expect(io.read(projectAlias)).rejects.toThrow(message);
    await expect(io.container(containerAlias)).rejects.toThrow(message);
    await expect(io.list(containerAlias)).rejects.toThrow(message);
    await expect(tasks.readProject(projectAlias)).rejects.toThrow(message);
    await expect(tasks.listProjects()).rejects.toThrow(message);
    await expect(tasks.readTask(taskAlias)).rejects.toThrow(message);
    await expect(tasks.listTasks(containerAlias)).rejects.toThrow(message);
    expect(pod.mutations()).toEqual([]);
  });
  it("clears all-day markers on due-date edits and rejects conflicting persisted dates", async () => {
    const pod = new Pod();
    const tasks = store(pod);
    const home = await tasks.createProject("Home");
    let task = await tasks.createTask(home, {
      title: "All day",
      state: "open",
      dueDate: new Date(2026, 10, 1),
      allDay: "2026-11-01",
    });
    task = await tasks.updateTask(task, (item) => {
      item.dueDate = new Date(2026, 10, 3, 9);
    });
    expect(task.task.allDay).toBeUndefined();
    expect((await tasks.readTask(task.url)).task.dueDate).toEqual(new Date(2026, 10, 3, 9));
    expect((await tasks.readTask(task.url)).task.allDay).toBeUndefined();
    task = await tasks.updateTask(task, (item) => {
      item.allDay = "2026-11-04";
    });
    expect(task.task.dueDate).toEqual(new Date(2026, 10, 4));
    task = await tasks.updateTask(task, (item) => {
      item.dueDate = undefined;
    });
    expect(task.task.dueDate).toBeUndefined();
    expect(task.task.allDay).toBeUndefined();
    const before = pod.mutations().length;
    await expect(
      tasks.updateTask(task, (item) => {
        item.allDay = "2026-11-01";
        node(item.id, item.dataset).setDate(`${NS.WF}dateDue`, new Date(2026, 10, 3));
      }),
    ).rejects.toThrow("disagree");
    expect(pod.mutations()).toHaveLength(before);
  });
  it("writes, reads, edits and deletes tasks using retained validators", async () => {
    const pod = new Pod();
    const tasks = store(pod);
    const home = await tasks.createProject("Home");
    expect(await tasks.listTasks(home.tracker.stateStore as string)).toEqual([]);
    const task = await tasks.createTask(home, {
      title: "Rent",
      description: "Initial",
      state: "open",
      dueDate: now,
      allDay: "2026-10-25",
      priority: "high",
    });
    expect(task.url).toBe(`${projects}home/task-1.ttl`);
    expect(task.task.project).toBe(home.tracker.id);
    expect(task.task.created).toEqual(now);
    const foreign = await pod.dataset(task.url);
    node(task.task.id, foreign).setText(`${NS.DCT}source`, "foreign app metadata");
    pod.seed(task.url, await serialize(foreign));
    const read = await tasks.readTask(`${task.url}#it`);
    expect(read.task.title).toBe("Rent");
    pod.seed(`${projects}home/stray.ttl`, `<#it> <${NS.DCT}title> "Other".`);
    pod.seed(`${projects}home/readme.txt`, "not RDF");
    await pod.emptyContainer(`${projects}home/nested/`);
    expect(await tasks.listTasks(home.tracker.stateStore as string)).toHaveLength(1);
    const updated = await tasks.updateTask(read, (item) => {
      item.title = "Pay rent";
      item.description = "Updated";
      item.assignee = webId;
      item.state = "closed";
      item.endedAt = now;
      item.rank = 2;
      item.parent = `${task.url}#parent`;
      item.types.add(`${home.url}#section-doing`);
    });
    expect(updated.task.state).toBe("closed");
    expect(updated.task.endedAt).toEqual(now);
    // sst-drnj: an unsafe assignee is rejected, never written as an unassignment.
    const beforeUnsafe = pod.mutations().length;
    await expect(
      tasks.updateTask(updated, (item) => {
        item.assignee = "javascript:alert(1)";
      }),
    ).rejects.toThrow(TypeError);
    expect(pod.mutations()).toHaveLength(beforeUnsafe);
    expect(updated.task.assignee).toBe(webId);
    expect(node(updated.task.id, updated.dataset).text(`${NS.DCT}source`)).toBe(
      "foreign app metadata",
    );
    expect(node(updated.task.id, updated.dataset).text(`${NS.DCT}description`)).toBe("Updated");
    expect(read.task.title).toBe("Rent");
    const reopened = await tasks.updateTask(updated, (item) => {
      item.state = "open";
    });
    expect(reopened.task.endedAt).toBeUndefined();
    await expect(
      tasks.updateTask(read, (item) => {
        item.title = "Stale";
      }),
    ).rejects.toMatchObject({ status: 412 });
    await expect(tasks.deleteTask(read)).rejects.toMatchObject({ status: 412 });
    await tasks.deleteTask(reopened);
    expect(pod.files.has(task.url)).toBe(false);
    await expect(tasks.readTask(`${projects}home/stray.ttl`)).rejects.toThrow("wf:Task");
    const mutations = pod.mutations().filter((request) => request.url === task.url);
    expect(mutations[0]?.headers.get("If-None-Match")).toBe("*");
    expect(
      mutations.slice(1).every((request) => /^"\d+"$/.test(request.headers.get("If-Match") ?? "")),
    ).toBe(true);
  });
  it("rejects absent stores, unsafe identifiers, invalid edits and missing ETags before writing", async () => {
    const pod = new Pod();
    const tasks = store(pod);
    const home = await tasks.createProject("Home");
    const task = await tasks.createTask(home, {
      title: "Rent",
      state: "open",
      created: new Date("2020-01-01"),
    });
    expect(task.task.created).toEqual(new Date("2020-01-01"));
    const before = pod.mutations().length;
    await expect(
      tasks.updateTask(task, (item) => {
        item.title = "";
      }),
    ).rejects.toThrow("title");
    await expect(
      tasks.updateTask(task, (item) => {
        item.types.clear();
      }),
    ).rejects.toThrow("wf:Task");
    await expect(
      tasks.updateTask({ ...task, etag: null }, (item) => {
        item.title = "Missing tag";
      }),
    ).rejects.toThrow("ETag");
    await expect(tasks.deleteTask({ ...task, etag: null })).rejects.toThrow("ETag");
    await expect(
      store(pod, { uuid: () => "../evil" }).createTask(home, { title: "No", state: "open" }),
    ).rejects.toThrow("identifier");
    home.tracker.stateStore = undefined;
    await expect(tasks.createTask(home, { title: "No", state: "open" })).rejects.toThrow(
      ProjectFolderError,
    );
    home.tracker.stateStore = `${projects}home.ttl`;
    await expect(tasks.createTask(home, { title: "No", state: "open" })).rejects.toThrow(
      ProjectFolderError,
    );
    expect(pod.mutations()).toHaveLength(before);
  });
  it("uses default clock and UUID seams", async () => {
    const pod = new Pod();
    const tasks = new TaskStore({
      storage,
      webId,
      fetch: pod.fetch,
      typeIndex: false,
      ensurePrivateTasksAccess: pod.ensurePrivateIndexAccess,
    });
    const home = await tasks.createProject("Home");
    const task = await tasks.createTask(home, { title: "Generated", state: "open" });
    expect(task.url).toMatch(/[a-f\d-]{36}\.ttl$/);
    expect(task.task.created?.getTime()).toBeGreaterThan(Date.now() - 10000);
  });
});
describe("Type Index merge and bootstrap", () => {
  const desired = [
    { forClass: `${NS.WF}Tracker`, location: projects, kind: "instanceContainer" as const },
  ];
  it.each([
    "absent",
    "unlinked",
    "linked-missing",
    "linked",
  ])("bootstraps the private pointer in Preferences (%s), preserving document data", async (state) => {
    const pod = new Pod();
    const prefs = state.startsWith("linked") ? `${storage}settings/custom.ttl` : preferencesUrl;
    if (state.startsWith("linked"))
      pod.seed(`${storage}profile/card`, `<${webId}> <${NS.PIM}preferencesFile> <${prefs}>.`);
    if (state === "unlinked" || state === "linked")
      pod.seed(prefs, `<${webId}> <${NS.DCT}title> "Keep preferences".`);
    const index = new TypeIndex(new RdfIO(pod.fetch), storage, webId, pod.ensurePrivateIndexAccess);
    await index.register(desired);
    const profile = node(webId, await pod.dataset(`${storage}profile/card`));
    expect(profile.iri(`${NS.PIM}preferencesFile`)).toBe(prefs);
    expect(profile.iri(`${NS.SOLID}privateTypeIndex`)).toBeUndefined();
    const preferences = node(webId, await pod.dataset(prefs));
    expect(preferences.iri(`${NS.SOLID}privateTypeIndex`)).toBe(indexUrl);
    if (state === "unlinked" || state === "linked")
      expect(preferences.text(`${NS.DCT}title`)).toBe("Keep preferences");
    expect(pod.privatePolicies.has(prefs)).toBe(true);
    const writes = pod.mutations().length;
    await index.register(desired);
    expect(pod.mutations()).toHaveLength(writes);
  });
  it("discovers Preferences and legacy indexes, and registers in the Preferences index", async () => {
    const pod = new Pod();
    pod.seed(`${storage}settings/`, `<${storage}settings/> a <${NS.LDP}BasicContainer>.`);
    const prefs = `${storage}settings/custom.ttl`;
    const privateIndex = `${storage}settings/issues.ttl`;
    const legacyIndex = `${storage}settings/legacy.ttl`;
    const publicIndex = `${storage}settings/public.ttl`;
    pod.seed(
      `${storage}profile/card`,
      `<${webId}>
      <${NS.PIM}preferencesFile> <${prefs}>;
      <${NS.SOLID}privateTypeIndex> <${legacyIndex}>;
      <${NS.SOLID}publicTypeIndex> <${publicIndex}>.`,
    );
    pod.seed(prefs, `<${webId}> <${NS.SOLID}privateTypeIndex> <${privateIndex}>.`);
    for (const [url, slug] of [
      [privateIndex, "issues"],
      [legacyIndex, "legacy"],
      [publicIndex, "public"],
    ] as const) {
      const projectUrl = `${storage}${slug}.ttl`;
      const tracker = createTracker(projectUrl, slug, `${storage}${slug}/`, [webId], now);
      pod.seed(projectUrl, await serialize(tracker.dataset));
      pod.seed(
        url,
        `<${url}#registration> a <${NS.SOLID}TypeRegistration>;
        <${NS.SOLID}forClass> <${NS.WF}Tracker>; <${NS.SOLID}instance> <${projectUrl}#this>.`,
      );
    }
    expect((await store(pod).listProjects()).map((project) => project.tracker.title)).toEqual([
      "issues",
      "legacy",
      "public",
    ]);
    const index = new TypeIndex(new RdfIO(pod.fetch), storage, webId, pod.ensurePrivateIndexAccess);
    await index.register(desired);
    expect(await index.locations(`${NS.WF}Tracker`)).toHaveLength(4);
    expect(pod.mutations().map((request) => request.url)).toEqual([privateIndex]);
    expect(pod.files.has(indexUrl)).toBe(false);
  });
  it.each([
    false,
    true,
  ])("reuses a legacy profile index (Preferences linked: %s)", async (linked) => {
    const pod = new Pod();
    pod.seed(`${storage}settings/`, `<${storage}settings/> a <${NS.LDP}BasicContainer>.`);
    pod.seed(
      `${storage}profile/card`,
      `<${webId}> <${NS.SOLID}privateTypeIndex> <${indexUrl}>.
      ${linked ? `<${webId}> <${NS.PIM}preferencesFile> <${preferencesUrl}>.` : ""}`,
    );
    if (linked) pod.seed(preferencesUrl, `<${webId}> <${NS.DCT}title> "Preferences".`);
    pod.seed(indexUrl, `<${indexUrl}> a <${NS.SOLID}TypeIndex>.`);
    const index = new TypeIndex(new RdfIO(pod.fetch), storage, webId, pod.ensurePrivateIndexAccess);
    await index.register(desired);
    expect(await index.locations(`${NS.WF}Tracker`)).toEqual(desired);
    expect(pod.mutations().map((request) => request.url)).toEqual([indexUrl]);
  });
  it.each([
    false,
    true,
  ])("relinks an existing default Preferences index only after privacy verification (%s)", async (protectedPrefs) => {
    const pod = new Pod();
    pod.seed(`${storage}settings/`, `<${storage}settings/> a <${NS.LDP}BasicContainer>.`);
    pod.seed(preferencesUrl, `<${webId}> <${NS.SOLID}privateTypeIndex> <${indexUrl}>.`);
    pod.seed(indexUrl, `<${indexUrl}> a <${NS.SOLID}TypeIndex>.`);
    const verify = vi.fn(async (url: string) => url !== preferencesUrl || protectedPrefs);
    const index = new TypeIndex(new RdfIO(pod.fetch), storage, webId, verify);
    if (protectedPrefs) {
      await index.register(desired);
      expect(await index.locations(`${NS.WF}Tracker`)).toEqual(desired);
      expect(
        node(webId, await pod.dataset(`${storage}profile/card`)).iri(`${NS.PIM}preferencesFile`),
      ).toBe(preferencesUrl);
    } else {
      await expect(index.register(desired)).rejects.toMatchObject({
        status: 403,
        url: preferencesUrl,
      });
      expect(pod.mutations()).toEqual([]);
    }
  });
  it.each([
    401, 403, 500,
  ])("does not bootstrap over unreadable Preferences (%s)", async (status) => {
    const pod = new Pod();
    pod.seed(
      `${storage}profile/card`,
      `<${webId}> <${NS.PIM}preferencesFile> <${preferencesUrl}>.`,
    );
    pod.intercept = (request) =>
      request.url === preferencesUrl ? new Response(null, { status }) : undefined;
    const index = new TypeIndex(new RdfIO(pod.fetch), storage, webId, pod.ensurePrivateIndexAccess);
    await expect(index.locations(`${NS.WF}Tracker`)).rejects.toMatchObject({ status });
    await expect(index.register(desired)).rejects.toMatchObject({ status });
    expect(pod.mutations()).toEqual([]);
  });
  it("fails closed before writing a private pointer to unprotected Preferences", async () => {
    const pod = new Pod();
    const index = new TypeIndex(
      new RdfIO(pod.fetch),
      storage,
      webId,
      async (url) => url !== preferencesUrl,
    );
    await expect(index.register(desired)).rejects.toMatchObject({
      status: 403,
      url: preferencesUrl,
    });
    expect((await pod.dataset(preferencesUrl)).size).toBe(0);
    expect(
      node(webId, await pod.dataset(`${storage}profile/card`)).iri(`${NS.PIM}preferencesFile`),
    ).toBeUndefined();
    expect(
      (await pod.dataset(indexUrl)).match(null, DataFactory.namedNode(`${NS.SOLID}forClass`)).size,
    ).toBe(0);
  });
  it.each([
    "create",
    "update",
  ])("merges a concurrent Preferences %s without dropping foreign data", async (phase) => {
    const pod = new Pod();
    let raced = false;
    pod.intercept = async (request) => {
      if (
        !raced &&
        request.url === preferencesUrl &&
        request.method === "PUT" &&
        request.headers.has(phase === "create" ? "If-None-Match" : "If-Match")
      ) {
        raced = true;
        const dataset = phase === "create" ? new Store() : await pod.dataset(preferencesUrl);
        node(webId, dataset).setText(`${NS.DCT}title`, "Concurrent preference");
        pod.seed(preferencesUrl, await serialize(dataset));
        return new Response(null, { status: 412 });
      }
      return undefined;
    };
    const index = new TypeIndex(new RdfIO(pod.fetch), storage, webId, pod.ensurePrivateIndexAccess);
    await index.register(desired);
    expect(raced).toBe(true);
    expect(node(webId, await pod.dataset(preferencesUrl)).text(`${NS.DCT}title`)).toBe(
      "Concurrent preference",
    );
    expect(await index.locations(`${NS.WF}Tracker`)).toEqual(desired);
  });
  it("honours a concurrent private-index pointer installed while Preferences is protected", async () => {
    const pod = new Pod();
    const concurrent = `${storage}settings/concurrent.ttl`;
    const verify = async (url: string, owner: string) => {
      if (url === preferencesUrl) {
        pod.seed(concurrent, `<${concurrent}> a <${NS.SOLID}TypeIndex>.`);
        pod.seed(preferencesUrl, `<${webId}> <${NS.SOLID}privateTypeIndex> <${concurrent}>.`);
      }
      return pod.ensurePrivateIndexAccess(url, owner);
    };
    const index = new TypeIndex(new RdfIO(pod.fetch), storage, webId, verify);
    await index.register(desired);
    expect(node(webId, await pod.dataset(preferencesUrl)).iri(`${NS.SOLID}privateTypeIndex`)).toBe(
      concurrent,
    );
    expect(await index.locations(`${NS.WF}Tracker`)).toEqual(desired);
    expect(
      (await pod.dataset(indexUrl)).match(null, DataFactory.namedNode(`${NS.SOLID}forClass`)).size,
    ).toBe(0);
  });
  it("fails closed without an ACL/ACP verifier before creating or linking an index", async () => {
    const pod = new Pod();
    const index = new TypeIndex(new RdfIO(pod.fetch), storage, webId);
    await expect(index.register(desired)).rejects.toThrow("ACL/ACP access verifier");
    expect(pod.mutations()).toEqual([]);
  });
  it("protects the empty index before linking or registering, then rechecks linked indexes", async () => {
    const pod = new Pod();
    const anonymous = (url: string) =>
      pod.privatePolicies.has(url)
        ? Promise.resolve(new Response(null, { status: 403 }))
        : pod.fetch(url);
    const checked = new Set<string>();
    const protect = vi.fn(async (url: string, owner: string) => {
      expect(owner).toBe(webId);
      if (!checked.has(url)) {
        checked.add(url);
        expect((await anonymous(url)).status).toBe(200);
        expect(
          node(webId, await pod.dataset(`${storage}profile/card`)).iri(
            `${NS.SOLID}privateTypeIndex`,
          ),
        ).toBeUndefined();
        expect(
          (await pod.dataset(url)).match(null, DataFactory.namedNode(`${NS.SOLID}forClass`)).size,
        ).toBe(0);
        await pod.ensurePrivateIndexAccess(url, owner);
      }
      return (await anonymous(url)).status === 403;
    });
    pod.intercept = (request) => {
      if (
        request.method === "PUT" &&
        (request.url === `${storage}profile/card` ||
          (request.url === indexUrl && request.headers.has("If-Match")))
      )
        expect(pod.privatePolicies.has(indexUrl)).toBe(true);
      return undefined;
    };
    const index = new TypeIndex(new RdfIO(pod.fetch), storage, webId, protect);
    await index.register(desired);
    expect((await anonymous(indexUrl)).status).toBe(403);
    await index.register(desired);
    expect(protect).toHaveBeenCalledTimes(3);
    // Public/inherited access after a policy change must block even an idempotent registration.
    pod.privatePolicies.clear();
    const writes = pod.mutations().length;
    await expect(index.register(desired)).rejects.toMatchObject({ status: 403 });
    expect(pod.mutations()).toHaveLength(writes);
  });
  it.each([
    "new",
    "linked",
    "raced",
  ])("does not link or populate a %s index with unverified effective access", async (state) => {
    const pod = new Pod();
    const empty = `<${indexUrl}> a <${NS.SOLID}TypeIndex>, <${NS.SOLID}UnlistedDocument>.`;
    if (state === "linked") {
      pod.seed(indexUrl, empty);
      pod.seed(`${storage}profile/card`, `<${webId}> <${NS.SOLID}privateTypeIndex> <${indexUrl}>.`);
    }
    if (state === "raced")
      pod.intercept = (request) => {
        if (request.method === "PUT" && request.url === indexUrl) {
          pod.seed(indexUrl, empty);
          return new Response(null, { status: 412 });
        }
        return undefined;
      };
    const verify = vi.fn(async () => false);
    const index = new TypeIndex(new RdfIO(pod.fetch), storage, webId, verify);
    await expect(index.register(desired)).rejects.toMatchObject({ status: 403 });
    expect(verify).toHaveBeenCalledOnce();
    expect(
      (await pod.dataset(indexUrl)).match(null, DataFactory.namedNode(`${NS.SOLID}forClass`)).size,
    ).toBe(0);
    expect(pod.mutations().some((request) => request.url === `${storage}profile/card`)).toBe(false);
    expect(
      pod
        .mutations()
        .some((request) => request.url === indexUrl && request.headers.has("If-Match")),
    ).toBe(false);
  });
  it("reports an unreadable linked index before a failed check of its access", async () => {
    const pod = new Pod();
    await store(pod).bootstrapInbox();
    const failing = vi.fn(async () => {
      throw new Error("The access check failed");
    });
    const index = () => new TypeIndex(new RdfIO(pod.fetch), storage, webId, failing);
    const wanted = [{ forClass: `${NS.WF}Task`, location: projects, kind: "instance" as const }];
    await expect(index().register(wanted)).rejects.toThrow("The access check failed");
    pod.intercept = (request) =>
      request.url === indexUrl ? new Response(null, { status: 503 }) : undefined;
    await expect(index().register(wanted)).rejects.toMatchObject({ status: 503 });
  });
  it("propagates unreadable access policy failures without linking the empty index", async () => {
    const pod = new Pod();
    const index = new TypeIndex(new RdfIO(pod.fetch), storage, webId, async () => {
      throw new ModelError(403, `${indexUrl}.acl`);
    });
    await expect(index.register(desired)).rejects.toMatchObject({
      status: 403,
      url: `${indexUrl}.acl`,
    });
    expect(
      node(webId, await pod.dataset(`${storage}profile/card`)).iri(`${NS.SOLID}privateTypeIndex`),
    ).toBeUndefined();
  });
  it("bootstraps privately even with a public-only profile; retains foreign registrations and finds aliases", async () => {
    const pod = new Pod();
    const publicUrl = `${storage}public.ttl`;
    pod.seed(`${storage}profile/card`, `<${webId}> <${NS.SOLID}publicTypeIndex> <${publicUrl}>.`);
    pod.seed(
      publicUrl,
      `<#public> a <${NS.SOLID}TypeRegistration>; <${NS.SOLID}forClass> <${NS.WF}Tracker>; <${NS.SOLID}instance> <${storage}public-project.ttl>. <#empty> a <${NS.SOLID}TypeRegistration>.`,
    );
    const index = new TypeIndex(new RdfIO(pod.fetch), storage, webId, pod.ensurePrivateIndexAccess);
    await index.register(desired);
    expect((await index.locations(`${NS.WF}Tracker`)).map((reg) => reg.location)).toEqual([
      projects,
      `${storage}public-project.ttl`,
    ]);
    const data = await pod.dataset(indexUrl);
    node(`${indexUrl}#empty`, data).types.add(`${NS.SOLID}TypeRegistration`);
    const legacy = node(`${indexUrl}#legacy`, data);
    legacy.types.add(`${NS.SOLID}TypeRegistration`);
    legacy.setIri(`${NS.SOLID}forClass`, "https://w3id.org/jeswr/sectors/scheduling#Task");
    legacy.setIri(`${NS.SOLID}instance`, `${storage}legacy/`);
    pod.seed(indexUrl, await serialize(data));
    await index.register([
      { forClass: `${NS.SCHEDULING}Task`, kind: "instance", location: `${storage}legacy/` },
    ]);
    expect(await index.locations(`${NS.SCHEDULING}Task`)).toEqual([
      { forClass: `${NS.SCHEDULING}Task`, kind: "instance", location: `${storage}legacy/` },
    ]);
    expect(
      (await pod.dataset(indexUrl)).match(null, DataFactory.namedNode(`${NS.SOLID}forClass`)).size,
    ).toBe(2);
    pod.files.delete(publicUrl);
    expect(await index.locations(`${NS.WF}Tracker`)).toHaveLength(1);
  });
  it("re-reads and merges 412 writes without losing concurrent registrations", async () => {
    const pod = new Pod();
    const index = new TypeIndex(new RdfIO(pod.fetch), storage, webId, pod.ensurePrivateIndexAccess);
    await index.register(desired);
    let conflict = false;
    pod.intercept = async (request) => {
      if (request.url === indexUrl && request.method === "PUT" && !conflict) {
        conflict = true;
        const dataset = await pod.dataset(indexUrl);
        const foreign = node(`${indexUrl}#foreign`, dataset);
        foreign.types.add(`${NS.SOLID}TypeRegistration`);
        foreign.setIri(`${NS.SOLID}forClass`, `${NS.WF}Task`);
        foreign.setIri(`${NS.SOLID}instance`, `${storage}other/`);
        pod.seed(indexUrl, await serialize(dataset));
        return new Response(null, { status: 412 });
      }
      return undefined;
    };
    await index.register([
      { forClass: `${NS.WF}Task`, location: `${projects}home/`, kind: "instance" },
    ]);
    expect(await index.locations(`${NS.WF}Task`)).toHaveLength(2);
    pod.intercept = (request) =>
      request.url === indexUrl && request.method === "PUT"
        ? new Response(null, { status: 412 })
        : undefined;
    await expect(
      index.register([{ forClass: `${NS.WF}Task`, location: `${projects}new/`, kind: "instance" }]),
    ).rejects.toMatchObject({ status: 412 });
  });
  it("handles a create race, retries a stale profile link, and propagates unreadable index errors", async () => {
    const pod = new Pod();
    let profileConflict = false;
    let indexRace = false;
    pod.intercept = (request) => {
      if (request.method === "PUT" && request.url === indexUrl && !indexRace) {
        indexRace = true;
        pod.seed(indexUrl, `<${indexUrl}> a <${NS.SOLID}TypeIndex>.`);
        return new Response(null, { status: 412 });
      }
      if (
        request.method === "PUT" &&
        request.url === `${storage}profile/card` &&
        !profileConflict
      ) {
        profileConflict = true;
        return new Response(null, { status: 412 });
      }
      return undefined;
    };
    const index = new TypeIndex(new RdfIO(pod.fetch), storage, webId, pod.ensurePrivateIndexAccess);
    await index.register(desired);
    expect(await index.locations(`${NS.WF}Tracker`)).toHaveLength(1);
    pod.intercept = (request) =>
      request.url === indexUrl ? new Response(null, { status: 403 }) : undefined;
    await expect(index.register(desired)).rejects.toMatchObject({ status: 403 });
    await expect(index.locations(`${NS.WF}Tracker`)).rejects.toMatchObject({ status: 403 });
    const denied = new Pod();
    denied.intercept = (request) =>
      request.method === "PUT" && request.url === indexUrl
        ? new Response(null, { status: 403 })
        : undefined;
    await expect(
      new TypeIndex(
        new RdfIO(denied.fetch),
        storage,
        webId,
        denied.ensurePrivateIndexAccess,
      ).register(desired),
    ).rejects.toMatchObject({ status: 403 });
  });
});
describe("transport failures and typed classification", () => {
  it("exposes A-7 categories and structured write validators", () => {
    for (const [status, category] of [
      [401, "reauth"],
      [403, "forbidden"],
      [404, "not-found"],
      [410, "not-found"],
      [412, "conflict"],
      [409, "name-taken"],
      [413, "too-large"],
      [429, "unreachable"],
      [507, "quota"],
      [500, "unreachable"],
      [400, "unknown"],
      [0, "unreachable"],
    ] as const) {
      const error = new ModelError(status, storage);
      expect(error.category).toBe(category);
      expect(classifyError({ status })).toBe(category);
    }
    expect(classifyError({ code: "unsupported" })).toBe("unsupported");
    expect(classifyError({ code: "network" }, false)).toBe("offline");
    expect(classifyError({ code: "scope" })).toBe("unknown");
    expect(classifyError(null)).toBe("unknown");
    expect(classifyError({})).toBe("unknown");
    for (const etag of [null, "", "*", 'W/"1"', '"bad\n"', "invalid"])
      expect(() => requireEtag(etag)).toThrow("ETag");
    expect(requireEtag('"valid"')).toBe('"valid"');
    expect(new ModelError(412, storage, '"remote"').etag).toBe('"remote"');
  });
  it("propagates a locked response body and cancels unsupported representations", async () => {
    const empty = await new RdfIO(async () => new Response(null, { status: 204 })).read(storage);
    expect(empty.dataset.size).toBe(0);
    const locked = new Response("unavailable body");
    const reader = locked.body?.getReader();
    await expect(new RdfIO(async () => locked).read(storage)).rejects.toMatchObject({ status: 0 });
    reader?.releaseLock();
    const cancel = vi.fn();
    const unsupported = new Response(new ReadableStream<Uint8Array>({ cancel }), {
      headers: { "content-type": "application/octet-stream" },
    });
    await expect(new RdfIO(async () => unsupported).read(storage)).rejects.toThrow(
      "Invalid RDF document",
    );
    expect(cancel).toHaveBeenCalledOnce();
    const malformedCancel = vi.fn();
    const malformed = new Response(
      new ReadableStream<Uint8Array>({
        start(stream) {
          stream.enqueue(new TextEncoder().encode("!invalid RDF\n"));
        },
        cancel: malformedCancel,
      }),
      { headers: { "content-type": "text/turtle" } },
    );
    await expect(new RdfIO(async () => malformed).read(storage)).rejects.toThrow(
      "Invalid RDF document",
    );
    expect(malformedCancel).toHaveBeenCalledOnce();
  });
  it("retains absent response ETags and rejects failed/non-RDF reads without inventing empty data", async () => {
    const pod = new Pod();
    const io = new RdfIO(pod.fetch);
    await expect(io.read(`${storage}missing.ttl`)).rejects.toMatchObject({ status: 404 });
    expect(await io.optional(`${storage}missing.ttl`)).toBeUndefined();
    pod.intercept = () => new Response(null, { status: 403 });
    await expect(io.optional(storage)).rejects.toMatchObject({ status: 403 });
    pod.omitPutEtags = true;
    pod.intercept = undefined;
    expect((await io.write(`${storage}new.ttl`, new Store(), { create: true })).etag).toBe('"1"');
    pod.files.set(`${storage}no-etag.ttl`, { body: "", version: 1, etag: null });
    expect((await io.read(`${storage}no-etag.ttl`)).etag).toBeNull();
    pod.intercept = undefined;
    // With neither a PUT validator nor a generation token, creation ownership is unknown.
    expect(await io.container(`${storage}new/`)).toBeUndefined();
    pod.seed(`${storage}file/`, `<${storage}file/> <${NS.DCT}title> "Not a container".`);
    await expect(io.container(`${storage}file/`)).rejects.toThrow("LDP container");
    pod.seed(`${storage}generic/`, `<${storage}generic/> a <${NS.LDP}Container>.`);
    await expect(io.container(`${storage}generic/`)).resolves.toBeUndefined();
    pod.intercept = (request) =>
      request.method === "PUT" ? new Response(null, { status: 403 }) : undefined;
    await expect(io.container(`${storage}denied/`)).rejects.toMatchObject({ status: 403 });
    const broken = new RdfIO(async () => {
      throw new TypeError("Network failed");
    });
    await expect(
      broken.write(`${storage}new.ttl`, new Store(), { create: true }),
    ).rejects.toMatchObject({ status: 0, code: "network" });
    await expect(broken.read(storage)).rejects.toMatchObject({ status: 0 });
    const invalidResponse = new Response("");
    Object.defineProperty(invalidResponse, "headers", {
      get() {
        throw new Error("Unexpected response failure");
      },
    });
    await expect(new RdfIO(async () => invalidResponse).read(storage)).rejects.toThrow(
      "Unexpected response failure",
    );
  });
  it.each([
    409, 412,
  ])("accepts a container created concurrently before a %s response", async (status) => {
    const pod = new Pod();
    const url = `${storage}raced/`;
    pod.intercept = async (request) => {
      if (request.method === "PUT" && request.url === url) {
        await pod.emptyContainer(url);
        return new Response(null, { status });
      }
      return undefined;
    };
    expect(await new RdfIO(pod.fetch).container(url)).toBeUndefined();
    expect(pod.files.has(url)).toBe(true);
  });
  it("preserves a missing-parent conflict and rejects a raced non-container", async () => {
    const pod = new Pod();
    const io = new RdfIO(pod.fetch);
    await expect(io.container(`${storage}missing/child/`)).rejects.toMatchObject({ status: 409 });
    pod.intercept = (request) => {
      if (request.method === "PUT") {
        pod.seed(request.url, `<${request.url}> <${NS.DCT}title> "Other".`);
        return new Response(null, { status: 412 });
      }
      return undefined;
    };
    await expect(io.container(`${storage}raced/`)).rejects.toThrow("LDP container");
  });
  it.each([
    "document",
    "container",
    "nonempty container",
  ])("rejects ownership loss during validator read-back for a %s", async (kind) => {
    const pod = new Pod();
    pod.omitPutEtags = true;
    const url = `${storage}${kind === "document" ? "owned.ttl" : "owned/"}`;
    pod.intercept = async (request) => {
      if (request.method === "GET" && request.url === url) {
        if (kind === "document") pod.seed(url, `<${url}> <${NS.DCT}title> "Other writer".`);
        else if (kind === "container") pod.seed(url, `<${url}> <${NS.DCT}title> "Replaced".`);
        else pod.seed(`${url}other.ttl`, `<#it> a <${NS.WF}Task>.`);
      }
      return undefined;
    };
    const io = new RdfIO(pod.fetch);
    const dataset = new Store();
    if (kind !== "document") {
      node(url, dataset).types.add(`${NS.LDP}BasicContainer`);
      node(url, dataset).setText(initializationOwner, "created-owner");
    }
    const creation = io.write(url, dataset, { create: true });
    await expect(creation).rejects.toMatchObject({ status: 412 });
    expect(
      pod
        .mutations()
        .some((request) => request.method === "DELETE" || request.headers.has("If-Match")),
    ).toBe(false);
  });
  it("propagates serializer errors", async () => {
    vi.spyOn(Writer.prototype, "end").mockImplementationOnce((callback) => {
      callback?.(new Error("Serializer failed"), "");
    });
    await expect(serialize(new Store())).rejects.toThrow("Serializer failed");
    const dataset = await parse(storage, `<${storage}> <${NS.DCT}title> <${storage}name>.`);
    expect(node(storage, dataset).text(`${NS.DCT}title`)).toBeUndefined();
  });
});

describe("FRAME project and section operations", () => {
  it("renames and reorders section classes without changing their identity", async () => {
    const pod = new Pod();
    const tasks = store(pod);
    let project = await tasks.createProject("Home");
    project = await tasks.updateProject(project, (tracker) =>
      tracker.defineCategory("Section", "Doing", 1),
    );
    const id = project.tracker.sections[0]?.id as string;
    project = await tasks.updateProject(project, (tracker) =>
      tracker.updateSection(id, { name: "In progress", position: 2 }),
    );
    expect(project.tracker.sections[0]).toMatchObject({ id, name: "In progress", position: 2 });
    expect(() => project.tracker.updateSection("missing", {})).toThrow("Unknown section");
    expect(() => project.tracker.removeSection("missing")).toThrow("Unknown section");
    expect(() => project.tracker.updateSection(id, { name: " " })).toThrow("title");
    expect(() => project.tracker.updateSection(id, { position: Infinity })).toThrow("position");
    project.tracker.updateSection(id, {});
    project.tracker.updateSection(id, { position: 3 });
    project.tracker.updateSection(id, { name: "Doing again" });
    await expect(
      tasks.updateProject({ ...project, etag: '"stale"' }, (tracker) =>
        tracker.updateSection(id, { name: "Stale" }),
      ),
    ).rejects.toMatchObject({ status: 412 });
  });
  it("removes a section and its task references while retaining labels and tasks", async () => {
    const pod = new Pod();
    const tasks = store(pod);
    let project = await tasks.createProject("Home");
    project = await tasks.updateProject(project, (tracker) => {
      tracker.defineCategory("Section", "Doing");
      tracker.defineCategory("Label", "Bills");
    });
    const id = project.tracker.sections[0]?.id as string;
    const label = project.tracker.labels[0]?.id as string;
    const task = await tasks.createTask(project, {
      title: "Pay rent",
      state: "open",
      categoryTypes: [id, label],
    });
    const another = store(pod, { uuid: () => "unsectioned" });
    await another.createTask(project, { title: "Unsectioned", state: "open" });
    await expect(tasks.deleteSection(project, "unknown")).rejects.toThrow("Unknown section");
    project = await tasks.deleteSection(project, id);
    expect(project.tracker.sections).toEqual([]);
    const current = await tasks.readTask(task.url);
    expect(current.task.types.has(id)).toBe(false);
    expect(current.task.types.has(label)).toBe(true);
    expect(current.task.title).toBe("Pay rent");
    const writes = pod
      .mutations()
      .filter((request) => request.method === "PUT" && request.headers.has("If-Match"));
    expect(writes.every((request) => request.headers.get("If-Match") !== "*")).toBe(true);
  });
  it("deletes a project and its stateStore with conditional deletes", async () => {
    const pod = new Pod();
    const tasks = store(pod);
    const project = await tasks.createProject("Home");
    const task = await tasks.createTask(project, { title: "Pay rent", state: "open" });
    await tasks.deleteProject(project);
    expect(pod.files.has(project.url)).toBe(false);
    expect(pod.files.has(project.tracker.stateStore as string)).toBe(false);
    expect(pod.files.has(task.url)).toBe(false);
    expect(
      pod
        .mutations()
        .filter((request) => request.method === "DELETE")
        .every((request) => request.headers.has("If-Match")),
    ).toBe(true);
    expect(await tasks.listProjects()).toEqual([]);
  });
  it("stops a project delete on a child conflict", async () => {
    const pod = new Pod();
    const tasks = store(pod);
    const project = await tasks.createProject("Home");
    const task = await tasks.createTask(project, { title: "Pay rent", state: "open" });
    pod.intercept = (request) =>
      request.method === "DELETE" && request.url === task.url
        ? new Response(null, { status: 412 })
        : undefined;
    await expect(tasks.deleteProject(project)).rejects.toMatchObject({ status: 412 });
    expect(pod.files.has(project.url)).toBe(true);
  });
});

describe("detail project moves", () => {
  it("preserves fields and uses conditional create/delete with fresh UUID resource", async () => {
    const pod = new Pod();
    const tasks = store(pod);
    let source = await tasks.createProject("Source");
    let target = await tasks.createProject("Target");
    source = await tasks.updateProject(source, (tracker) => {
      tracker.defineCategory("Section", "Doing");
      tracker.defineCategory("Label", "drop");
    });
    target = await tasks.updateProject(target, (tracker) => {
      tracker.defineCategory("Section", "Doing");
    });
    const task = await tasks.createTask(
      source,
      {
        title: "Water plants",
        description: "https://example.org/guide",
        state: "closed",
        endedAt: now,
        dueDate: now,
        creator: webId,
        priority: "high",
        recurrence: { frequency: "DAILY" },
        reminders: [{ offset: "-PT1H" }],
        categoryTypes: [...source.tracker.sections, ...source.tracker.labels].map(
          (entry) => entry.id,
        ),
      },
      "original",
    );
    const before = pod.mutations().length;
    const moved = await tasks.moveTaskToProject(task, source, target);
    expect(moved.url).toBe(`${target.tracker.stateStore}task-1.ttl`);
    expect(moved.task.title).toBe("Water plants");
    expect(moved.task.description).toBe("https://example.org/guide");
    expect(moved.task.priority).toBe("high");
    expect(moved.task.creator).toBe(webId);
    expect(moved.task.created).toEqual(task.task.created);
    expect(moved.task.endedAt).toEqual(now);
    expect(moved.task.recurrence?.frequency).toBe("DAILY");
    expect(moved.task.reminders[0]?.offset).toBe("-PT1H");
    expect(moved.task.types.has(target.tracker.sections[0]?.id as string)).toBe(true);
    expect([...moved.task.types]).not.toContain(source.tracker.labels[0]?.id);
    expect(pod.files.has(task.url)).toBe(false);
    const requests = pod.mutations().slice(before);
    expect(requests.map((request) => request.method)).toEqual(["PUT", "DELETE"]);
    expect(requests[0]?.headers.get("If-None-Match")).toBe("*");
    expect(requests[1]?.headers.get("If-Match")).toBe(task.etag);
    const count = pod.mutations().length;
    expect(await tasks.moveTaskToProject(moved, target, target)).toBe(moved);
    expect(pod.mutations()).toHaveLength(count);
  });
  it("does not delete the source when creation fails, and compensates on source conflicts", async () => {
    const pod = new Pod();
    const tasks = store(pod);
    const source = await tasks.createProject("Source");
    const target = await tasks.createProject("Target");
    const task = await tasks.createTask(source, { title: "Keep", state: "open" });
    pod.intercept = (request) =>
      request.method === "PUT" && request.url.startsWith(target.tracker.stateStore as string)
        ? new Response(null, { status: 403 })
        : undefined;
    await expect(tasks.moveTaskToProject(task, source, target)).rejects.toMatchObject({
      status: 403,
    });
    expect(pod.files.has(task.url)).toBe(true);
    pod.intercept = undefined;
    const updated = await tasks.updateTask(task, (value) => {
      value.title = "Remote";
    });
    await expect(tasks.moveTaskToProject(task, source, target)).rejects.toMatchObject({
      status: 412,
    });
    expect(pod.files.has(`${target.tracker.stateStore}task-1.ttl`)).toBe(false);
    expect((await tasks.readTask(task.url)).task.title).toBe("Remote");
    expect(updated.etag).not.toBe(task.etag);
  });
  it("reports incomplete compensation without overwriting either copy", async () => {
    const pod = new Pod();
    const tasks = store(pod);
    const source = await tasks.createProject("Source");
    const target = await tasks.createProject("Target");
    const task = await tasks.createTask(source, { title: "Keep", state: "open" });
    pod.intercept = (request) =>
      request.method === "DELETE" ? new Response(null, { status: 403 }) : undefined;
    await expect(tasks.moveTaskToProject(task, source, target)).rejects.toBeInstanceOf(
      AggregateError,
    );
    expect(pod.files.has(task.url)).toBe(true);
    expect(pod.files.has(`${target.tracker.stateStore}task-1.ttl`)).toBe(true);
  });
});

it("reports directly registered trackers without a folder of their own in a scoped family listing", async () => {
  const pod = new Pod();
  const tasks = store(pod);
  const inbox = await tasks.bootstrapInbox();
  const importedUrl = `${projects}imported`;
  const foreignUrl = `${storage}elsewhere/imported`;
  for (const url of [importedUrl, foreignUrl]) {
    const imported = createTracker(url, "Imported", `${url}-state/`, [], now);
    pod.seed(url, await serialize(imported.dataset));
  }
  const index = new TypeIndex(new RdfIO(pod.fetch), storage, webId, pod.ensurePrivateIndexAccess);
  await index.register([
    { forClass: `${NS.WF}Tracker`, location: `${importedUrl}#this`, kind: "instance" },
    { forClass: `${NS.WF}Tracker`, location: `${foreignUrl}#this`, kind: "instance" },
  ]);
  const reported = vi.fn();
  const family = await tasks.listProjects(reported, { strict: true, collection: projects });
  expect(family.map((project) => project.url)).toEqual([inbox.url]);
  expect(reported).toHaveBeenCalledExactlyOnceWith(importedUrl, expect.any(ProjectFolderError));
});

// Browsers refuse a keepalive request once 64 KiB of them are being sent.
it("lets a save outlive the page unless it is too large for the browser to keep", async () => {
  const pod = new Pod();
  const tasks = store(pod);
  const project = await tasks.createProject("Home");
  const small = await tasks.createTask(project, { title: "Pay rent", state: "open" });
  const saves = () =>
    pod.requests.filter((request) => request.method === "PUT" && request.url === small.url);
  expect(saves().at(-1)?.keepalive).toBe(true);
  const large = await tasks.updateTask(small, (task) => {
    task.description = "a".repeat(61 * 1024);
  });
  expect(saves().at(-1)?.keepalive).toBeFalsy();
  await tasks.updateTask(large, (task) => {
    task.description = "Short again";
  });
  expect(saves().at(-1)?.keepalive).toBe(true);
});
