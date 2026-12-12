// AUTHORED-BY Codex GPT-6.3-Astra
// AUTHORED-BY Claude Opus 5.5
// SDK-APP-07 delivery from role mutations: after the writes, applied URLs only,
// changed WebID roles only, never the actor, failures as values.
import { Store } from "n3";
import { describe, expect, it, vi } from "vitest";
import {
  bob,
  fixture,
  manager,
  memoryAccess,
  owner,
  resource,
  root,
  selection,
} from "../../test/roles-helpers.js";
import { serialize } from "../rdf.js";
import {
  addGrant,
  readAccessModes,
  readGrants,
  readScopedGrants,
  removeGrant,
  setGrants,
  setScopedGrants,
} from "./index.js";
import { appendAcp } from "./rdf.js";

const carol = "https://carol.example/#me";
const folder = `${root}folder/`;
const ok = { delivered: true, inbox: "https://bob.example/inbox/" };

describe("share notifications", () => {
  it("announces new and changed roles after the writes, once per agent and resource", async () => {
    const mem = memoryAccess("wac");
    mem.attach(resource, await fixture("wac", resource, [manager, selection("viewer")]));
    const order: string[] = [];
    mem.intercept((_url, init) => {
      if (init.method === "PUT") order.push("put");
      return undefined;
    });
    const notifier = vi.fn(async () => {
      order.push("notify");
      return ok;
    });
    const opts = { ...mem.options, webId: owner, notify: true, notifier };
    const result = await setGrants(
      [resource],
      [
        manager,
        selection("editor"),
        selection("viewer", { type: "webid", id: carol }),
        selection("viewer", { type: "public" }),
      ],
      opts,
    );
    expect(order).toEqual(["put", "notify", "notify"]);
    expect(result.notification.delivered).toBe(true);
    expect(result.notification.deliveries?.map((d) => [d.agent, d.role])).toEqual([
      [bob, "editor"],
      [carol, "viewer"],
    ]);
    // An unchanged selection is silent.
    const again = await setGrants(
      [resource],
      [
        manager,
        selection("editor"),
        selection("viewer", { type: "webid", id: carol }),
        selection("viewer", { type: "public" }),
      ],
      opts,
    );
    expect(again.notification).toEqual({ requested: true, delivered: false, deliveries: [] });
  });

  it("does not announce failed URLs and records notifier failures as values", async () => {
    const mem = memoryAccess("wac");
    const failing = `${root}folder/other`;
    mem.attach(resource, await fixture("wac"));
    mem.attach(failing, await fixture("wac", failing));
    mem.intercept((url, init) =>
      init.method === "PUT" && url === `${failing}.acl`
        ? new Response(null, { status: 412 })
        : undefined,
    );
    const notifier = vi
      .fn()
      .mockRejectedValueOnce(new Error("boom"))
      .mockResolvedValue({ delivered: false, inbox: null, reason: "no-inbox" });
    const result = await setGrants([resource, failing], [manager, selection("viewer")], {
      ...mem.options,
      webId: owner,
      notify: true,
      notifier,
    });
    expect(result.applied).toEqual([resource]);
    expect(result.notification.deliveries).toEqual([
      {
        url: resource,
        agent: bob,
        role: "viewer",
        result: { delivered: false, inbox: null, reason: "network" },
      },
    ]);
    expect(result.notification.delivered).toBe(false);
  });

  it("addGrant announces only when it adds or raises a role", async () => {
    const mem = memoryAccess("acp");
    mem.attach(resource, await fixture("acp"));
    const notifier = vi.fn(async () => ok);
    const opts = { ...mem.options, webId: owner, notify: true, notifier };
    const first = await addGrant([resource], selection("viewer"), opts);
    expect(first.notification.deliveries?.map((d) => d.role)).toEqual(["viewer"]);
    const replay = await addGrant([resource], selection("viewer"), opts);
    expect(replay.notification.deliveries).toEqual([]);
    const self = await addGrant([resource], { ...manager }, opts);
    expect(self.notification.deliveries).toEqual([]);
    const silent = await addGrant([resource], selection("editor"), { ...opts, notify: false });
    expect(silent.notification).toEqual({ requested: false, delivered: false });
    expect(notifier).toHaveBeenCalledTimes(1);
  });

  it("notify: true without a notifier is refused before any I/O (review L2)", async () => {
    const mem = memoryAccess("wac");
    mem.attach(resource, await fixture("wac"));
    const opts = { ...mem.options, webId: owner, notify: true, message: "Hello" };
    await expect(
      setGrants([resource], [manager, selection("viewer")], opts),
    ).rejects.toBeInstanceOf(TypeError);
    await expect(addGrant([resource], selection("viewer"), opts)).rejects.toBeInstanceOf(TypeError);
    await expect(removeGrant([resource], selection().agent, opts)).rejects.toBeInstanceOf(
      TypeError,
    );
    await expect(
      setScopedGrants(
        folder,
        { folder: [manager], contents: [manager] },
        { ...opts, kind: "folder" },
      ),
    ).rejects.toBeInstanceOf(TypeError);
    expect(mem.calls).toEqual([]);
  });

  for (const operation of ["setGrants", "addGrant"] as const) {
    it(`${operation} keeps the original notifier, message, principal and role during I/O`, async () => {
      const mem = memoryAccess();
      mem.attach(resource, await fixture("wac"));
      const grant = selection();
      const notifier = vi.fn(async () => ok);
      const replacement = vi.fn(async () => ok);
      const expected = { ...(await readGrants(resource, mem.options)) };
      const options = {
        ...mem.options,
        webId: owner,
        notify: true,
        message: "Original",
        notifier,
        expected,
      };
      mem.intercept(() => {
        options.notifier = replacement;
        options.message = "Changed";
        expected.version = "different" as typeof expected.version;
        Object.assign(grant.agent, { id: carol });
        grant.role = "editor";
      });
      const result =
        operation === "setGrants"
          ? await setGrants([resource], [manager, grant], options)
          : await addGrant([resource], grant, options);
      expect(result.applied).toEqual([resource]);
      expect(notifier).toHaveBeenCalledExactlyOnceWith(
        bob,
        expect.objectContaining({
          actor: owner,
          content: "Original",
          summary: "Shared with you as viewer",
        }),
      );
      expect(replacement).not.toHaveBeenCalled();
      const after = await readGrants(resource, mem.options);
      expect(after.grants).toContainEqual(
        expect.objectContaining({ agent: selection().agent, role: "viewer" }),
      );
    });

    it(`${operation} ignores a late opt-in`, async () => {
      const mem = memoryAccess();
      mem.attach(resource, await fixture("wac"));
      const options = { ...mem.options, webId: owner, notify: false };
      mem.intercept(() => {
        options.notify = true;
      });
      const result =
        operation === "setGrants"
          ? await setGrants([resource], [manager, selection()], options)
          : await addGrant([resource], selection(), options);
      expect(result.applied).toEqual([resource]);
      expect(result.notification).toEqual({ requested: false, delivered: false });
    });
  }

  it("delivers a removal only after the batch, separating a committed write from delivery failure", async () => {
    const mem = memoryAccess();
    const stale = `${folder}stale`;
    for (const url of [resource, stale])
      mem.attach(url, await fixture("wac", url, [manager, selection("editor")]));
    const order: string[] = [];
    mem.intercept((url, init) => {
      if (init.method === "PUT") {
        order.push(url);
        if (url === `${stale}.acl`) return new Response(null, { status: 412 });
      }
    });
    const notifier = vi.fn(async () => {
      order.push("notify");
      throw new Error("offline");
    });
    const options = {
      ...mem.options,
      webId: owner,
      notify: true,
      notifier,
      message: "Project finished",
    };
    const result = await removeGrant([resource, resource, stale], selection().agent, options);
    expect(order).toEqual([`${resource}.acl`, `${stale}.acl`, "notify"]);
    expect(result.applied).toEqual([resource]);
    expect(result.failed).toMatchObject([{ url: stale, error: { code: "conflict" } }]);
    expect(result.notification).toMatchObject({
      requested: true,
      delivered: false,
      deliveries: [
        {
          url: resource,
          agent: bob,
          role: "editor",
          scope: "resource",
          outcome: "removed",
          result: { delivered: false, reason: "network" },
        },
      ],
    });
    expect(notifier).toHaveBeenCalledWith(bob, {
      actor: owner,
      type: "Announce",
      object: resource,
      summary: "Your direct editor role on this resource was removed.",
      content: "Project finished",
    });
    expect((await readGrants(resource, options)).grants).toHaveLength(1);
    expect((await readGrants(stale, options)).grants).toHaveLength(2);
    expect(
      (await removeGrant([resource], selection().agent, options)).notification.deliveries,
    ).toEqual([]);
    expect(notifier).toHaveBeenCalledTimes(1);
  });

  it("reports a folder removal without claiming descendants have lost their own access", async () => {
    const mem = memoryAccess("acp");
    mem.attach(folder, await fixture("acp", folder, [manager, selection()], true));
    const notifier = vi.fn(async () => ok);
    const options = {
      ...mem.options,
      webId: owner,
      kind: "folder" as const,
      notify: true,
      notifier,
    };
    const result = await removeGrant([folder], selection().agent, options);
    expect(result.notification).toMatchObject({
      delivered: true,
      deliveries: [{ scope: "folder-and-contents", outcome: "removed" }],
    });
    expect(notifier).toHaveBeenCalledWith(
      bob,
      expect.objectContaining({
        summary: "Your direct viewer role on this folder and its contents was removed.",
      }),
    );
    expect(mem.writes().map(({ url }) => url)).toEqual([`${folder}.acr`]);
  });

  it("does not invent a removed role when the direct rule only allowed Append", async () => {
    const mem = memoryAccess("acp");
    const dataset = new Store();
    const agent = selection().agent;
    appendAcp(
      dataset,
      resource,
      `${resource}.acr`,
      [
        { agent: manager.agent, modes: new Set(["read", "write", "control"]) },
        { agent, modes: new Set(["append"]) },
      ],
      "css",
    );
    mem.attach(resource, await serialize(dataset));
    const notifier = vi.fn(async () => ok);
    const options = { ...mem.options, webId: owner, notify: true, notifier };
    const rule = { agent, modes: ["append"] };
    expect((await readAccessModes(resource, options)).resource).toContainEqual(rule);
    const result = await removeGrant([resource], agent, options);
    expect(result.applied).toEqual([resource]);
    expect((await readAccessModes(resource, options)).resource).not.toContainEqual(rule);
    expect(result.notification.deliveries).toEqual([]);
    expect(notifier).not.toHaveBeenCalled();
  });

  it("keeps opt-out, non-WebIDs and inherited-only resource refusals silent", async () => {
    const mem = memoryAccess();
    const everyone = selection("viewer", { type: "public" });
    mem.attach(resource, await fixture("wac", resource, [manager, selection(), everyone]));
    const notifier = vi.fn(async () => ok);
    const options = { ...mem.options, webId: owner, notifier };
    const silent = await removeGrant([resource], selection().agent, options);
    expect(silent.notification).toEqual({ requested: false, delivered: false });
    expect(
      (await removeGrant([resource], everyone.agent, { ...options, notify: true })).notification
        .deliveries,
    ).toEqual([]);
    expect(mem.writes()).toHaveLength(2);
    mem.attach(root, await fixture("wac", root, [manager, selection()], true));
    mem.attach(folder);
    const inherited = await removeGrant([folder], selection().agent, { ...options, notify: true });
    expect(inherited.failed).toMatchObject([{ error: { code: "inherited-grant" } }]);
    expect(notifier).not.toHaveBeenCalled();
  });

  for (const model of ["wac", "acp"] as const) {
    it(`${model} reports a scoped downgrade as a change to an existing direct role`, async () => {
      const mem = memoryAccess(model);
      mem.attach(folder, await fixture(model, folder, [manager, selection("manager")], true));
      const notifier = vi.fn(async () => ok);
      const options = {
        ...mem.options,
        kind: "folder" as const,
        webId: owner,
        notify: true,
        notifier,
      };
      const expected = await readScopedGrants(folder, options);
      const result = await setScopedGrants(
        folder,
        { folder: expected.folder, contents: [manager, selection("viewer")] },
        { ...options, expected },
      );
      expect(result.applied).toEqual([folder]);
      expect(result.notification.deliveries).toMatchObject([
        {
          agent: bob,
          scope: "contents",
          outcome: "changed",
          previousRole: "manager",
          role: "viewer",
        },
      ]);
      expect(notifier).toHaveBeenCalledExactlyOnceWith(
        bob,
        expect.objectContaining({
          summary:
            "Shared with you as viewer (direct role on this folder’s contents changed from manager)",
        }),
      );
      const after = await readScopedGrants(folder, options);
      expect(after.folder).toContainEqual(
        expect.objectContaining({ agent: selection().agent, role: "manager" }),
      );
      expect(after.contents).toContainEqual(
        expect.objectContaining({ agent: selection().agent, role: "viewer" }),
      );
    });

    it(`${model} announces only changed scopes, including two different outcomes for one person`, async () => {
      const mem = memoryAccess(model);
      mem.attach(folder, await fixture(model, folder, [manager], true));
      const notifier = vi
        .fn()
        .mockResolvedValueOnce(ok)
        .mockResolvedValueOnce({ delivered: false, inbox: null, reason: "no-inbox" })
        .mockResolvedValue(ok);
      const options = {
        ...mem.options,
        kind: "folder" as const,
        webId: owner,
        notifier,
        notify: true,
        message: "Updated",
      };
      const viewer = [manager, selection()];
      const first = await setScopedGrants(folder, { folder: viewer, contents: [manager] }, options);
      expect(first.notification).toMatchObject({
        delivered: true,
        deliveries: [{ scope: "folder", outcome: "granted", role: "viewer" }],
      });
      expect(notifier).toHaveBeenCalledWith(bob, {
        actor: owner,
        type: "Announce",
        object: folder,
        summary: "Shared with you as viewer (direct role on this folder)",
        content: "Updated",
      });
      const expected = await readScopedGrants(folder, options);
      const next = { folder: [manager], contents: [manager, selection("editor")] };
      const changed = await setScopedGrants(folder, next, { ...options, expected });
      expect(changed.failed).toEqual([]);
      expect(changed.applied).toEqual([folder]);
      expect(changed.notification).toMatchObject({
        delivered: false,
        deliveries: [
          { scope: "folder", outcome: "removed", role: "viewer", result: { reason: "no-inbox" } },
          { scope: "contents", outcome: "granted", role: "editor", result: ok },
        ],
      });
      expect(notifier.mock.calls.slice(1).map(([, activity]) => activity.summary)).toEqual([
        "Your direct viewer role on this folder was removed.",
        "Shared with you as editor (direct role on this folder’s contents)",
      ]);
      const after = await readScopedGrants(folder, options);
      expect(after.folder).toHaveLength(1);
      expect(after.contents).toContainEqual(
        expect.objectContaining({ agent: selection().agent, role: "editor" }),
      );
      const unchanged = await setScopedGrants(folder, next, { ...options, expected: after });
      expect(unchanged.notification.deliveries).toEqual([]);
      const stale = await setScopedGrants(
        folder,
        { folder: viewer, contents: viewer },
        { ...options, expected },
      );
      expect(stale.failed).toMatchObject([{ error: { code: "conflict" } }]);
      const optOut = await setScopedGrants(
        folder,
        { folder: viewer, contents: viewer },
        { ...options, notify: false },
      );
      expect(optOut.notification.requested).toBe(false);
      expect(mem.writes()).toHaveLength(3);
      expect(notifier).toHaveBeenCalledTimes(3);
    });
  }

  it("does not assign a role to partial inherited ACP permissions", async () => {
    const mem = memoryAccess("acp");
    const dataset = new Store();
    appendAcp(
      dataset,
      root,
      `${root}.acr`,
      [{ agent: selection().agent, modes: new Set(["append"]) }],
      "css",
      "only",
    );
    mem.attach(root, await serialize(dataset));
    mem.attach(folder, await fixture("acp", folder, [manager, selection("editor")], true));
    const notifier = vi.fn(async () => ok);
    const options = {
      ...mem.options,
      kind: "folder" as const,
      webId: owner,
      notify: true,
      notifier,
    };
    const result = await setScopedGrants(
      folder,
      {
        folder: [manager],
        contents: [manager, selection("editor")],
      },
      options,
    );
    expect(result.notification.deliveries).toEqual([
      {
        url: folder,
        agent: bob,
        scope: "folder",
        role: "editor",
        outcome: "inherited",
        result: ok,
      },
    ]);
    expect(notifier).toHaveBeenCalledWith(
      bob,
      expect.objectContaining({
        summary:
          "Your direct editor role on this folder was removed. You still have inherited access.",
      }),
    );
    expect((await readAccessModes(folder, options)).resource).toContainEqual({
      agent: selection().agent,
      modes: ["append"],
    });
  });

  it("pins the validated selection, notifier and baseline before reading a folder", async () => {
    const mem = memoryAccess();
    mem.attach(folder, await fixture("wac", folder, [manager], true));
    const notifier = vi.fn(async () => ok);
    const options = {
      ...mem.options,
      kind: "folder" as const,
      webId: owner,
      notify: true,
      notifier,
    };
    const expected = await readScopedGrants(folder, options);
    const recipient = selection();
    const selected = { folder: [manager, recipient], contents: [manager] };
    const edit = { ...options, expected: { ...expected } };
    mem.intercept(() => {
      edit.notifier = vi.fn();
      edit.expected.version = "different" as typeof expected.version;
      Object.assign(recipient.agent, { id: carol });
      selected.contents.push(selection("editor"));
    });
    const result = await setScopedGrants(folder, selected, edit);
    expect(result.failed).toEqual([]);
    expect(notifier).toHaveBeenCalledExactlyOnceWith(
      bob,
      expect.objectContaining({ object: folder }),
    );
    const after = await readScopedGrants(folder, options);
    expect(after.contents).toHaveLength(1);
    expect(after.folder).toContainEqual(expect.objectContaining({ agent: selection().agent }));
  });

  it("ignores a late opt-in and sends nothing on a scoped conditional write conflict", async () => {
    const mem = memoryAccess();
    mem.attach(folder, await fixture("wac", folder, [manager], true));
    const notifier = vi.fn(async () => ok);
    const options = {
      ...mem.options,
      kind: "folder" as const,
      webId: owner,
      notify: false,
      notifier,
    };
    mem.intercept((_url, init) => {
      options.notify = true;
      if (init.method === "PUT" && mem.writes().length === 2)
        return new Response(null, { status: 412 });
    });
    const silent = await setScopedGrants(
      folder,
      { folder: [manager, selection()], contents: [manager] },
      options,
    );
    expect(silent.applied).toEqual([folder]);
    expect(silent.notification.requested).toBe(false);
    const stale = await setScopedGrants(
      folder,
      { folder: [manager], contents: [manager] },
      options,
    );
    expect(stale.failed).toMatchObject([{ error: { code: "conflict" } }]);
    expect(stale.notification.deliveries).toEqual([]);
    expect(notifier).not.toHaveBeenCalled();
  });

  it("reports the actual remaining ACP role, leaving the other scope and inherited rows silent", async () => {
    const mem = memoryAccess("acp");
    mem.attach(
      root,
      await fixture(
        "acp",
        root,
        [manager, selection(), selection("editor", { type: "webid", id: carol })],
        true,
      ),
    );
    mem.attach(folder, await fixture("acp", folder, [manager, selection("editor")], true));
    const notifier = vi.fn(async () => ok);
    const options = {
      ...mem.options,
      kind: "folder" as const,
      webId: owner,
      notify: true,
      notifier,
    };
    const expected = await readScopedGrants(folder, options);
    expect(expected.contents).toContainEqual({
      ...selection("editor"),
      inherited: true,
      source: `${root}.acr`,
    });
    const result = await setScopedGrants(
      folder,
      {
        folder: expected.folder,
        contents: expected.contents.filter((g) => g.agent.type !== "webid" || g.agent.id !== bob),
      },
      { ...options, expected },
    );
    expect(result.notification.deliveries).toEqual([
      {
        url: folder,
        agent: bob,
        scope: "contents",
        role: "editor",
        outcome: "inherited",
        inheritedRole: "viewer",
        result: ok,
      },
    ]);
    expect(notifier).toHaveBeenCalledWith(
      bob,
      expect.objectContaining({
        summary:
          "Your direct editor role on this folder’s contents was removed. You still inherit the viewer role.",
      }),
    );
    expect((await readScopedGrants(folder, options)).contents).toContainEqual({
      ...selection(),
      inherited: true,
      source: `${root}.acr`,
    });
    expect(mem.writes().map(({ url }) => url)).toEqual([`${folder}.acr`]);
  });
});
