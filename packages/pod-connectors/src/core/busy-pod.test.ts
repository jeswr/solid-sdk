// AUTHORED-BY Claude Opus 5.6
/** Imports into a pod that keeps saying it is busy. */
import { ownerPolicy, writeWac } from "@jeswr/pod-access";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fileAdapterById } from "../file-adapters.js";
import { ResourceWriteError } from "../pod/resource.js";
import { runFileImport } from "./file-import.js";
import { createFetchPodWriter } from "./pod-writer.js";
import { createSessionPrivateDestinationChecks } from "./private-destination.js";
import { createFetchSyncPodWriter } from "./sync/fetch-writer.js";
import {
  createMemoryPod,
  type MemoryPod,
  memoryFile,
  TEST_POD_ROOT,
  TEST_PROFILE_DOC,
  TEST_WEBID,
} from "./testing.js";
import type { PodWriter } from "./types.js";

const adapterId = "telegram";
const FOLDER = `${TEST_POD_ROOT}integrations/telegram/social/telegram/`;
const chat = (id: number) => ({
  name: `Chat ${id}`,
  type: "personal_chat",
  id,
  messages: [{ id: 1, type: "message", date_unixtime: "1771061415", from: "Alex", text: "Hello" }],
});
const file = memoryFile(
  "result.json",
  JSON.stringify({ chats: { list: [chat(1), chat(2), chat(3)] } }),
  "application/json",
);

/** Lets a transport refuse a request before it reaches the pod, or after. */
type Meddle = (
  request: string,
  send: () => Promise<Response>,
) => Promise<Response | undefined> | Response | undefined;

const session = (pod: MemoryPod, meddle: Meddle = () => undefined) => {
  const stored: string[] = [];
  const transport: typeof fetch = async (input, init) => {
    const method = init?.method ?? "GET";
    const send = async () => {
      const response = await pod.fetch(input, init);
      if (method === "PUT" && response.ok) stored.push(String(input));
      return response;
    };
    return (await meddle(`${method} ${input}`, send)) ?? send();
  };
  const options = {
    adapterId,
    webId: TEST_WEBID,
    profileDocumentUrl: TEST_PROFILE_DOC,
    podRoot: TEST_POD_ROOT,
    fetch: transport,
  };
  const checks = createSessionPrivateDestinationChecks({
    fetch: transport,
    storageUrl: TEST_POD_ROOT,
    webId: TEST_WEBID,
  });
  return { stored, options: { ...options, ...checks } };
};

/** Let time pass until `step` has settled: every wait is over as soon as it begins. */
async function patiently<T>(step: Promise<T>): Promise<T> {
  let settled = false;
  const end = () => {
    settled = true;
  };
  step.then(end, end);
  while (!settled) {
    await vi.advanceTimersByTimeAsync(1_000);
    await new Promise((resolve) => setImmediate(resolve));
  }
  return step;
}

function importInto(podWriter: PodWriter) {
  const adapter = fileAdapterById(adapterId);
  if (!adapter) throw new Error("Expected the Telegram adapter");
  return patiently(runFileImport({ adapter, file, podWriter }));
}
const chats = (urls: readonly string[]) =>
  urls.filter((url) => url.startsWith(FOLDER) && url.endsWith(".ttl"));

