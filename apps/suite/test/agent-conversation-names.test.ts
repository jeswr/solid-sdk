// AUTHORED-BY Claude Opus 5.6
import { afterEach, describe, expect, it, vi } from "vitest";
import { createAgentClient } from "../src/apps/agent/lib/client";
import {
  appendOwnerTurn,
  knownThread,
  newConversation,
  readConversationList,
  readThread,
} from "../src/apps/agent/lib/conversation";
import {
  deleteConversation,
  hasWords,
  hitIn,
  keptTurns,
  NAME_LIMIT,
  readAllTurns,
  renameConversation,
  snippet,
} from "../src/apps/agent/lib/conversation-names";
import { loadedRecords } from "../src/apps/agent/lib/readers";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/seed";

const BASE = `${DEMO_ROOT}agent/`;
const at = (slug: string) => `${BASE}conversations/${slug}/`;
type Fetch = typeof globalThis.fetch;
/** A pod with two conversations, and a client whose requests `through` can watch or answer. */
async function agentPod(
  through: (method: string, url: string) => Response | undefined = () => undefined,
) {
  const pod = createDemoPod({ root: DEMO_ROOT });
  const fetch: Fetch = async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    return through(init?.method ?? "GET", url) ?? pod.fetch(input, init);
  };
  const client = createAgentClient({ fetch, storage: DEMO_ROOT, workspace: BASE });
  for (const [slug, ...texts] of [
    ["garden", "Plan the garden", "And the greenhouse?"],
    ["trip", "Where do we stay in Lisbon?"],
  ]) {
    await newConversation(client, slug);
    for (const text of texts) await appendOwnerTurn(client, slug as string, DEMO_WEBID, text);
  }
  const titles = async () =>
    Object.fromEntries(
      loadedRecords(await readConversationList(client)).map(({ id, title }) => [id, title]),
    );
  return { client, titles, fetch };
}
afterEach(() => vi.restoreAllMocks());

describe("naming a conversation", () => {
  it("uses the owner's name until it is taken away again, and leaves the others alone", async () => {
    const { client, titles } = await agentPod();
    await renameConversation(client, at("trip"), "");
    await renameConversation(client, at("garden"), "  Spring\n plans ");
    await renameConversation(client, at("trip"), "x".repeat(NAME_LIMIT + 9));
    expect(await titles()).toEqual({
      [at("garden")]: "Spring plans",
      [at("trip")]: "x".repeat(NAME_LIMIT),
    });
    await renameConversation(client, at("garden"), " ");
    expect((await titles())[at("garden")]).toBe("Plan the garden");
    // The folder itself holds only numbered messages, as the agent expects.
    expect(await appendOwnerTurn(client, "garden", DEMO_WEBID, "One more")).toMatchObject({
      id: `${at("garden")}2.ttl`,
    });
  });
  it("keeps a name that another device gave at the same time", async () => {
    let other: (() => Promise<void>) | undefined;
    const { client, titles } = await agentPod();
    const { create, replace } = client;
    const first = async () => {
      const once = other;
      other = undefined;
      await once?.();
    };
    client.create = async (...args) => {
      await first();
      return create(...args);
    };
    client.replace = async (...args) => {
      await first();
      return replace(...args);
    };
    other = () => renameConversation(client, at("trip"), "Portugal");
    await renameConversation(client, at("garden"), "Spring plans");
    other = () => renameConversation(client, at("trip"), "Lisbon");
    await renameConversation(client, at("garden"), "Summer plans");
    expect(await titles()).toEqual({ [at("garden")]: "Summer plans", [at("trip")]: "Lisbon" });
  });
  it("gives up when it never gets a turn, and says so when the pod refuses", async () => {
    let status = 412;
    const { client } = await agentPod((method, url) =>
      method === "PUT" && url.endsWith("names.ttl") ? new Response(null, { status }) : undefined,
    );
    await expect(renameConversation(client, at("garden"), "Spring")).rejects.toThrow("changed");
    status = 403;
    await expect(renameConversation(client, at("garden"), "Spring")).rejects.toThrow("403");
  });
  it("never overwrites names on a server that doesn't say which version it read", async () => {
    const { client, titles } = await agentPod();
    await renameConversation(client, at("garden"), "Spring plans");
    const { graph } = client;
    client.graph = async (url) => ({ ...(await graph(url)), etag: null });
    await expect(renameConversation(client, at("garden"), "Lost")).rejects.toThrow("validator");
    expect((await titles())[at("garden")]).toBe("Spring plans");
  });
  it("shows first messages while the names can't be read", async () => {
    let broken = false;
    const { client, titles } = await agentPod((_, url) =>
      broken && url.endsWith("names.ttl") ? new Response(null, { status: 500 }) : undefined,
    );
    await renameConversation(client, at("garden"), "Spring plans");
    broken = true;
    expect((await titles())[at("garden")]).toBe("Plan the garden");
  });
});

