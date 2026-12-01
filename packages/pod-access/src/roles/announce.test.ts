// AUTHORED-BY Claude Fable 5.2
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
import type { Notify } from "../notify.js";
import { addGrant, removeGrant, setGrants } from "./index.js";

const carol = "https://carol.example/#me";
const inbox = "https://bob.example/inbox/";
const delivered: Notify = async () => ({ delivered: true, inbox });

for (const model of ["wac", "acp"] as const)
  describe(`${model} share announcements`, () => {
    it("announces each new or changed WebID role once access is written, and stays silent otherwise", async () => {
      const mem = memoryAccess(model);
      mem.attach(resource, await fixture(model));
      const order: string[] = [];
      mem.intercept((_url, init) => {
        if (init.method === "PUT") order.push("write");
        return undefined;
      });
      const notifier = vi.fn<Notify>(async (agent, activity) => {
        order.push(`notify ${activity.summary}`);
        return { delivered: true, inbox: `${agent}inbox` };
      });
      const opts = { ...mem.options, webId: owner, notify: true, message: "Welcome", notifier };
      const everyone = selection("viewer", { type: "public" });
      const first = await setGrants([resource], [manager, selection("editor"), everyone], opts);
      expect(first).toEqual({
        applied: [resource],
        failed: [],
        notification: {
          requested: true,
          message: "Welcome",
          delivered: true,
          deliveries: [
            { url: resource, agent: bob, role: "editor", delivered: true, inbox: `${bob}inbox` },
          ],
        },
      });
      expect(notifier).toHaveBeenCalledExactlyOnceWith(bob, {
        type: "Announce",
        object: resource,
        summary: "Shared with you as editor",
        actor: owner,
        content: "Welcome",
      });
      expect(order).toEqual(["write", "notify Shared with you as editor"]);
      // Unchanged selection: no write, no announcement.
      const again = await setGrants([resource], [manager, selection("editor"), everyone], opts);
      expect(again.notification).toMatchObject({ delivered: false, deliveries: [] });
      // A changed role is announced; a removal is not.
      const { message: _message, ...quiet } = opts;
      const changed = await setGrants([resource], [manager, selection("viewer")], quiet);
      expect(changed.notification.deliveries.map((d) => [d.agent, d.role])).toEqual([
        [bob, "viewer"],
      ]);
      expect(notifier).toHaveBeenLastCalledWith(bob, {
        type: "Announce",
        object: resource,
        summary: "Shared with you as viewer",
        actor: owner,
      });
      // A commenter without a comments container has a viewer's modes: nothing new to announce.
      const same = await setGrants([resource], [manager, selection("commenter")], quiet);
      expect(same.notification.deliveries).toEqual([]);
      expect((await setGrants([resource], [manager], quiet)).notification.deliveries).toEqual([]);
      expect(notifier).toHaveBeenCalledTimes(2);
      // Without notify nothing is sent.
      const silent = await setGrants([resource], [manager, selection()], {
        ...quiet,
        notify: false,
      });
      expect(silent.notification).toEqual({ requested: false, delivered: false, deliveries: [] });
      expect(notifier).toHaveBeenCalledTimes(2);
    });

    it("reports refused, failed and throwing deliveries without failing or undoing the share", async () => {
      const mem = memoryAccess(model);
      mem.attach(resource, await fixture(model));
      const notifier = vi
        .fn<Notify>()
        .mockResolvedValueOnce({ delivered: false, inbox: null, reason: "no-inbox" })
        .mockRejectedValueOnce(new Error("boom"))
        .mockImplementation(delivered);
      const opts = { ...mem.options, webId: owner, notify: true, notifier };
      const dave = "https://dave.example/#me";
      const result = await setGrants(
        [resource],
        [
          manager,
          selection(),
          selection("editor", { type: "webid", id: carol }),
          selection("viewer", { type: "webid", id: dave }),
        ],
        opts,
      );
      expect(result.applied).toEqual([resource]);
      expect(result.notification).toEqual({
        requested: true,
        delivered: false,
        deliveries: [
          {
            url: resource,
            agent: bob,
            role: "viewer",
            delivered: false,
            inbox: null,
            reason: "no-inbox",
          },
          {
            url: resource,
            agent: carol,
            role: "editor",
            delivered: false,
            inbox: null,
            reason: "network",
          },
          { url: resource, agent: dave, role: "viewer", delivered: true, inbox },
        ],
      });
      expect(mem.writes()).toHaveLength(1);
    });

    it("announces only resources whose access was applied", async () => {
      const mem = memoryAccess(model);
      const second = `${root}folder/second`;
      mem.attach(resource, await fixture(model));
      mem.attach(second, await fixture(model, second));
      const suffix = model === "wac" ? ".acl" : ".acr";
      mem.intercept((url, init) =>
        init.method === "PUT" && url === second + suffix
          ? new Response(null, { status: 412 })
          : undefined,
      );
      const notifier = vi.fn<Notify>(delivered);
      const result = await setGrants([resource, second], [manager, selection()], {
        ...mem.options,
        webId: owner,
        notify: true,
        notifier,
      });
      expect(result.applied).toEqual([resource]);
      expect(result.failed.map((failure) => failure.url)).toEqual([second]);
      expect(result.notification.deliveries.map((d) => d.url)).toEqual([resource]);
      expect(result.notification.delivered).toBe(true);
    });

    it("uses the session fetch when no notifier is supplied, and never throws for a refused target", async () => {
      const mem = memoryAccess(model);
      mem.attach(resource, await fixture(model));
      const result = await setGrants([resource], [manager, selection()], {
        ...mem.options,
        webId: owner,
        notify: true,
      });
      expect(result.applied).toEqual([resource]);
      expect(result.notification.requested).toBe(true);
      expect(result.notification.delivered).toBe(false);
      expect(result.notification.deliveries).toEqual([
        {
          url: resource,
          agent: bob,
          role: "viewer",
          delivered: false,
          inbox: null,
          reason: expect.any(String),
        },
      ]);
      // No profile or inbox outside the pod was contacted with the session fetch.
      expect(mem.calls.every((call) => call.url.startsWith(root))).toBe(true);
    });

    it("announces a single-agent grant when it writes, not on replays or removals", async () => {
      const mem = memoryAccess(model);
      mem.attach(resource, await fixture(model));
      const notifier = vi.fn<Notify>(delivered);
      const opts = { ...mem.options, webId: owner, notify: true, notifier };
      const added = await addGrant([resource], selection("editor"), opts);
      expect(added.notification.deliveries).toEqual([
        { url: resource, agent: bob, role: "editor", delivered: true, inbox },
      ]);
      expect((await addGrant([resource], selection(), opts)).notification.deliveries).toEqual([]);
      const open = await addGrant([resource], selection("viewer", { type: "public" }), opts);
      expect(open.applied).toEqual([resource]);
      expect(open.notification.deliveries).toEqual([]);
      const removed = await removeGrant([resource], { type: "webid", id: bob }, opts);
      expect(removed.notification).toEqual({ requested: true, delivered: false, deliveries: [] });
      expect(notifier).toHaveBeenCalledTimes(1);
    });

    it("announces a viewer who becomes a commenter through the comments container", async () => {
      const mem = memoryAccess(model);
      const comments = `${root}folder/comments/`;
      mem.attach(resource, await fixture(model, resource, [manager, selection()]));
      mem.attach(comments, await fixture(model, comments));
      const notifier = vi.fn<Notify>(delivered);
      const opts = {
        ...mem.options,
        webId: owner,
        notify: true,
        notifier,
        kind: "document" as const,
        commentsContainer: comments,
      };
      const result = await setGrants([resource], [manager, selection("commenter")], opts);
      expect(result.failed).toEqual([]);
      expect(result.notification.deliveries.map((d) => d.role)).toEqual(["commenter"]);
      expect(
        (await setGrants([resource], [manager, selection("commenter")], opts)).notification
          .deliveries,
      ).toEqual([]);
    });
  });
