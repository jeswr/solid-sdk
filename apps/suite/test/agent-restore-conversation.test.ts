// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import "./drive-ui-dom";

import type { ConversationTurn } from "@jeswr/agent-model";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type DraftFile, readFile } from "../src/apps/agent/lib/attachments";
import {
  bringBackChatWork,
  chatWork,
  dropChatWork,
  type PendingTurn,
} from "../src/apps/agent/lib/chat-work";
import { type AgentClient, createAgentClient } from "../src/apps/agent/lib/client";
import {
  appendOwnerTurn,
  newConversation,
  readConversationList,
  readThread,
} from "../src/apps/agent/lib/conversation";
import { deleteConversation, renameConversation } from "../src/apps/agent/lib/conversation-names";
import { loadedRecords } from "../src/apps/agent/lib/readers";
import {
  hiddenConversations,
  KEEP_BYTES,
  KEEP_TURNS,
  type KeptConversation,
  keepConversation,
  keepLate,
  restoreConversation,
} from "../src/apps/agent/lib/restore-conversation";
import { whileSaving } from "../src/apps/agent/lib/while-saving";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/seed";

const BASE = `${DEMO_ROOT}agent/`;
const GARDEN = `${BASE}conversations/garden/`;
type Answer = (method: string, url: string) => Response | undefined;

async function garden() {
  const pod = createDemoPod({ root: DEMO_ROOT });
  const asked: string[] = [];
  let answer: Answer = () => undefined;
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    const method = init?.method ?? "GET";
    asked.push(`${method} ${url.replace(GARDEN, "")}`);
    return answer(method, url) ?? pod.fetch(input, init);
  };
  const connect = () => createAgentClient({ fetch, storage: DEMO_ROOT, workspace: BASE });
  const client = connect();
  await newConversation(client, "garden");
  const say = (text: string, files: DraftFile[] = []) =>
    appendOwnerTurn(client, "garden", DEMO_WEBID, text, undefined, [], {}, files);
  return {
    client,
    connect,
    say,
    asked,
    through: (next: Answer) => {
      answer = next;
    },
  };
}
const note = (words = "Beans"): DraftFile => ({
  key: "a".repeat(32),
  name: "Beds.txt",
  blob: new Blob([words], { type: "text/plain" }),
});
const texts = async (client: AgentClient) =>
  loadedRecords(await readThread(client, "garden")).map(({ text }) => text);

afterEach(() => vi.restoreAllMocks());

