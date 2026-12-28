// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import { serialize } from "@jeswr/rdf-serialize";
import { Authorization } from "@solid/object";
import { DataFactory, Store } from "n3";
import { describe, expect, it, vi } from "vitest";
import { TaskStore } from "../../src/apps/tasks/lib/model/store";
import {
  ensurePrivateIndexAccess,
  ensurePrivateTasksAccess,
  prepareAccess,
  supportsTasksSharing,
} from "../../src/apps/tasks/state/access";
import { createDemoPod } from "../../src/lib/demo-pod/pod";

const storageUrl = "https://alice.demo.pod/";
const webId = `${storageUrl}profile#me`;
const make = (fetch: typeof globalThis.fetch, mode = "demo") => ({
  mode,
  storageUrl,
  webId,
  fetch,
});
const marker = { "X-Solid-Demo-Access-Control": "none" };
describe("owner access verification in the demo pod", () => {
  it("fails closed for wrong owners without fetching", async () => {
    const fetch = vi.fn();
    expect(await ensurePrivateTasksAccess(make(fetch, "solid"), storageUrl, "other")).toBe(false);
    expect(await ensurePrivateIndexAccess(make(fetch), storageUrl, "other")).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
  });
  it("accepts only the explicit marker on an existing resource or its nearest existing parent", async () => {
    const visited: string[] = [];
    const fetch: typeof globalThis.fetch = async (input) => {
      visited.push(String(input));
      return new Response(null, {
        status: String(input) === `${storageUrl}tasks/` ? 200 : 404,
        headers: marker,
      });
    };
    expect(
      await ensurePrivateTasksAccess(make(fetch), `${storageUrl}tasks/projects/home.ttl`, webId),
    ).toBe(true);
    expect(visited).toEqual([
      `${storageUrl}tasks/projects/home.ttl`,
      `${storageUrl}tasks/projects/`,
      `${storageUrl}tasks/`,
    ]);
    expect(
      await ensurePrivateIndexAccess(
        make(async () => new Response(null, { headers: marker })),
        `${storageUrl}settings/index.ttl`,
        webId,
      ),
    ).toBe(true);
  });
  it.each([405, 501])("falls back from HEAD %s to GET", async (status) => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(new Response(null, { status }))
      .mockResolvedValueOnce(new Response(null, { headers: marker }));
    expect(await ensurePrivateTasksAccess(make(fetch), storageUrl, webId)).toBe(true);
    expect(fetch.mock.calls[1]?.[1]?.method).toBeUndefined();
  });
  it("rejects missing/different markers, errors, redirects, outside paths and broken URLs", async () => {
    for (const response of [
      new Response(),
      new Response(null, { headers: { "X-Solid-Demo-Access-Control": "wac" } }),
      new Response(null, { status: 403 }),
      new Response(null, { status: 302 }),
      new Response(null, { status: 404 }),
    ]) {
      expect(
        await ensurePrivateTasksAccess(
          make(async () => response),
          storageUrl,
          webId,
        ),
      ).toBe(false);
    }
    const fetch = vi.fn(async () => new Response(null, { headers: marker }));
    for (const url of [
      "broken",
      "https://elsewhere.test/",
      "https://user:pass@alice.demo.pod/",
      "https://:pass@alice.demo.pod/",
      `${storageUrl}?x=1`,
      `${storageUrl}#x`,
    ])
      expect(await ensurePrivateTasksAccess(make(fetch), url, webId)).toBe(false);
    expect(
      await ensurePrivateTasksAccess(
        { ...make(fetch), storageUrl: `${storageUrl}alice/` },
        `${storageUrl}bob/`,
        webId,
      ),
    ).toBe(false);
    expect(
      await ensurePrivateTasksAccess(
        make(async () => {
          throw new Error("offline");
        }),
        storageUrl,
        webId,
      ),
    ).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
    expect(
      await ensurePrivateTasksAccess(
        {
          ...make(async () => new Response(null, { status: 404 })),
          storageUrl: `${storageUrl}alice`,
        },
        `${storageUrl}alice/child`,
        webId,
      ),
    ).toBe(false);
  });
});

/** A signed-in pod with the Community Solid Server's root rules: the public may read `/` only. */
async function realPod() {
  const pod = createDemoPod({ root: storageUrl });
  const session = make(pod.fetch, "solid");
  const put = async (url: string, body = "", headers: Record<string, string> = {}) => {
    const response = await pod.fetch(url, {
      method: "PUT",
      headers: { "content-type": "text/turtle", ...headers },
      body,
    });
    expect(response.ok, url).toBe(true);
  };
  const folder = (url: string) =>
    put(url, "", { link: '<http://www.w3.org/ns/ldp#BasicContainer>; rel="type"' });
  /** Owner rules for `target` and its members, and public Read with the given scope. */
  const rules = async (target: string, publicScope: "accessTo" | "default" | undefined) => {
    const dataset = new Store();
    const rule = (name: string) => {
      const value = new Authorization(`${target}.acl#${name}`, dataset, DataFactory);
      value.type.add("http://www.w3.org/ns/auth/acl#Authorization");
      value.canRead = true;
      return value;
    };
    const own = rule("owner");
    own.agent.add(webId);
    own.accessTo = target;
    own.default = target;
    own.canReadWriteAcl = true;
    own.canWrite = true;
    if (publicScope) {
      const open = rule("public");
      open.agentClass.add("http://xmlns.com/foaf/0.1/Agent");
      open[publicScope] = target;
    }
    const acl = `${target}.acl`;
    const etag = (await pod.fetch(acl)).headers.get("etag");
    await put(acl, await serialize([...dataset]), etag ? { "if-match": etag } : {});
  };
  await rules(storageUrl, "accessTo");
  return { pod, session, put, folder, rules };
}

