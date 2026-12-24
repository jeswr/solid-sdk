// AUTHORED-BY Claude Opus 5.5
// Share dialog "Notify people" for Tasks projects (06-tasks §5.7): only people the project's
// access rules grant are told, through the credential-free fetch, and failures surface.
import type { CreateNotifyOptions, Notify, NotifyActivity } from "@jeswr/pod-access/notify";
import { describe, expect, it, vi } from "vitest";
import { TaskStore } from "../../src/apps/tasks/lib/model/store";
import { SHARE_MESSAGE_LIMIT, TasksSharingAdapter } from "../../src/apps/tasks/lib/share/adapter";
import { TasksCache } from "../../src/apps/tasks/state/tasks-cache";
import { createDemoPod } from "../../src/lib/demo-pod/pod";

const root = "https://alice.demo.pod/";
const owner = `${root}profile#me`;
const bob = "https://bob.example/profile#me";
const carol = "https://carol.example/profile#me";

async function fixture(
  options: {
    senderName?: string;
    announce?: boolean;
    delivered?: (webId: string) => boolean | Promise<boolean>;
    notifier?: false;
  } = {},
) {
  const pod = createDemoPod({ root });
  const store = new TaskStore({
    storage: root,
    webId: owner,
    fetch: pod.fetch,
    typeIndex: false,
    ensurePrivateTasksAccess: async () => true,
  });
  const project = await store.createProject("Home");
  const cache = new TasksCache(store, vi.fn(), owner, vi.fn());
  await cache.start();
  await cache.loadTasks(project);
  let intercept: ((url: string, init: RequestInit) => Response | undefined) | undefined;
  const sessionFetch = vi.fn<typeof fetch>(
    async (input, init = {}) => intercept?.(String(input), init) ?? pod.fetch(input, init),
  );
  const publicFetch = vi.fn<typeof fetch>(async () => new Response("", { status: 404 }));
  const sent: { webId: string; activity: NotifyActivity }[] = [];
  const notifier = vi.fn((_: CreateNotifyOptions): Notify => {
    return async (webId, activity) => {
      sent.push({ webId, activity });
      return { delivered: await (options.delivered?.(webId) ?? true), inbox: null };
    };
  });
  const adapter = new TasksSharingAdapter({
    fetch: sessionFetch,
    webId: owner,
    storageUrl: root,
    trackerUrl: project.url,
    folderUrl: project.tracker.stateStore as string,
    projectsContainer: store.projects,
    ensurePrivate: async () => true,
    syncMembers: async (webId, granted) => {
      await cache.syncProjectMember(project, webId, granted, { silent: true });
    },
    ...(options.announce === false
      ? {}
      : {
          announce: {
            publicFetch,
            senderName: options.senderName ?? "Alice",
            ...(options.notifier === false ? {} : { notifier }),
          },
        }),
  });
  return {
    adapter,
    project,
    sent,
    notifier,
    publicFetch,
    sessionFetch,
    intercept: (next: typeof intercept) => {
      intercept = next;
    },
  };
}

