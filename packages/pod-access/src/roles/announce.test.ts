// AUTHORED-BY Claude Opus 5.5
// SDK-APP-07 delivery from setGrants/addGrant({ notify }): after the writes, applied URLs only,
// changed WebID roles only, never the actor, failures as values.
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
import { addGrant, setGrants } from "./index.js";

const carol = "https://carol.example/#me";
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

  it("the default notifier uses the injected fetch and never throws", async () => {
    const mem = memoryAccess("wac");
    mem.attach(resource, await fixture("wac"));
    const result = await setGrants([resource], [manager, selection("viewer")], {
      ...mem.options,
      webId: owner,
      notify: true,
      message: "Hello",
    });
    expect(result.applied).toEqual([resource]);
    expect(result.notification).toMatchObject({
      requested: true,
      message: "Hello",
      delivered: false,
      deliveries: [{ url: resource, agent: bob, role: "viewer", result: { delivered: false } }],
    });
  });
});