describe("bringing a deleted conversation back", () => {
  it("writes its files, its newest message, the others and its name again", async () => {
    const { client, connect, say, asked } = await garden();
    const first = await say("Plan the garden", [note()]);
    for (const text of ["And the greenhouse?", "When do beans go out?"]) await say(text);
    await renameConversation(client, GARDEN, "Spring plans");
    // A file that was sent with no message stays behind.
    await client.create(`${GARDEN}files/${"b".repeat(32)}-Loose.txt`, "Loose", "text/plain");
    const kept = (await keepConversation(client, GARDEN)) as KeptConversation;
    expect(kept.files.map(({ url }) => url)).toEqual(first.attachments);
    await deleteConversation(client, GARDEN);
    expect(await texts(client)).toEqual([]);

    asked.length = 0;
    await restoreConversation(client, kept);
    const written = asked.filter((line) => /^PUT (files\/.|\d)/.test(line));
    expect(written[0]).toContain("Beds.txt");
    expect(written[1]).toBe("PUT 2.ttl");
    expect(written.slice(2).sort()).toEqual(["PUT 0.ttl", "PUT 1.ttl"]);
    // Read by another device, it is what it was.
    const other = connect();
    expect(loadedRecords(await readThread(other, "garden"))).toEqual(
      [...kept.turns].sort((a, b) => a.id.localeCompare(b.id)),
    );
    expect(await (await readFile(other, String(first.attachments?.[0]))).text()).toBe("Beans");
    expect(loadedRecords(await readConversationList(other))).toContainEqual(
      expect.objectContaining({ id: GARDEN, title: "Spring plans" }),
    );
    // Once more changes nothing.
    await restoreConversation(client, kept);
    expect(await texts(connect())).toHaveLength(3);
  });
  it("can be tried again after the pod refused a part, and brings what came late", async () => {
    const { client, connect, say, through } = await garden();
    await say("Plan the garden");
    await say("And the greenhouse?");
    const kept = (await keepConversation(client, GARDEN)) as KeptConversation;
    const late = await say("One more thing");
    await deleteConversation(client, GARDEN);
    for (const part of ["/garden/", "/2.ttl"]) {
      through((method, url) =>
        method === "PUT" && url.endsWith(part) ? new Response(null, { status: 507 }) : undefined,
      );
      await expect(restoreConversation(client, kept, [late])).rejects.toThrow("507");
    }
    through(() => undefined);
    await restoreConversation(client, kept, [late]);
    expect(await texts(connect())).toEqual([
      "Plan the garden",
      "And the greenhouse?",
      "One more thing",
    ]);
  });
  it("reads what another device wrote after the copy, before it is deleted", async () => {
    const { client, connect, say, through } = await garden();
    await say("Plan the garden");
    const kept = (await keepConversation(client, GARDEN)) as KeptConversation;
    await appendOwnerTurn(connect(), "garden", DEMO_WEBID, "From my phone");
    const late = new Map<string, ConversationTurn>();
    const look = (urls: readonly string[]) => keepLate(client, kept, late, urls);
    through((method, url) =>
      method === "GET" && url.endsWith("/1.ttl") ? new Response(null, { status: 500 }) : undefined,
    );
    // One that can't be read is not deleted.
    await expect(deleteConversation(client, GARDEN, look)).rejects.toThrow("just arrived");
    through(() => undefined);
    expect(await texts(connect())).toEqual(["Plan the garden", "From my phone"]);
    await deleteConversation(client, GARDEN, look);
    await restoreConversation(client, kept, [...late.values()]);
    expect(await texts(connect())).toEqual(["Plan the garden", "From my phone"]);
  });
  it("also keeps a late message's file and stops before deleting when that fails", async () => {
    const { client, connect, say, through, asked } = await garden();
    await say("Plan the garden");
    const kept = (await keepConversation(client, GARDEN)) as KeptConversation;
    const fresh = await appendOwnerTurn(
      connect(),
      "garden",
      DEMO_WEBID,
      "From my phone",
      undefined,
      [],
      {},
      [note("Peas")],
    );
    const url = String(fresh.attachments?.[0]);
    const late = new Map<string, ConversationTurn>();
    const look = (urls: readonly string[]) => keepLate(client, kept, late, urls);
    through((method, file) =>
      method === "GET" && file === url ? new Response(null, { status: 503 }) : undefined,
    );
    await expect(deleteConversation(client, GARDEN, look)).rejects.toThrow();
    expect(asked.filter((request) => request.startsWith("DELETE"))).toEqual([]);
    expect(late.size).toBe(0);
    through(() => undefined);
    await deleteConversation(client, GARDEN, look);
    await restoreConversation(client, kept, [...late.values()]);
    expect(await (await readFile(connect(), url)).text()).toBe("Peas");
    expect(await texts(connect())).toEqual(["Plan the garden", "From my phone"]);
  });
  it("bounds the copy across old and late messages and never deletes an unknown record", async () => {
    const { client, connect, say, asked } = await garden();
    await say("Plan the garden", [note()]);
    const kept = (await keepConversation(client, GARDEN)) as KeptConversation;
    const late = new Map<string, ConversationTurn>();
    const look = (urls: readonly string[]) => keepLate(client, kept, late, urls);
    const turn = await appendOwnerTurn(connect(), "garden", DEMO_WEBID, "More", undefined, [], {}, [
      { ...note(), key: "b".repeat(32) },
    ]);
    vi.spyOn(Blob.prototype, "size", "get").mockReturnValue(KEEP_BYTES / 2 + 1);
    await expect(look([turn.id])).rejects.toThrow();
    vi.restoreAllMocks();
    expect(late.size).toBe(0);
    expect(kept.files).toHaveLength(1);
    await expect(
      keepLate(client, { ...kept, turns: Array(KEEP_TURNS).fill(kept.turns[0]) }, late, [turn.id]),
    ).rejects.toThrow();
    await client.createContainer(`${GARDEN}extra/`);
    await expect(deleteConversation(client, GARDEN, look)).rejects.toThrow();
    expect(asked.filter((request) => request.startsWith("DELETE"))).toEqual([]);
  });
  it("keeps a replacement message safe when it appeared after the first copy", async () => {
    const { client, connect, say } = await garden();
    const first = await say("Plan the garden");
    const kept = (await keepConversation(client, GARDEN)) as KeptConversation;
    const other = connect();
    await other.discard(first.id);
    await appendOwnerTurn(other, "garden", DEMO_WEBID, "Replacement");
    const late = new Map<string, ConversationTurn>();
    await expect(
      deleteConversation(client, GARDEN, (urls) => keepLate(client, kept, late, urls)),
    ).rejects.toThrow();
    expect(await texts(connect())).toEqual(["Replacement"]);
  });
  it("does not treat a replacement message at the same address as a successful restore", async () => {
    const { client, connect, say } = await garden();
    await say("Plan the garden");
    await say("A private follow-up");
    const kept = (await keepConversation(client, GARDEN)) as KeptConversation;
    await deleteConversation(client, GARDEN);
    await newConversation(client, "garden");
    await say("Different words");
    await expect(restoreConversation(client, kept)).rejects.toThrow();
    expect(await texts(connect())).toEqual(["Different words"]);
  });
  it("stops when a message changes hands between looking and writing", async () => {
    const { client, say, through } = await garden();
    await say("Plan the garden");
    const kept = (await keepConversation(client, GARDEN)) as KeptConversation;
    await deleteConversation(client, GARDEN);
    let writing = false;
    through((method, url) => {
      if (!url.endsWith("/0.ttl")) return undefined;
      writing ||= method === "PUT";
      return writing && method === "PUT" ? new Response(null, { status: 412 }) : undefined;
    });
    const { read } = client;
    client.read = (async (url: string, type: "conversation-turn") => {
      const [turn] = kept.turns;
      return url === turn?.id
        ? { url, record: { ...turn, text: "Other" }, etag: null, verified: "unchecked" }
        : read(url, type);
    }) as typeof client.read;
    await expect(restoreConversation(client, kept)).rejects.toThrow("Another message");
  });
  it("never binds an old message to a different file at its former address", async () => {
    const { client, connect, say } = await garden();
    const first = await say("Plan the garden", [note()]);
    const kept = (await keepConversation(client, GARDEN)) as KeptConversation;
    await deleteConversation(client, GARDEN);
    await newConversation(client, "garden");
    await client.createContainer(`${GARDEN}files/`);
    const url = String(first.attachments?.[0]);
    await client.create(url, "Other file", "text/plain");
    await expect(restoreConversation(client, kept)).rejects.toThrow();
    expect(await texts(connect())).toEqual([]);
    expect(await (await readFile(connect(), url)).text()).toBe("Other file");
  });
  it("brings back an empty one, without a name", async () => {
    const { client } = await garden();
    const kept = (await keepConversation(client, GARDEN)) as KeptConversation;
    expect(kept).toMatchObject({ turns: [], files: [] });
    await deleteConversation(client, GARDEN);
    await restoreConversation(client, kept);
    expect((await client.list(client.paths.conversations)).map(({ url }) => url)).toContain(GARDEN);
  });
});