describe("Tasks share notices", () => {
  it("is off, and refuses, without a session that can reach inboxes", async () => {
    const f = await fixture({ announce: false });
    expect(f.adapter.caps.notifyAgents).toBe(false);
    await expect(f.adapter.notify(f.project.url, [bob])).rejects.toMatchObject({
      code: "unsupported",
    });
  });

  it("tells each person just given access, with their role and a trimmed message", async () => {
    const f = await fixture();
    expect(f.adapter.caps.notifyAgents).toBe(true);
    await f.adapter.setPerson(f.project.url, bob, "editor");
    await f.adapter.setPerson(f.project.url, carol, "viewer");
    await f.adapter.notify(f.project.url, [bob, carol, bob], `  See the list ${"x".repeat(600)}`);
    expect(f.notifier).toHaveBeenCalledWith({
      webId: owner,
      fetch: f.publicFetch,
      ownStorageRoots: [root],
    });
    expect(f.sent.map(({ webId }) => webId)).toEqual([bob, carol]);
    expect(f.sent[0]?.activity).toEqual({
      type: "Announce",
      object: f.project.url,
      summary: "Alice shared 'Home' with you as editor",
      content: `See the list ${"x".repeat(600)}`.slice(0, SHARE_MESSAGE_LIMIT),
      actor: owner,
    });
    expect(f.sent[1]?.activity.summary).toBe("Alice shared 'Home' with you as viewer");
  });

  it("never contacts anyone the project is not shared with, nor the sender", async () => {
    const f = await fixture();
    await f.adapter.setPerson(f.project.url, bob, "viewer");
    // Carol has no grant: the call fails and she is never contacted.
    await expect(f.adapter.notify(f.project.url, [bob, carol, owner])).rejects.toMatchObject({
      code: "network",
    });
    expect(f.sent.map(({ webId }) => webId)).toEqual([bob]);
    expect(f.sent[0]?.activity).not.toHaveProperty("content");
    // Only the sender: nothing is read or sent.
    f.sessionFetch.mockClear();
    await f.adapter.notify(f.project.url, [owner]);
    expect(f.sessionFetch).not.toHaveBeenCalled();
    expect(f.sent).toHaveLength(1);
  });

  it("does not announce a revoked grant", async () => {
    const f = await fixture();
    await f.adapter.setPerson(f.project.url, bob, "editor");
    await f.adapter.setPerson(f.project.url, bob, null);
    await expect(f.adapter.notify(f.project.url, [bob])).rejects.toMatchObject({
      code: "network",
    });
    expect(f.sent).toEqual([]);
  });

  it("reports an undelivered or failing notice after trying everyone", async () => {
    const f = await fixture({
      delivered: (webId) => {
        if (webId === bob) throw new Error("boom");
        return true;
      },
    });
    await f.adapter.setPerson(f.project.url, bob, "editor");
    await f.adapter.setPerson(f.project.url, carol, "editor");
    await expect(f.adapter.notify(f.project.url, [bob, carol])).rejects.toMatchObject({
      code: "network",
    });
    expect(f.sent.map(({ webId }) => webId)).toEqual([bob, carol]);
    const g = await fixture({ delivered: () => false });
    await g.adapter.setPerson(g.project.url, bob, "editor");
    await expect(g.adapter.notify(g.project.url, [bob])).rejects.toMatchObject({
      code: "network",
    });
  });

  it("refuses another resource and a project it cannot read", async () => {
    const f = await fixture();
    await f.adapter.setPerson(f.project.url, bob, "editor");
    await expect(f.adapter.notify(`${root}other.ttl`, [bob])).rejects.toMatchObject({
      code: "unsupported",
    });
    f.intercept((url, init) =>
      url === f.project.url && init.method === "HEAD"
        ? new Response(null, { status: 403 })
        : undefined,
    );
    await expect(f.adapter.notify(f.project.url, [bob])).rejects.toMatchObject({
      code: "forbidden",
    });
    expect(f.sent).toEqual([]);
  });

  it("names an untitled project and an unnamed sender plainly", async () => {
    const f = await fixture({ senderName: "" });
    await f.adapter.setPerson(f.project.url, bob, "editor");
    const original = await f.sessionFetch(f.project.url);
    const blank = (await original.text()).replaceAll('"Home"', '"  "');
    f.intercept((url, init) =>
      url === f.project.url && (init.method ?? "GET") === "GET"
        ? new Response(blank, {
            headers: {
              "Content-Type": "text/turtle",
              ETag: original.headers.get("etag") ?? '"e"',
            },
          })
        : undefined,
    );
    await f.adapter.notify(f.project.url, [bob]);
    expect(f.sent[0]?.activity.summary).toBe("Someone shared 'a project' with you as editor");
  });

  it("delivers through the SDK notifier using only the credential-free fetch", async () => {
    const f = await fixture({ notifier: false });
    await f.adapter.setPerson(f.project.url, bob, "editor");
    f.sessionFetch.mockClear();
    await expect(f.adapter.notify(f.project.url, [bob])).rejects.toMatchObject({
      code: "network",
    });
    // The session fetch (with credentials) never reaches another site.
    expect(f.sessionFetch.mock.calls.some(([input]) => !String(input).startsWith(root))).toBe(
      false,
    );
  });

  it("announces a co-owner as owner, not editor", async () => {
    const f = await fixture();
    await f.adapter.setPerson(f.project.url, carol, "viewer");
    const acl = `${f.project.url}.acl`;
    const current = await f.sessionFetch(acl);
    // Another owner of the project, added by a different app (test fixture text).
    const body = `${await current.text()}
<#bob> a <http://www.w3.org/ns/auth/acl#Authorization>;
  <http://www.w3.org/ns/auth/acl#accessTo> <${f.project.url}>;
  <http://www.w3.org/ns/auth/acl#agent> <${bob}>;
  <http://www.w3.org/ns/auth/acl#mode> <http://www.w3.org/ns/auth/acl#Read>,
    <http://www.w3.org/ns/auth/acl#Write>, <http://www.w3.org/ns/auth/acl#Control>.
`;
    const put = await f.sessionFetch(acl, {
      method: "PUT",
      headers: { "Content-Type": "text/turtle" },
      body,
    });
    expect(put.ok).toBe(true);
    await f.adapter.notify(f.project.url, [bob, carol]);
    expect(f.sent.map(({ webId, activity }) => [webId, activity.summary])).toEqual([
      [bob, "Alice shared 'Home' with you as owner"],
      [carol, "Alice shared 'Home' with you as viewer"],
    ]);
  });

  it("never writes: notifying only ever reads, even when the project has no access rules", async () => {
    const f = await fixture();
    await f.adapter.setPerson(f.project.url, bob, "editor");
    const writes = () =>
      f.sessionFetch.mock.calls.filter(
        ([, init]) => !["GET", "HEAD"].includes(init?.method ?? "GET"),
      );
    f.sessionFetch.mockClear();
    await f.adapter.notify(f.project.url, [bob]);
    expect(writes()).toEqual([]);
    expect(f.sent.map(({ webId }) => webId)).toEqual([bob]);
    // With the tracker's and folder's access documents gone, the old path wrote an
    // owner-only one. Notifying now finds nobody to tell and writes nothing.
    const folderAcl = `${f.project.tracker.stateStore}.acl`;
    f.intercept((url, init) =>
      [`${f.project.url}.acl`, folderAcl].includes(url) && (init.method ?? "GET") === "GET"
        ? new Response("", { status: 404 })
        : undefined,
    );
    f.sessionFetch.mockClear();
    await expect(f.adapter.notify(f.project.url, [bob])).rejects.toMatchObject({
      code: "network",
    });
    expect(writes()).toEqual([]);
    expect(f.sent).toHaveLength(1);
    // Every request went to the user's own pod and was a read.
    expect(f.sessionFetch.mock.calls.every(([input]) => String(input).startsWith(root))).toBe(true);
  });

  it("refuses a document that is not this project's tracker, without writing", async () => {
    const f = await fixture();
    await f.adapter.setPerson(f.project.url, bob, "editor");
    f.intercept((url, init) =>
      url === f.project.url && (init.method ?? "GET") === "GET"
        ? new Response("", { headers: { "Content-Type": "text/turtle", ETag: '"x"' } })
        : undefined,
    );
    f.sessionFetch.mockClear();
    await expect(f.adapter.notify(f.project.url, [bob])).rejects.toMatchObject({
      code: "unsupported",
    });
    expect(
      f.sessionFetch.mock.calls.some(
        ([, init]) => !["GET", "HEAD"].includes(init?.method ?? "GET"),
      ),
    ).toBe(false);
    expect(f.sent).toEqual([]);
  });

  it("checks a current grant for the assignment notice, read-only", async () => {
    const f = await fixture();
    await f.adapter.setPerson(f.project.url, bob, "editor");
    f.sessionFetch.mockClear();
    expect(await f.adapter.granted(bob)).toBe(true);
    // A WebID added to #members by an Editor holds no grant.
    expect(await f.adapter.granted(carol)).toBe(false);
    expect(
      f.sessionFetch.mock.calls.some(
        ([, init]) => !["GET", "HEAD"].includes(init?.method ?? "GET"),
      ),
    ).toBe(false);
    await f.adapter.setPerson(f.project.url, bob, null);
    expect(await f.adapter.granted(bob)).toBe(false);
    // Someone who cannot read the access rules cannot check; a failed read refuses.
    f.intercept((url) =>
      url === `${f.project.url}.acl` ? new Response(null, { status: 403 }) : undefined,
    );
    expect(await f.adapter.granted(bob)).toBeUndefined();
    f.intercept((url) =>
      url === `${f.project.url}.acl` ? new Response(null, { status: 500 }) : undefined,
    );
    expect(await f.adapter.granted(bob)).toBe(false);
  });
});
