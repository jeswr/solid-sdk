// AUTHORED-BY Claude Opus 5.6
import { MAX_REPEATS } from "@jeswr/agent-model";
import { describe, expect, it } from "vitest";
import { type AgentClient, createAgentClient } from "../src/apps/agent/lib/client";
import { appendOwnerTurn, newConversation } from "../src/apps/agent/lib/conversation";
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

describe("keeping what repeats", () => {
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
  it("takes no more than the agent reads", async () => {
    const client = await agentPod();
    for (let n = 0; n < MAX_REPEATS; n++) await saveRepeat(client, repeat(`c${n}`));
    await expect(saveRepeat(client, repeat("one-more"))).rejects.toThrow(TooManyRepeats);
    await saveRepeat(client, repeat("c3", { time: "07:00" }));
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