describe("what can't be brought back", () => {
  it("is a conversation with something else in it", async () => {
    const { client, say } = await garden();
    await say("Plan the garden");
    await client.createContainer(`${GARDEN}drawings/`);
    expect(await keepConversation(client, GARDEN)).toBeUndefined();
    await client.discard(`${GARDEN}drawings/`);
    expect(await keepConversation(client, GARDEN)).toBeDefined();
    await client.create(`${GARDEN}notes.ttl`, "");
    expect(await keepConversation(client, GARDEN)).toBeUndefined();
  });
  it("is one with a message, a file or a name that can't be read", async () => {
    const { client, connect, say, through } = await garden();
    await say("Plan the garden", [note()]);
    await renameConversation(client, GARDEN, "Spring plans");
    for (const part of ["/0.ttl", "Beds.txt", "/names.ttl"]) {
      through((_, url) => (url.endsWith(part) ? new Response(null, { status: 500 }) : undefined));
      expect(await keepConversation(connect(), GARDEN)).toBeUndefined();
    }
    through(() => undefined);
    expect(await keepConversation(connect(), GARDEN)).toBeDefined();
  });
  it("cannot promise Undo for a file missing from the listing and the pod", async () => {
    const { client, connect, say } = await garden();
    const turn = await say("Plan the garden", [note()]);
    await client.discard(String(turn.attachments?.[0]));
    expect(await keepConversation(connect(), GARDEN)).toBeUndefined();
  });
  it("is one that is too large to hold", async () => {
    const { client, say } = await garden();
    await say("Plan the garden", [note()]);
    vi.spyOn(Blob.prototype, "size", "get").mockReturnValue(KEEP_BYTES + 1);
    expect(await keepConversation(client, GARDEN)).toBeUndefined();
    vi.restoreAllMocks();
    const { list } = client;
    client.list = async (url) =>
      url === GARDEN
        ? Array.from({ length: KEEP_TURNS + 1 }, (_, n) => ({
            url: `${GARDEN}${n}.ttl`,
            container: false,
          }))
        : list(url);
    expect(await keepConversation(client, GARDEN)).toBeUndefined();
  });
});

