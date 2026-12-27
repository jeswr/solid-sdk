// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { digestOf, MAX_REPEATS } from "@jeswr/agent-model";
import { describe, expect, it } from "vitest";
import { type AgentClient, createAgentClient } from "../src/apps/agent/lib/client";
import { appendOwnerTurn, newConversation, readThread } from "../src/apps/agent/lib/conversation";
import { deleteConversation } from "../src/apps/agent/lib/conversation-names";
import {
  canRepeat,
  daysInWords,
  type Repeat,
  readRepeats,
  saveRepeat,
  stopRepeat,
  TooManyRepeats,
  timeInWords,
  WEEKDAYS,
  WORKDAYS,
} from "../src/apps/agent/lib/repeats";
import { keepConversation, restoreConversation } from "../src/apps/agent/lib/restore-conversation";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/seed";

const BASE = `${DEMO_ROOT}agent/`;
const repeat = (slug: string, change: Partial<Repeat> = {}): Repeat => ({
  conversation: `${BASE}conversations/${slug}/`,
  question: `${BASE}conversations/${slug}/0.ttl`,
  owner: DEMO_WEBID,
  days: WORKDAYS,
  time: "08:00",
  timeZone: "Europe/London",
  since: "2026-12-01T10:00:00.000Z",
  ...change,
});
type Through = (method: string, url: string) => Response | undefined;
async function agentPod(through: Through = () => undefined): Promise<AgentClient> {
  const pod = createDemoPod({ root: DEMO_ROOT });
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    return through(init?.method ?? "GET", url) ?? pod.fetch(input, init);
  };
  const client = createAgentClient({ fetch, storage: DEMO_ROOT, workspace: BASE });
  await newConversation(client, "garden");
  await appendOwnerTurn(client, "garden", DEMO_WEBID, "What is on today?");
  return client;
}
async function fill(client: AgentClient, count: number) {
  for (let n = 0; n < count; n++) {
    const slug = `c${n}`;
    await newConversation(client, slug);
    await appendOwnerTurn(client, slug, DEMO_WEBID, "What is on today?");
    await saveRepeat(client, repeat(slug));
  }
}