describe("deleting a conversation", () => {
  it("deletes its messages, the newest last, then the folder and its name", async () => {
    const deleted: string[] = [];
    const { client, titles } = await agentPod((method, url) => {
      if (method === "DELETE") deleted.push(url);
      return undefined;
    });
    await renameConversation(client, at("garden"), "Spring plans");
    await deleteConversation(client, at("garden"));
    expect(deleted).toEqual([`${at("garden")}0.ttl`, `${at("garden")}1.ttl`, at("garden")]);
    expect(await titles()).toEqual({ [at("trip")]: "Where do we stay in Lisbon?" });
    expect(knownThread(client, "garden")).toEqual([]);
    expect(await readThread(client, "garden")).toHaveLength(0);
    // Deleting it again is no error, and an old name never comes back with a new one there.
    await deleteConversation(client, at("garden"));
    await newConversation(client, "garden");
    await appendOwnerTurn(client, "garden", DEMO_WEBID, "Something else");
    expect((await titles())[at("garden")]).toBe("Something else");
  });
  it("takes a message that arrives meanwhile with it", async () => {
    let late: (() => Promise<unknown>) | undefined;
    const { client, titles } = await agentPod();
    const { discard } = client;
    client.discard = async (url) => {
      if (url === at("garden") && late) {
        await late();
        late = undefined;
      }
      await discard(url);
    };
    late = () => appendOwnerTurn(client, "garden", DEMO_WEBID, "Wait");
    await deleteConversation(client, at("garden"));
    expect(Object.keys(await titles())).toEqual([at("trip")]);
  });
  it("is not brought back by a message that was still on its way", async () => {
    const { client, titles } = await agentPod();
    await deleteConversation(client, at("garden"));
    await expect(
      appendOwnerTurn(client, "garden", DEMO_WEBID, "Late", undefined, [], { existing: true }),
    ).rejects.toThrow("deleted");
    expect(Object.keys(await titles())).toEqual([at("trip")]);
  });
  it("says so when the pod refuses, and what is left is still a conversation", async () => {
    let refuse = "1.ttl";
    const { client, titles } = await agentPod((method, url) =>
      method === "DELETE" && url.endsWith(refuse) ? new Response(null, { status: 403 }) : undefined,
    );
    await expect(deleteConversation(client, at("garden"))).rejects.toThrow("403");
    expect((await titles())[at("garden")]).toBe("And the greenhouse?");
    refuse = "/garden/";
    await expect(deleteConversation(client, at("garden"))).rejects.toThrow("403");
  });
  it("counts as done when only its name can't be taken out of the file", async () => {
    let refuse = false;
    const { client, titles } = await agentPod((method, url) =>
      refuse && method === "PUT" && url.endsWith("names.ttl")
        ? new Response(null, { status: 500 })
        : undefined,
    );
    await renameConversation(client, at("garden"), "Spring plans");
    refuse = true;
    await deleteConversation(client, at("garden"));
    expect(Object.keys(await titles())).toEqual([at("trip")]);
  });
});

describe("finding a conversation", () => {
  it("looks for every word, whatever its capitals and accents", () => {
    expect(hasWords("Café in São Jorge", "sao  CAFE")).toBe(true);
    expect(hasWords("Café in São Jorge", "cafe porto")).toBe(false);
  });
  it("shows the part of a message that has the words, on one line", () => {
    expect(snippet("Short\nand  sweet", "sweet")).toBe("Short and sweet");
    expect(snippet(`${"cafe\u0301 ".repeat(20)}ferry`, "ferry")).toMatch(/^….*ferry$/);
    const long = snippet(`${"é ".repeat(60)}the ferry leaves at nine ${"on ".repeat(99)}`, "Ferry");
    expect(long).toMatch(/^…[é ]+the ferry leaves at nine/);
    expect([...long].length).toBeLessThan(170);
  });
  it("finds a title, and else the newest message that has the words", async () => {
    const { client } = await agentPod();
    const rows = loadedRecords(await readConversationList(client));
    const { turns: all, complete } = await readAllTurns(
      client,
      rows.map(({ id }) => id),
      "now",
    );
    expect(complete).toBe(true);
    // Kept for the next look, until there is something newer.
    expect((await readAllTurns(client, [], "now")).turns).toBe(all);
    expect(keptTurns(client)?.turns).toBe(all);
    expect((await readAllTurns(client, [], "later")).turns.size).toBe(0);
    const hits = (query: string) =>
      rows.flatMap((row) => {
        const hit = hitIn(row, all.get(row.id) ?? [], query);
        return hit ? [[row.id, hit.turn?.id]] : [];
      });
    expect(hits("lisbon")).toEqual([[at("trip"), undefined]]);
    expect(hits("greenhouse")).toEqual([[at("garden"), `${at("garden")}1.ttl`]]);
    expect(hits("submarine")).toEqual([]);
  });
  it("says when it could not look everywhere", async () => {
    let broken = "/garden/0.ttl";
    const { fetch } = await agentPod();
    // Another client, which has read no message yet.
    const reader = createAgentClient({
      fetch: async (input, init) =>
        String(input).endsWith(broken) ? new Response(null, { status: 500 }) : fetch(input, init),
      storage: DEMO_ROOT,
      workspace: BASE,
    });
    const search = async () => {
      const { turns, complete } = await readAllTurns(reader, [at("garden"), at("trip")], "now");
      return [turns.get(at("garden"))?.length, turns.get(at("trip"))?.length, complete];
    };
    expect(await search()).toEqual([1, 1, false]);
    broken = "/garden/";
    expect(await search()).toEqual([undefined, 1, false]);
    broken = "nothing";
    expect(await search()).toEqual([2, 1, true]);
  });
});