describe("an import into a busy pod", () => {
  beforeEach(() => {
    vi.useFakeTimers({
      now: Date.UTC(2026, 0, 1),
      toFake: ["setTimeout", "clearTimeout", "Date"],
    });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("finishes through bursts of 429 and 503, and stores every document once", async () => {
    const calm = createMemoryPod();
    await importInto(createFetchPodWriter(session(calm).options));

    const pod = createMemoryPod();
    const seen = new Map<string, number>();
    const refused = new Set<string>();
    const answers = [
      { status: 429 },
      { status: 503, headers: { "retry-after": "2" } },
      { status: 429, headers: { "retry-after": "3" } },
      { status: 503 },
    ];
    let next = 0;
    // The first two tries of every different request are refused.
    const { options, stored } = session(pod, (request) => {
      const tries = (seen.get(request) ?? 0) + 1;
      seen.set(request, tries);
      if (tries > 2) return undefined;
      const answer = answers[next++ % answers.length];
      refused.add(`${request.split(" ")[0]} ${answer?.status}`);
      return new Response("busy", answer);
    });
    const report = await importInto(createFetchPodWriter(options));
    expect([...refused]).toEqual(
      expect.arrayContaining(["GET 429", "GET 503", "HEAD 429", "HEAD 503", "PUT 429", "PUT 503"]),
    );
    expect(report.records).toMatchObject({ added: 3, updated: 0, unchanged: 0 });
    expect(pod.urls()).toEqual(calm.urls());
    expect(chats(stored)).toHaveLength(3);
    expect(new Set(chats(stored)).size).toBe(3);
  });

  it("never takes a document for an older one when a 503 came after it was stored", async () => {
    const pod = createMemoryPod();
    let lost = "";
    const first = session(pod, async (request, send) => {
      if (lost || !request.startsWith(`PUT ${FOLDER}`) || !request.endsWith(".ttl")) return;
      lost = request.slice("PUT ".length);
      await send();
      return new Response("Gateway", { status: 503 });
    });
    const failure = await importInto(createFetchPodWriter(first.options)).catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(ResourceWriteError);
    expect(failure).toMatchObject({ status: 503, url: lost });
    expect(chats(first.stored)).toEqual([lost]);
    // Adding the file again carries on from there.
    const again = session(pod);
    const { records } = await importInto(createFetchPodWriter(again.options));
    expect(records).toMatchObject({ added: 2, unchanged: 1 });
    expect(chats(pod.urls())).toHaveLength(3);
  });

  it("proves the folder private again after a wait, before the document is sent again", async () => {
    const pod = createMemoryPod();
    const policy = ownerPolicy(TEST_WEBID, true);
    const [owner] = policy.grants;
    if (!owner) throw new Error("Expected an owner grant");
    policy.grants.push({ ...owner, modes: new Set(["read"]), who: [[{ kind: "public" }]] });
    const opened = await writeWac(policy, FOLDER, `${FOLDER}.acl`);
    let writes = 0;
    const { options, stored } = session(pod, async (request) => {
      if (!request.startsWith(`PUT ${FOLDER}`) || !request.endsWith(".ttl")) return;
      writes++;
      await pod.fetch(`${FOLDER}.acl`, {
        method: "PUT",
        headers: { "content-type": "text/turtle" },
        body: opened,
      });
      return new Response("busy", { status: 429 });
    });
    await expect(importInto(createFetchPodWriter(options))).rejects.toMatchObject({
      name: "PrivateDestinationError",
      phase: "before-write",
    });
    expect(writes).toBe(1);
    expect(chats(stored)).toEqual([]);
  });

  it("asks the import's own guard again before it repeats any change", async () => {
    const doc = { slug: "mail/a.eml", contentType: "message/rfc822", body: new Uint8Array([65]) };
    const pod = createMemoryPod();
    const { options, stored } = session(pod, (request) =>
      /^(PUT|DELETE) .*(eml|ttl)$/.test(request)
        ? new Response("busy", { status: 429 })
        : undefined,
    );
    const { verifyPrivateDestination: _verify, confirmPrivateWrite: _confirm, ...plain } = options;
    const writer = createFetchPodWriter(plain);
    const refuseSecond = () => {
      let asked = 0;
      return () => (++asked > 1 ? Promise.reject(new Error("Refused")) : undefined);
    };
    await expect(
      patiently(writer.writeBinary?.(doc, refuseSecond()) as Promise<unknown>),
    ).rejects.toThrow("Refused");
    await expect(
      patiently(writer.remove?.("mail/a.eml", {}, refuseSecond()) as Promise<unknown>),
    ).rejects.toThrow("Refused");
    await expect(
      patiently(
        writer.registerType(
          [{ forClass: "https://schema.org/Message", container: FOLDER }],
          refuseSecond(),
        ) as Promise<unknown>,
      ),
    ).rejects.toThrow("Refused");
    expect(stored).toEqual([]);
  });

  it("sends binary files and sync rules again too", async () => {
    const pod = createMemoryPod();
    const seen = new Set<string>();
    const { options } = session(pod, (request) => {
      if (seen.has(request)) return undefined;
      seen.add(request);
      return new Response("busy", { status: 503 });
    });
    const writer = createFetchSyncPodWriter(options);
    const body = new Uint8Array([65]);
    expect(
      await patiently(
        writer.writeBinary?.({
          slug: "mail/a.eml",
          contentType: "message/rfc822",
          body,
        }) as Promise<unknown>,
      ),
    ).toMatchObject({ created: true });
    expect(pod.bytes(writer.resolve("mail/a.eml"))).toEqual(body);
    await patiently(writer.ensureOwnerOnly("mail/a.eml") as Promise<unknown>);
    expect(pod.get(`${writer.resolve("mail/a.eml")}.acl`)).toContain("Authorization");
  });
});
