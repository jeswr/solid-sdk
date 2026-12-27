// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
/** Imports into a pod that keeps saying it is busy. */
import { ownerPolicy, writeWac } from "@jeswr/pod-access";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fileAdapterById } from "../file-adapters.js";
import { ResourceWriteError } from "../pod/resource.js";
import { IntegrationAuthError, UnreadableCredentialError } from "./errors.js";
import { runFileImport } from "./file-import.js";
import { createImportSession } from "./import-session.js";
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

async function openFolder(pod: MemoryPod) {
  const policy = ownerPolicy(TEST_WEBID, true);
  const [owner] = policy.grants;
  if (!owner) throw new Error("Expected an owner grant");
  policy.grants.push({ ...owner, modes: new Set(["read"]), who: [[{ kind: "public" }]] });
  const acl = `${FOLDER}.acl`;
  await pod.fetch(acl, {
    method: "PUT",
    headers: { "content-type": "text/turtle" },
    body: await writeWac(policy, FOLDER, acl),
  });
}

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

  it("does not count a queued replacement as saved just because the old copy is private", async () => {
    const pod = createMemoryPod();
    const first = session(pod);
    await importInto(createFetchPodWriter(first.options));
    const [url] = chats(first.stored);
    if (!url) throw new Error("Expected a stored chat");
    const before = pod.get(url);
    const second = session(pod, (request) =>
      request === `PUT ${url}` ? new Response(null, { status: 202 }) : undefined,
    );
    await expect(importInto(createFetchPodWriter(second.options))).rejects.toMatchObject({
      status: 202,
      url,
    });
    expect(pod.get(url)).toBe(before);
  });

  it.each([
    "write",
    "absence",
  ])("never trusts another document's %s response for cleanup", async (stage) => {
    const pod = createMemoryPod();
    let saved = "";
    let deletions = 0;
    const { options } = session(pod, async (request, send) => {
      if (!saved && request.startsWith(`PUT ${FOLDER}`) && request.endsWith(".ttl")) {
        saved = request.slice(4);
        const response = await send();
        await openFolder(pod);
        if (stage === "write")
          Object.defineProperty(response, "url", { value: `${FOLDER}other.ttl` });
        return response;
      }
      if (request === `DELETE ${saved}`) {
        deletions++;
        if (stage === "absence") return new Response(null, { status: 204 });
      }
      if (deletions && request === `HEAD ${saved}`)
        return Object.defineProperty(new Response(null, { status: 404 }), "url", {
          value: `${FOLDER}missing.ttl`,
        });
    });
    const error = await importInto(createFetchPodWriter(options)).catch((e: unknown) => e);
    expect(error).toMatchObject({
      name: "PrivateDestinationError",
      phase: "after-write",
      removed: false,
      url: saved,
    });
    expect(deletions).toBe(stage === "write" ? 0 : 1);
    expect(chats(pod.urls())).toEqual([saved]);
  });

  it("keeps a sign-in refusal before dispatch distinct from possible exposure", async () => {
    const reason = new UnreadableCredentialError(adapterId);
    const { options, stored } = session(createMemoryPod(), (request) => {
      if (request.startsWith("PUT ")) throw reason;
    });
    const confirmPrivateWrite = vi.fn(async () => false);
    const writer = createFetchPodWriter({ ...options, confirmPrivateWrite });
    await expect(
      writer.writeBinary?.({
        slug: "a.bin",
        contentType: "application/octet-stream",
        body: Uint8Array.of(1),
      }),
    ).rejects.toBe(reason);
    expect(confirmPrivateWrite).not.toHaveBeenCalled();
    expect(stored).toHaveLength(0);
  });

  it("preserves a lost PUT reply without a private destination verifier", async () => {
    const pod = createMemoryPod();
    const disconnected = new Error("disconnected after saving");
    const { options, stored } = session(pod, async (request, send) => {
      if (!request.startsWith("PUT ")) return;
      await send();
      throw disconnected;
    });
    const confirmPrivateWrite = vi.fn(async () => false);
    const writer = createFetchPodWriter({
      ...options,
      verifyPrivateDestination: undefined,
      confirmPrivateWrite,
    });
    const body = Uint8Array.of(1, 2, 3);
    await expect(
      writer.writeBinary?.({ slug: "a.bin", contentType: "application/octet-stream", body }),
    ).rejects.toBe(disconnected);
    expect(confirmPrivateWrite).not.toHaveBeenCalled();
    expect(stored).toEqual([writer.resolve("a.bin")]);
    expect(pod.bytes(writer.resolve("a.bin"))).toEqual(body);
  });

  it.each([
    "gateway",
    "disconnect",
    "probe failure",
    "cancelled wait",
  ])("warns about changed sharing when the pod stored the document but the reply was lost (%s)", async (failure) => {
    const pod = createMemoryPod();
    const stop = new AbortController();
    let lost = "";
    const { options, stored } = session(pod, async (request, send) => {
      if (lost) {
        if (failure === "probe failure" && request === `HEAD ${lost}`) throw new Error("offline");
        return;
      }
      if (!request.startsWith(`PUT ${FOLDER}`) || !request.endsWith(".ttl")) return;
      lost = request.slice("PUT ".length);
      await send();
      await openFolder(pod);
      if (failure === "disconnect") throw new Error("disconnected");
      if (failure === "cancelled wait") stop.abort(new Error("cancelled"));
      return new Response("Gateway", { status: 503 });
    });
    const error = await importInto(createFetchPodWriter({ ...options, signal: stop.signal })).catch(
      (e: unknown) => e,
    );
    expect(chats(stored)).toEqual([lost]);
    expect(error).toMatchObject({
      name: "PrivateDestinationError",
      phase: "after-write",
      url: lost,
      removed: false,
      message: expect.stringMatching(/may .*visible/i),
    });
    // A HEAD observed after a lost reply is no authority to remove any version.
    expect(chats(pod.urls())).toEqual([lost]);
  });

  it.each([
    "before-write",
    "after-write",
  ])("stops the whole run even if an adapter catches a %s retry refusal", async (phase) => {
    const pod = createMemoryPod();
    const { options, stored } = session(pod, async (request, send) => {
      if (!request.startsWith("PUT ") || !request.endsWith("a.bin")) return;
      if (phase === "before-write") return new Response("busy", { status: 429 });
      await send();
      return new Response("gateway", { status: 503 });
    });
    let checks = 0;
    const writer = createFetchPodWriter({
      ...options,
      verifyPrivateDestination: async () => ++checks !== 2 || phase !== "before-write",
      confirmPrivateWrite: async () => false,
    });
    const run = createImportSession(writer, adapterId, "urn:synthetic:export", {});
    const binary = { contentType: "application/octet-stream", body: new Uint8Array([65]) };
    try {
      const first = await patiently(run.writeBinary({ ...binary, slug: "a.bin" })).catch(
        (err: unknown) => err,
      );
      expect(first).toMatchObject({ name: "PrivateDestinationError", phase });
      await expect(run.writeBinary({ ...binary, slug: "b.bin" })).rejects.toBe(first);
      await expect(run.remove("b.bin")).rejects.toBe(first);
      expect(stored).not.toContain(writer.resolve("b.bin"));
      if (phase === "after-write") await expect(run.waitForPrivateWrites()).rejects.toBe(first);
    } finally {
      run.release();
    }
  });

  it.each([
    "privacy check",
    "retry refusal",
  ])("warns when a delayed PUT reaches a shared folder after its 503 probe (%s)", async (when) => {
    const pod = createMemoryPod();
    let file = "";
    let deliver: (() => Promise<Response>) | undefined;
    let attempts = 0;
    const { options, stored } = session(pod, async (request, send) => {
      if (!file && request.startsWith(`PUT ${FOLDER}`) && request.endsWith(".ttl")) {
        attempts++;
        file = request.slice(4);
        deliver = send;
        return new Response("Gateway", { status: 503 });
      }
      if (deliver && request === `HEAD ${file}` && when === "privacy check") {
        const before = await send();
        await deliver();
        deliver = undefined;
        await openFolder(pod);
        return before;
      }
      if (deliver && request === `PUT ${file}`) {
        attempts++;
        await deliver();
        deliver = undefined;
        await openFolder(pod);
        return new Response(null, { status: 403 });
      }
    });
    const result = await importInto(createFetchPodWriter(options)).catch((error: unknown) => error);
    expect(chats(stored)).toEqual([file]);
    expect(chats(pod.urls())).toEqual([file]);
    expect(attempts).toBe(when === "privacy check" ? 1 : 2);
    expect(result).toMatchObject({
      name: "PrivateDestinationError",
      phase: "after-write",
      removed: false,
      url: file,
      message: expect.stringMatching(/may be visible/),
    });
  });

  it("proves the folder private again after a wait, before the document is sent again", async () => {
    const pod = createMemoryPod();
    let writes = 0;
    const { options, stored } = session(pod, async (request) => {
      if (!request.startsWith(`PUT ${FOLDER}`) || !request.endsWith(".ttl")) return;
      writes++;
      await openFolder(pod);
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

  it("shares the ten-minute limit between file and sync requests on the same writer", async () => {
    const pod = createMemoryPod();
    let refused = 0;
    const { options } = session(pod, (request) => {
      if (request.startsWith("GET ") || request.startsWith("HEAD ")) {
        refused++;
        return new Response("busy", { status: 429, headers: { "Retry-After": "30" } });
      }
    });
    const writer = createFetchSyncPodWriter(options);
    for (let i = 0; i < 5; i++) {
      await expect(patiently(writer.read("a.ttl"))).rejects.toMatchObject({ status: 429 });
    }
    expect(refused).toBe(25);
    await expect(patiently(writer.ensureOwnerOnly("a.ttl") as Promise<unknown>)).rejects.toThrow();
    expect(refused).toBe(26);
  });

  it("cannot delete a new file that appeared while an unversioned delete was waiting", async () => {
    const pod = createMemoryPod();
    let sent = 0;
    const { options } = session(pod, async (request) => {
      if (!request.startsWith("DELETE ") || ++sent !== 1) return;
      await pod.fetch(request.slice("DELETE ".length), {
        method: "PUT",
        body: "other writer",
        headers: { "content-type": "text/plain" },
      });
      return new Response("busy", { status: 429 });
    });
    const writer = createFetchPodWriter(options);
    await expect(patiently(writer.remove?.("a.txt") as Promise<void>)).rejects.toThrow();
    expect(sent).toBe(1);
    expect(pod.get(writer.resolve("a.txt"))).toBe("other writer");
  });

  it("retries a versioned delete only against the same version", async () => {
    const pod = createMemoryPod();
    let attempts = 0;
    const { options } = session(pod, async (request) => {
      if (!request.startsWith("DELETE ") || ++attempts !== 1) return;
      await pod.fetch(request.slice(7), { method: "PUT", body: "other writer" });
      return new Response("busy", { status: 429 });
    });
    const writer = createFetchPodWriter(options);
    const url = writer.resolve("a.txt");
    await pod.fetch(url, { method: "PUT", body: "mine" });
    await expect(
      patiently(writer.remove?.("a.txt", { ifMatch: '"v1"' }) as Promise<void>),
    ).rejects.toMatchObject({ status: 412 });
    expect(attempts).toBe(2);
    expect(pod.get(url)).toBe("other writer");
  });

  it.each([
    new IntegrationAuthError(adapterId, "reauthorise"),
    new UnreadableCredentialError(adapterId),
  ])("preserves a host's own sign-in refusal without a private destination verifier ($name)", async (reason) => {
    const { options } = session(createMemoryPod(), () => {
      throw reason;
    });
    const writer = createFetchPodWriter({ ...options, verifyPrivateDestination: undefined });
    await expect(
      writer.writeBinary?.({
        slug: "a.bin",
        contentType: "application/octet-stream",
        body: Uint8Array.of(1),
      }),
    ).rejects.toBe(reason);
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

  it("rediscovers the ACL before retrying a sync rule", async () => {
    const pod = createMemoryPod();
    let attempts = 0;
    const { options } = session(pod, (request) => {
      if (request.startsWith("PUT ") && request.endsWith(".acl") && ++attempts === 1)
        return new Response("busy", { status: 429 });
      if (request.startsWith("HEAD "))
        return new Response(null, {
          status: 404,
          headers: {
            link: attempts
              ? '<.acr>; rel="http://www.w3.org/ns/solid/acp#accessControl"'
              : '<a.bin.acl>; rel="acl"',
          },
        });
    });
    const writer = createFetchSyncPodWriter(options);
    await expect(patiently(writer.ensureOwnerOnly("a.bin") as Promise<unknown>)).rejects.toThrow(
      "advertised owner-controlled WAC ACL",
    );
    expect(attempts).toBe(1);
    expect(pod.get(`${writer.resolve("a.bin")}.acl`)).toBeUndefined();
  });

  it("does not apply an unversioned PUT after another writer changed the document", async () => {
    const pod = createMemoryPod();
    let attempts = 0;
    const { options } = session(pod, async (request) => {
      if (!request.startsWith("PUT ") || ++attempts !== 1) return;
      await pod.fetch(request.slice(4), { method: "PUT", body: "concurrent" });
      return new Response("busy", { status: 429 });
    });
    const writer = createFetchPodWriter(options);
    await expect(
      patiently(
        writer.write({
          slug: "a.ttl",
          category: "mail",
          dataset: pod.dataset(writer.resolve("missing.ttl")),
          forClass: "https://schema.org/Message",
        }),
      ),
    ).rejects.toMatchObject({ status: 429 });
    expect(attempts).toBe(1);
    expect(pod.get(writer.resolve("a.ttl"))).toBe("concurrent");
  });
});