describe("keeping what repeats", () => {
  it("binds a choice to the exact question shown and protects newer choices", async () => {
    const client = await agentPod();
    const next = repeat("garden");
    const { record: shown } = await client.read(next.question, "conversation-turn");
    const choice = { shown, previous: undefined };
    for (const changed of [
      { text: "Other words" },
      { attributedTo: "https://elsewhere.example/#me" },
      { conversation: repeat("trip").conversation },
      { id: repeat("trip").question },
      { role: "agent" as const },
    ]) {
      await expect(
        saveRepeat(client, next, { ...choice, shown: { ...shown, ...changed } }),
      ).rejects.toThrow();
    }
    expect(await readRepeats(client)).toEqual([]);
    await saveRepeat(client, next, choice);
    const previous = { ...next, questionDigest: digestOf(shown) };
    expect(await readRepeats(client)).toEqual([previous]);
    const changed = { ...next, time: "09:00" };
    await expect(saveRepeat(client, changed, choice)).rejects.toThrow();
    await saveRepeat(client, changed, { ...choice, previous });
    await expect(stopRepeat(client, next.conversation, previous)).rejects.toThrow();
    await saveRepeat(client, next, "restore");
    expect(await readRepeats(client)).toEqual([{ ...previous, time: "09:00" }]);
  });
  it("checks the chosen words again after a write conflict", async () => {
    let reading = false;
    const client = await agentPod((method, url) => {
      if (url.endsWith("repeats.ttl") && method === "PUT") {
        reading = true;
        return new Response(null, { status: 412 });
      }
      if (reading && url.endsWith("/0.ttl")) return new Response(null, { status: 410 });
      return undefined;
    });
    const next = repeat("garden");
    const { record: shown } = await client.read(next.question, "conversation-turn");
    await expect(saveRepeat(client, next, { shown, previous: undefined })).rejects.toThrow(/410/);
    expect(await readRepeats(client)).toEqual([]);
  });
  it("saves, changes and stops one, and leaves the others alone", async () => {
    const client = await agentPod();
    expect(await readRepeats(client)).toEqual([]);
    await stopRepeat(client, repeat("garden").conversation);
    await saveRepeat(client, repeat("garden"));
    await saveRepeat(client, repeat("trip", { since: "2026-12-02T10:00:00.000Z" }));
    await saveRepeat(client, repeat("garden", { time: "09:30" }));
    expect(await readRepeats(client)).toEqual([
      repeat("garden", { time: "09:30" }),
      repeat("trip", { since: "2026-12-02T10:00:00.000Z" }),
    ]);
    await stopRepeat(client, repeat("trip").conversation);
    expect(await readRepeats(client)).toHaveLength(1);
  });
  it("tries again when another tab was first, and says so when it keeps losing", async () => {
    let refuse = 1;
    const client = await agentPod((method, url) =>
      method === "PUT" && url.endsWith("repeats.ttl") && refuse-- > 0
        ? new Response(null, { status: 412 })
        : undefined,
    );
    await saveRepeat(client, repeat("garden"));
    expect(await readRepeats(client)).toHaveLength(1);
    refuse = 9;
    await expect(saveRepeat(client, repeat("trip"))).rejects.toThrow();
    const broken = await agentPod((method, url) =>
      method === "PUT" && url.endsWith("repeats.ttl")
        ? new Response(null, { status: 500 })
        : undefined,
    );
    await expect(saveRepeat(broken, repeat("garden"))).rejects.toThrow();
  });
  it("changes nothing when the pod gives no version to hold it to", async () => {
    const client = await agentPod();
    await saveRepeat(client, repeat("garden"));
    const { graph } = client;
    client.graph = async (url) => ({ ...(await graph(url)), etag: null });
    await expect(saveRepeat(client, repeat("trip"))).rejects.toThrow("validator");
    client.graph = graph;
    expect(await readRepeats(client)).toEqual([repeat("garden")]);
  });
  it("says that a question couldn't be set to repeat again", async () => {
    let refuse = false;
    const client = await agentPod((method, url) =>
      refuse && method === "PUT" && url.endsWith("repeats.ttl")
        ? new Response(null, { status: 500 })
        : undefined,
    );
    const { conversation } = repeat("garden");
    await saveRepeat(client, repeat("garden"));
    const kept = await keepConversation(client, conversation);
    if (!kept) throw new Error("It wasn't kept");
    await deleteConversation(client, conversation, undefined, kept);
    refuse = true;
    await expect(restoreConversation(client, kept)).rejects.toThrow("500");
    refuse = false;
    await restoreConversation(client, kept);
    expect(await readRepeats(client)).toEqual([repeat("garden")]);
  });
  it("takes no more than the agent reads", async () => {
    const client = await agentPod();
    for (let n = 0; n < MAX_REPEATS; n++) await saveRepeat(client, repeat(`c${n}`));
    await expect(saveRepeat(client, repeat("one-more"))).rejects.toThrow(TooManyRepeats);
    await saveRepeat(client, repeat("c3", { time: "07:00" }));
  });
  it("makes room for a live question when a deletion left a schedule behind", async () => {
    let failed = false;
    const client = await agentPod((method, url) =>
      failed && method === "PUT" && url.endsWith("repeats.ttl")
        ? new Response(null, { status: 500 })
        : undefined,
    );
    await fill(client, MAX_REPEATS);
    failed = true;
    await deleteConversation(client, repeat("c4").conversation);
    failed = false;
    expect(await readRepeats(client)).toHaveLength(MAX_REPEATS);
    await saveRepeat(client, repeat("garden"));
    const choices = await readRepeats(client);
    expect(choices).toHaveLength(MAX_REPEATS);
    expect(choices).not.toContainEqual(repeat("c4"));
    expect(choices).toContainEqual(repeat("garden"));
    expect(choices).toContainEqual(repeat("c5"));
  });
  it("keeps unreadable schedules, other owners' schedules and unlisted conversations", async () => {
    const client = await agentPod((_, url) =>
      url === repeat("unknown").conversation ? new Response(null, { status: 403 }) : undefined,
    );
    await fill(client, MAX_REPEATS - 2);
    await saveRepeat(client, repeat("unknown"));
    await saveRepeat(client, repeat("away", { owner: "https://another.example/#me" }));
    const before = await readRepeats(client);
    const list = client.list;
    client.list = async (folder) =>
      (await list(folder)).filter(({ url }) => url !== repeat("c1").conversation);
    await expect(saveRepeat(client, repeat("garden"))).rejects.toThrow(TooManyRepeats);
    expect(await readRepeats(client)).toEqual(before);
  });
  it("brings messages back even when another question took the last repeat slot", async () => {
    const client = await agentPod();
    const { conversation } = repeat("garden");
    await saveRepeat(client, repeat("garden"));
    const kept = await keepConversation(client, conversation);
    if (!kept) throw new Error("It wasn't kept");
    await deleteConversation(client, conversation);
    await fill(client, MAX_REPEATS);
    await expect(restoreConversation(client, kept)).resolves.toBe("repeat-limit");
    expect(await readThread(client, "garden")).toHaveLength(1);
    expect(await readRepeats(client)).toHaveLength(MAX_REPEATS);
    expect(await readRepeats(client)).not.toContainEqual(repeat("garden"));
  });
  it("never restores a repeat over a newer choice or a different question at the same address", async () => {
    const client = await agentPod();
    const { conversation } = repeat("garden");
    await saveRepeat(client, repeat("garden"));
    const kept = await keepConversation(client, conversation);
    if (!kept) throw new Error("It wasn't kept");
    const newer = repeat("garden", { time: "17:00" });
    await saveRepeat(client, newer);
    await restoreConversation(client, kept);
    expect(await readRepeats(client)).toEqual([newer]);
    await deleteConversation(client, conversation);
    await newConversation(client, "garden");
    await appendOwnerTurn(client, "garden", DEMO_WEBID, "Completely different");
    await expect(restoreConversation(client, kept)).rejects.toThrow();
    expect(await readRepeats(client)).toEqual([]);
  });
  it("goes with its conversation, and comes back with it", async () => {
    const client = await agentPod();
    const { conversation } = repeat("garden");
    await saveRepeat(client, repeat("garden"));
    const kept = await keepConversation(client, conversation);
    await deleteConversation(client, conversation);
    expect(await readRepeats(client)).toEqual([]);
    if (!kept) throw new Error("It wasn't kept");
    await restoreConversation(client, kept);
    expect(await readRepeats(client)).toEqual([repeat("garden")]);
  });
  it.each([
    "stopped",
    "changed",
  ])("Undo respects a repeat %s elsewhere during deletion", async (other) => {
    const client = await agentPod();
    const chosen = repeat("garden");
    const { conversation } = chosen;
    await saveRepeat(client, chosen);
    const kept = await keepConversation(client, conversation);
    if (!kept) throw new Error("It wasn't kept");
    const later = { ...chosen, time: "12:34" };
    if (other === "stopped") {
      await stopRepeat(client, conversation, chosen);
      // A stale Stop cannot offer to turn it back on.
      await expect(stopRepeat(client, conversation, chosen)).rejects.toThrow();
    } else {
      await saveRepeat(client, later);
    }
    await deleteConversation(client, conversation, undefined, kept);
    await restoreConversation(client, kept);
    expect(await readRepeats(client)).toEqual(other === "stopped" ? [] : [later]);
  });
});