describe("what was being written in it", () => {
  const pending: PendingTurn = {
    key: "p",
    text: "Not sent",
    at: "2026-12-25T08:00:00.000Z",
    failed: false,
  };
  it("comes back, and a message on its way can be tried again", () => {
    const session = {};
    chatWork(session, "garden").set({ text: "Half a thou", pending: [pending] });
    const work = dropChatWork(session, "garden");
    bringBackChatWork(session, "garden", work);
    expect(chatWork(session, "garden")).toBe(work);
    expect(work.dropped).toBe(false);
    expect(work.get()).toMatchObject({
      text: "Half a thou",
      pending: [{ key: "p", failed: true }],
    });
    // A second time changes nothing.
    bringBackChatWork(session, "garden", work);
    expect(work.get().text).toBe("Half a thou");
  });
  it("joins what was typed on its empty screen meanwhile", () => {
    const session = {};
    chatWork(session, "garden").set({ text: "Before", pending: [pending] });
    const work = dropChatWork(session, "garden");
    const opened = chatWork(session, "garden");
    opened.set({ text: "After" });
    bringBackChatWork(session, "garden", work);
    expect(chatWork(session, "garden")).toBe(opened);
    expect(opened.get()).toMatchObject({
      text: "Before\n\nAfter",
      pending: [{ key: "p", failed: true }],
    });
    // Delete failed, then the owner chose Undo too. No second copy or stale saves.
    bringBackChatWork(session, "garden", work);
    expect(opened.get().pending).toHaveLength(1);
    expect(work.dropped).toBe(true);
  });
});

describe("a conversation on its way out", () => {
  it("is hidden until it is shown again, or gone from the pod's list", () => {
    const session = {};
    const hidden = hiddenConversations(session);
    expect(hiddenConversations(session)).toBe(hidden);
    const changed = vi.fn();
    const stop = hidden.subscribe(changed);
    hidden.hide("a");
    hidden.hide("b");
    expect([...hidden.get()]).toEqual(["a", "b"]);
    hidden.show("a");
    hidden.show("a");
    expect(changed).toHaveBeenCalledTimes(3);
    // The list was read before the last message had gone.
    hidden.listed([]);
    expect([...hidden.get()]).toEqual(["b"]);
    hidden.deleted("b");
    hidden.listed(["b"]);
    expect([...hidden.get()]).toEqual(["b"]);
    hidden.listed(["c"]);
    expect([...hidden.get()]).toEqual([]);
    stop();
    hidden.hide("c");
    expect(changed).toHaveBeenCalledTimes(4);
  });
});

it("asks before the page closes until something is saved, or could not be", async () => {
  const asks = () => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
  const saved = Promise.withResolvers<string>();
  const saving = whileSaving(saved.promise);
  expect(asks()).toBe(true);
  saved.resolve("done");
  expect(await saving).toBe("done");
  expect(asks()).toBe(false);
  await expect(whileSaving(Promise.reject(new Error("no")))).rejects.toThrow("no");
  expect(asks()).toBe(false);
});
