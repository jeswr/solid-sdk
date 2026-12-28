// AUTHORED-BY Claude Opus 5.6
/** Sharing that changes while an import runs, at every request where it can. */
import { ownerPolicy, writeWac } from "@jeswr/pod-access";
import { describe, expect, it } from "vitest";
import { fileAdapterById } from "../file-adapters.js";
import { PrivateDestinationError } from "./errors.js";
import type { ImportFile } from "./file-import.js";
import { runFileImport } from "./file-import.js";
import { createFetchPodWriter } from "./pod-writer.js";
import { createSessionPrivateDestinationChecks } from "./private-destination.js";
import { createMemoryPod, TEST_POD_ROOT, TEST_PROFILE_DOC, TEST_WEBID } from "./testing.js";

const chat = (id: number) => ({
  name: `Chat ${id}`,
  type: "personal_chat",
  id,
  messages: [{ id: 1, type: "message", date_unixtime: "1771061415", from: "Alex", text: "Hello" }],
});
const TEXT = JSON.stringify({ chats: { list: [chat(1), chat(2), chat(3)] } });
const file: ImportFile = {
  name: "result.json",
  type: "application/json",
  size: TEXT.length,
  text: async () => TEXT,
  stream: () => new Blob([TEXT]).stream(),
};
const FOLDER = `${TEST_POD_ROOT}integrations/telegram/social/telegram/`;

async function openedToAll(url: string) {
  const policy = ownerPolicy(TEST_WEBID, true);
  const [owner] = policy.grants;
  if (!owner) throw new Error("Expected an owner grant");
  policy.grants.push({ ...owner, modes: new Set(["read"]), who: [[{ kind: "public" }]] });
  return writeWac(policy, url, `${url}.acl`);
}

/** Import three chats; open `folder` to everyone just before request `at`. */
async function run(folder: string, at = -1) {
  const pod = createMemoryPod();
  const events: string[] = [];
  const transport: typeof fetch = async (input, init) => {
    if (events.length === at) {
      await pod.fetch(`${folder}.acl`, {
        method: "PUT",
        headers: { "content-type": "text/turtle" },
        body: await openedToAll(folder),
      });
      events.push("OPENED");
    }
    events.push(`${init?.method ?? "GET"} ${input}`);
    return pod.fetch(input, init);
  };
  const adapterId = "telegram";
  const adapter = fileAdapterById(adapterId);
  if (!adapter) throw new Error("Expected the Telegram adapter");
  const outcome = await runFileImport({
    adapter,
    file,
    podWriter: {
      ...createFetchPodWriter({
        adapterId,
        webId: TEST_WEBID,
        profileDocumentUrl: TEST_PROFILE_DOC,
        podRoot: TEST_POD_ROOT,
        fetch: transport,
        ...createSessionPrivateDestinationChecks({
          fetch: transport,
          storageUrl: TEST_POD_ROOT,
          webId: TEST_WEBID,
        }),
      }),
    },
  }).then(
    () => "finished" as const,
    (error: unknown) => error,
  );
  return { pod, events, outcome };
}
const writes = (events: readonly string[]) =>
  events.filter((event) => event.startsWith(`PUT ${FOLDER}`) && event.endsWith(".ttl"));

describe("an import while sharing changes", () => {
  it("proves each document's privacy before and after its own write", async () => {
    const { events, outcome } = await run(FOLDER);
    expect(outcome).toBe("finished");
    expect(writes(events)).toHaveLength(3);
    // The one policy there is, read between any two writes and again before the next.
    const policy = `GET ${TEST_POD_ROOT}.acl`;
    let since = events.indexOf(writes(events)[0] as string);
    for (const next of writes(events).slice(1)) {
      const at = events.indexOf(next);
      expect(events.slice(since, at).filter((event) => event === policy)).toHaveLength(2);
      since = at;
    }
  });

  it.each([
    ["the folder itself", FOLDER],
    ["the service's folder", `${TEST_POD_ROOT}integrations/telegram/`],
    ["the whole pod", TEST_POD_ROOT],
  ])(
    "stops at the first document after %s opens up",
    async (_where, folder) => {
      const total = (await run(folder)).events.length;
      let stopped = 0;
      let finished = 0;
      for (let at = 0; at < total; at++) {
        const { events, outcome, pod } = await run(folder, at);
        const after = writes(events.slice(events.indexOf("OPENED")));
        // At most the one write that was already on its way, and never in silence.
        expect(after.length).toBeLessThanOrEqual(1);
        if (after.length) {
          expect(outcome).toBeInstanceOf(PrivateDestinationError);
          expect(outcome).toMatchObject({ phase: "after-write", removed: true });
          expect(pod.urls()).not.toContain((after[0] as string).slice("PUT ".length));
        }
        if (outcome === "finished") finished++;
        else stopped++;
      }
      expect(stopped).toBeGreaterThan(0);
      expect(finished).toBeGreaterThan(0);
    },
    60_000,
  );
});