describe("owner access verification in a signed-in pod", () => {
  it.each([
    "private",
    "shared folder",
    "shared copy",
  ])("checks the effective access to Trash before copying (%s)", async (policy) => {
    const { session, put, rules, folder, pod } = await realPod();
    await put(`${storageUrl}profile`);
    const store = new TaskStore({
      storage: storageUrl,
      webId,
      fetch: session.fetch,
      typeIndex: false,
      uuid: () => "copy",
      ensurePrivateTasksAccess: (...target) => ensurePrivateTasksAccess(session, ...target),
    });
    const inbox = await store.bootstrapInbox();
    const task = await store.createTask(inbox, { title: "Private notes", state: "open" });
    const bin = `${storageUrl}tasks/.trash/`;
    const copy = `${bin}copy.ttl`;
    if (policy !== "private") {
      await folder(bin);
      if (policy === "shared folder") await rules(bin, "default");
      else await rules(copy, "accessTo");
    }
    const onSkipped = vi.fn();
    const deleting = store.deleteTask(task, { trash: true, onSkipped });
    if (policy === "private") {
      await deleting;
      expect((await pod.fetch(task.url)).status).toBe(404);
      expect(onSkipped).not.toHaveBeenCalled();
      expect((await store.loadTrash()).items).toMatchObject([{ title: "Private notes" }]);
    } else {
      await expect(deleting).rejects.toMatchObject({ status: 403 });
      expect(onSkipped).not.toHaveBeenCalled();
      expect((await pod.fetch(task.url)).status).toBe(200);
      expect((await pod.fetch(copy)).status).toBe(404);
    }
  });
  it("accepts a folder, its documents and names still to be created under owner-only rules", async () => {
    const { session, folder, put } = await realPod();
    await folder(`${storageUrl}tasks/`);
    await put(`${storageUrl}tasks/inbox.ttl`);
    for (const path of ["tasks/", "tasks/inbox.ttl", "tasks/projects/", "tasks/projects/new.ttl"])
      expect(await ensurePrivateTasksAccess(session, storageUrl + path, webId), path).toBe(true);
    // The root itself can be listed by anyone, so nothing is proven by it.
    expect(await ensurePrivateIndexAccess(session, storageUrl, webId)).toBe(false);
  });
  it("refuses a folder others can read, and everything that would inherit from it", async () => {
    const { session, folder, put, rules } = await realPod();
    await folder(`${storageUrl}tasks/`);
    await put(`${storageUrl}tasks/inbox.ttl`);
    await rules(`${storageUrl}tasks/`, "default");
    for (const path of ["tasks/", "tasks/inbox.ttl", "tasks/projects/", "tasks/projects/new.ttl"])
      expect(await ensurePrivateTasksAccess(session, storageUrl + path, webId), path).toBe(false);
  });
  it("refuses URLs outside the pod, and an unreachable pod until it answers again", async () => {
    const { session, folder } = await realPod();
    await folder(`${storageUrl}tasks/`);
    for (const url of ["broken", "https://elsewhere.test/tasks/", `${storageUrl}tasks/?x=1`])
      expect(await ensurePrivateTasksAccess(session, url, webId), url).toBe(false);
    let online = false;
    const flaky = {
      ...session,
      fetch: (async (...args) => {
        if (!online) throw new Error("offline");
        return session.fetch(...args);
      }) satisfies typeof globalThis.fetch,
    };
    expect(await ensurePrivateTasksAccess(flaky, `${storageUrl}tasks/`, webId)).toBe(false);
    online = true;
    expect(await ensurePrivateTasksAccess(flaky, `${storageUrl}tasks/`, webId)).toBe(true);
  });
  it("judges a name still to be created several folders down by the nearest one that exists", async () => {
    const { session, folder, rules } = await realPod();
    await folder(`${storageUrl}tasks/`);
    const deep = `${storageUrl}tasks/a/b/new.ttl`;
    expect(await ensurePrivateTasksAccess(session, deep, webId)).toBe(true);
    await rules(`${storageUrl}tasks/`, "default");
    expect(await ensurePrivateTasksAccess(session, deep, webId)).toBe(false);
  });
  it("refuses an absent name whose access document already waits for it and opens it", async () => {
    const { session, folder, rules } = await realPod();
    await folder(`${storageUrl}tasks/`);
    const url = `${storageUrl}tasks/waiting.ttl`;
    expect(await ensurePrivateTasksAccess(session, url, webId)).toBe(true);
    await rules(url, "accessTo");
    expect(await ensurePrivateTasksAccess(session, url, webId)).toBe(false);
  });
  it("learns how the pod describes itself ahead of the first check, and stays quiet if it can't", async () => {
    const { session } = await realPod();
    const counted = vi.fn(session.fetch);
    prepareAccess({ ...session, fetch: counted });
    await vi.waitFor(() => expect(counted).toHaveBeenCalled());
    const demo = vi.fn();
    prepareAccess(make(demo));
    expect(demo).not.toHaveBeenCalled();
    prepareAccess(
      make(async () => {
        throw new Error("offline");
      }, "solid"),
    );
    await new Promise((resolve) => setTimeout(resolve, 10));
  });
  it("lets Tasks set up its Inbox and private Type Index entry", async () => {
    const { session, put } = await realPod();
    await put(`${storageUrl}profile`);
    const store = new TaskStore({
      storage: storageUrl,
      webId,
      fetch: session.fetch,
      ensurePrivateTasksAccess: (url, owner) => ensurePrivateTasksAccess(session, url, owner),
      ensurePrivateIndexAccess: (url, owner) => ensurePrivateIndexAccess(session, url, owner),
    });
    expect((await store.bootstrapInbox()).tracker.title).toBe("Inbox");
  });
});