describe("in words", () => {
  it("names the days", () => {
    expect(daysInWords(WEEKDAYS)).toBe("every day");
    expect(daysInWords(WORKDAYS)).toBe("every weekday");
    expect(daysInWords(["Monday", "Friday"])).toBe("every Monday and Friday");
    expect(daysInWords([...WORKDAYS.slice(1), "Sunday"])).toContain("and Sunday");
  });
  it("says where the time is, unless that is here", () => {
    expect(timeInWords(repeat("garden"), "Europe/London")).toBe("08:00");
    expect(timeInWords(repeat("garden", { timeZone: "America/New_York" }), "Europe/London")).toBe(
      "08:00 (New York time)",
    );
  });
  it("is offered on questions only", () => {
    const turn = {
      type: "conversation-turn" as const,
      id: repeat("garden").question,
      conversation: repeat("garden").conversation,
      attributedTo: DEMO_WEBID,
      role: "owner" as const,
      text: "What is on today?",
      createdAt: "2026-12-01T10:00:00.000Z",
      refersToProposal: [],
    };
    expect(canRepeat(turn)).toBe(true);
    expect(canRepeat({ ...turn, role: "agent" })).toBe(false);
    expect(canRepeat({ ...turn, text: " " })).toBe(false);
    expect(canRepeat({ ...turn, text: "/remember my size" })).toBe(false);
  });
});