describe("reopening the Inbox of a signed-in pod", () => {
  async function ready() {
    const real = await realPod();
    await real.put(`${storageUrl}profile`);
    const asked: string[] = [];
    const hooks: { before?: (request: string) => Promise<void> } = {};
    // A new visit: nothing is remembered from the last one.
    const visit = () => {
      asked.length = 0;
      const session = make(
        (async (input, init) => {
          const request = `${init?.method ?? "GET"} ${String(input)}`;
          asked.push(request);
          await hooks.before?.(request);
          return real.pod.fetch(input, init);
        }) satisfies typeof globalThis.fetch,
        "solid",
      );
      return new TaskStore({
        storage: storageUrl,
        webId,
        fetch: session.fetch,
        ensurePrivateTasksAccess: (...target) => ensurePrivateTasksAccess(session, ...target),
        ensurePrivateIndexAccess: (...target) => ensurePrivateIndexAccess(session, ...target),
      });
    };
    await visit().bootstrapInbox();
    return { ...real, asked, visit, hooks };
  }
  // Its five privacy checks each walked the same folders and rules: 82 requests, now 31.
  it("shares most reads of folders and access documents between its privacy checks", async () => {
    const { asked, visit } = await ready();
    expect((await visit().bootstrapInbox()).tracker.title).toBe("Inbox");
    expect(asked.filter((request) => !/^(GET|HEAD|OPTIONS) /.test(request))).toEqual([]);
    // Four checks share one walk; the folder that tasks are written into has one of its own.
    expect(asked.filter((request) => request === `HEAD ${storageUrl}tasks/`)).toHaveLength(2);
    expect(asked.length).toBeLessThanOrEqual(35);
  });
  it.each([
    "tasks/",
    "tasks/projects/",
    "tasks/projects/inbox.ttl",
    "tasks/projects/inbox/",
    "settings/",
  ])("still refuses when others can read %s", async (path) => {
    const { rules, visit } = await ready();
    await rules(storageUrl + path, path.endsWith("/") ? "default" : "accessTo");
    await expect(visit().bootstrapInbox()).rejects.toMatchObject({ status: 403 });
  });
  it.each([
    "tasks/",
    "tasks/projects/",
  ])("refuses when others can read %s alone, not what is inside it", async (path) => {
    const { rules, visit } = await ready();
    await rules(storageUrl + path, "accessTo");
    await expect(visit().bootstrapInbox()).rejects.toMatchObject({
      status: 403,
      url: storageUrl + path,
    });
  });
  it("sees a folder opened to others after the shared reads, where tasks are written", async () => {
    const { rules, visit, hooks } = await ready();
    const store = visit();
    let inherited = 0;
    // The task folder's own walk asks for the Tasks folder's rules after the shared walk has.
    hooks.before = async (request) => {
      if (request === `GET ${storageUrl}tasks/.acl` && ++inherited === 2)
        await rules(`${storageUrl}tasks/`, "default");
    };
    await expect(store.bootstrapInbox()).rejects.toMatchObject({
      status: 403,
      url: `${storageUrl}tasks/projects/inbox/`,
    });
  });
  it("does not carry a passed check over to the next visit", async () => {
    const { rules, visit } = await ready();
    const store = visit();
    await store.bootstrapInbox();
    await rules(`${storageUrl}tasks/`, "default");
    await expect(store.bootstrapInbox()).rejects.toMatchObject({ status: 403 });
  });
});

it("offers sharing for signed-in pods and the demo only", () => {
  for (const mode of ["demo", "solid", "extension"])
    expect(supportsTasksSharing({ mode })).toBe(true);
  expect(supportsTasksSharing({ mode: "real" })).toBe(false);
});
