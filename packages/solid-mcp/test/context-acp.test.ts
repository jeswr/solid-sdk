// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
/** The owner's shared context on a pod whose access is managed by ACP. */

import { DataFactory, Store } from "n3";
import { describe, expect, it, vi } from "vitest";
import { serializeBoundedTurtle } from "../src/bounded-rdf.js";
import { protectContextResource, verifyContextAcl } from "../src/context-access.js";
import {
  readSharedContext,
  SHARED_CONTEXT_PATH,
  setupSharedContext,
} from "../src/context-tools.js";
import { MemoryNode } from "../src/memory-context.js";
import { createFetchPodPortWithHead, type PodHeadResult, type PodPort } from "../src/pod-port.js";

const ROOT = "https://alice.example/pod/";
const OWNER = `${ROOT}profile/card#me`;
const CONTEXT = ROOT + SHARED_CONTEXT_PATH;
const INDEX = `${ROOT}settings/privateTypeIndex.ttl`;
const PREFS = `${ROOT}settings/prefs.ttl`;
const TEXT = "# How I work\n";
const SOLID = "@prefix solid: <http://www.w3.org/ns/solid/terms#>.";
const denied = { status: "untrusted", url: CONTEXT, reason: "acl_unverifiable" };
const pointerDenied = { status: "error", reason: "pointer_acl_untrusted" };
const failed = { status: "error", reason: "setup_failed" };

type Audience = NonNullable<PodPort["audience"]>;
type Advertise = (url: string) => Partial<PodHeadResult>;
const ADVERTISED: [string, Advertise][] = [
  ["Community Solid Server", (url) => ({ acl: `${url}.acr` })],
  ["Inrupt", (url) => ({ acl: `${url}?ext=acr` })],
  ["accessControl relation", (url) => ({ acr: [`${url}.acr`] })],
];
const css = ADVERTISED[0]?.[1] as Advertise;

/** Documents in memory; every one of them says that ACP manages its access. */
function acpPod(advertise: Advertise = css) {
  const documents = new Map<string, { text: string; type: string; version: number }>();
  const missing = () => Object.assign(new Error("absent"), { status: 404 });
  const put = (url: string, text: string, type = "text/turtle") =>
    documents.set(url, { text, type, version: (documents.get(url)?.version ?? 0) + 1 });
  const exists = (url: string) =>
    documents.has(url) ||
    (url.endsWith("/") && [...documents.keys()].some((k) => k.startsWith(url)));
  const pod = {
    root: ROOT,
    webId: OWNER,
    read: vi.fn<PodPort["read"]>(async (requested) => {
      const url = requested.split("#")[0] as string;
      if (!exists(url)) throw missing();
      const found = documents.get(url) ?? { text: "", type: "text/turtle", version: 0 };
      return {
        body: new TextEncoder().encode(found.text),
        contentType: found.type,
        etag: `"${found.version}"`,
        url,
        ...(url.endsWith("/") ? { isContainer: true } : {}),
      };
    }),
    list: async () => [],
    write: vi.fn<PodPort["write"]>(async (url, body, type, cond) => {
      const now = documents.get(url);
      if (cond.ifNoneMatch ? exists(url) : cond.ifMatch !== `"${now?.version}"`)
        throw Object.assign(new Error("conflict"), { status: 412 });
      put(url, new TextDecoder().decode(body), type);
      return { etag: `"${documents.get(url)?.version}"` };
    }),
    delete: async () => {},
    head: vi.fn<NonNullable<PodPort["head"]>>(async (url) => ({
      ...advertise(url),
      exists: exists(url),
    })),
    audience: vi.fn<Audience>(async () => "private"),
  } satisfies PodPort;
  put(`${ROOT}profile/card`, "");
  return { pod, documents, put };
}

function withContext(advertise?: Advertise) {
  const made = acpPod(advertise);
  made.put(CONTEXT, TEXT, "text/markdown");
  return made;
}

/** Profile, preferences and private index that lead to another context document. */
function withIndex(advertise?: Advertise) {
  const made = withContext(advertise);
  const other = `${ROOT}notes/me.md`;
  made.put(other, "Elsewhere", "text/markdown");
  made.put(
    `${ROOT}profile/card`,
    `<#me> <http://www.w3.org/ns/pim/space#preferencesFile> <${PREFS}>.`,
  );
  made.put(PREFS, `${SOLID} <${OWNER}> solid:privateTypeIndex <${INDEX}>.`);
  made.put(
    INDEX,
    `${SOLID} <> a solid:TypeIndex. <#c> a solid:TypeRegistration;
     solid:forClass <https://jeswr.org/ns/agent#SharedContext>; solid:instance <${other}>.`,
  );
  return { ...made, other };
}

/** Nothing that holds rules was ever written. */
const noRulesWritten = (pod: { write: ReturnType<typeof vi.fn<PodPort["write"]>> }) =>
  expect(pod.write.mock.calls.filter(([url]) => /\.ac[lr]$|\?ext=acr/.test(url))).toEqual([]);

const UNPROVEN: [string, (pod: PodPort) => PodPort][] = [
  ["shared", (pod) => ({ ...pod, audience: async () => "shared" })],
  ["unverifiable", (pod) => ({ ...pod, audience: async () => "unverifiable" })],
  [
    "rejecting",
    (pod) => ({
      ...pod,
      audience: async () => {
        throw new Error("SECRET");
      },
    }),
  ],
  [
    "throwing",
    (pod) => ({
      ...pod,
      audience: () => {
        throw new Error("SECRET");
      },
    }),
  ],
  ["missing", ({ audience: _, ...pod }) => pod],
];

describe.each(ADVERTISED)("as advertised by %s", (_, advertise) => {
  it("reads a context that only the owner can reach", async () => {
    const { pod } = withContext(advertise);
    expect(await readSharedContext(pod)).toMatchObject({
      status: "ok",
      url: CONTEXT,
      text: TEXT,
      aclVerified: true,
    });
    expect(pod.audience).toHaveBeenCalledExactlyOnceWith(CONTEXT, OWNER);
    expect(pod.write).not.toHaveBeenCalled();
  });

  it.each(UNPROVEN)("refuses when the answer is %s", async (_kind, change) => {
    expect(await readSharedContext(change(withContext(advertise).pod))).toEqual(denied);
    expect(await readSharedContext(change(withIndex(advertise).pod))).toEqual(pointerDenied);
    const fresh = acpPod(advertise);
    expect(await setupSharedContext(change(fresh.pod), { webId: OWNER })).toEqual(failed);
    expect(fresh.pod.write).not.toHaveBeenCalled();
  });

  it("follows the owner's private Type Index", async () => {
    const { pod, other } = withIndex(advertise);
    expect(await readSharedContext(pod)).toMatchObject({ status: "ok", url: other });
    expect(pod.audience.mock.calls.map(([url]) => url)).toEqual([PREFS, INDEX, other]);
  });

  it("sets up and registers a context without writing any rules, once", async () => {
    const { pod, documents } = acpPod(advertise);
    expect(await setupSharedContext(pod, { webId: OWNER, initialText: TEXT })).toEqual({
      status: "created",
      url: CONTEXT,
      registered: true,
    });
    noRulesWritten(pod);
    expect(documents.get(CONTEXT)?.text).toBe(TEXT);
    expect(documents.get(INDEX)?.text).toContain(CONTEXT);
    expect(await readSharedContext(pod)).toMatchObject({ status: "ok", aclVerified: true });
    pod.write.mockClear();
    expect(await setupSharedContext(pod, { webId: OWNER })).toMatchObject({
      status: "already_exists",
    });
    expect(pod.write).not.toHaveBeenCalled();
  });
});

describe("reading", () => {
  it("withholds the document when HEAD says it disappeared after GET", async () => {
    const { pod } = withContext();
    const head = async (url: string) => ({ ...css(url), exists: url !== CONTEXT });
    expect(await readSharedContext({ ...pod, head })).toEqual(denied);
    expect(pod.audience).not.toHaveBeenCalled();
  });

  it("needs an owner to ask about", async () => {
    const { pod } = withContext();
    expect(await readSharedContext({ ...pod, webId: "" })).toEqual(denied);
    expect(pod.audience).not.toHaveBeenCalled();
  });

  it.each([
    ['user="read write",public="append"', "public_write"],
    ['user="read write",public="read"', "acl_unverifiable"],
    ["public=", "acl_unverifiable"],
  ])("believes a server that shows public access over the rules: %s", async (wacAllow, reason) => {
    const { pod } = withContext();
    const head = async (url: string) => ({ ...(await pod.head(url)), wacAllow });
    const read: PodPort["read"] = async (url, options) => ({
      ...(await pod.read(url, options)),
      ...(url === CONTEXT ? { wacAllow } : {}),
    });
    expect(await readSharedContext({ ...pod, head })).toEqual({ ...denied, reason });
    expect(await readSharedContext({ ...pod, read })).toEqual({ ...denied, reason });
    expect(pod.audience).not.toHaveBeenCalled();
  });

  it("goes on when the server shows that the public has no access", async () => {
    const { pod } = withContext(() => ({ ...css(CONTEXT), wacAllow: 'user="read",public=""' }));
    expect(await readSharedContext(pod)).toMatchObject({ status: "ok" });
  });

  it("does not ask when the port reports a link error", async () => {
    const { pod } = withContext((url) => ({ ...css(url), aclError: true }));
    expect(await readSharedContext(pod)).toEqual(denied);
    expect(pod.audience).not.toHaveBeenCalled();
  });

  it.each(
    ADVERTISED,
  )("does not let a folder's ACP rules answer for a WAC document: %s", async (_, advertise) => {
    const { pod } = withContext((url) =>
      url === CONTEXT ? { acl: `${url}.acl` } : advertise(url),
    );
    expect(await readSharedContext(pod)).toEqual(denied);
    expect(pod.audience).not.toHaveBeenCalled();
  });

  it.each([PREFS, INDEX])("refuses when others can reach the pointer %s", async (shared) => {
    const { pod, other } = withIndex();
    pod.audience.mockImplementation(async (url) => (url === shared ? "shared" : "private"));
    expect(await readSharedContext(pod)).toEqual(pointerDenied);
    expect(await setupSharedContext(pod, { webId: OWNER })).toMatchObject(pointerDenied);
    expect(pod.read.mock.calls.some(([url]) => [CONTEXT, other].includes(url))).toBe(false);
    expect(pod.write).not.toHaveBeenCalled();
  });
});

it("never asks about ACP on a WAC pod", async () => {
  const { pod, put } = withContext((url) => ({ acl: `${url}.acl` }));
  put(
    `${ROOT}.acl`,
    `@prefix acl: <http://www.w3.org/ns/auth/acl#>. <#o> a acl:Authorization; acl:agent <${OWNER}>;
     acl:accessTo <${ROOT}>; acl:default <${ROOT}>; acl:mode acl:Read, acl:Write, acl:Control.`,
  );
  expect(await readSharedContext(pod)).toMatchObject({ status: "ok", aclVerified: true });
  expect(await protectContextResource(pod, `${ROOT}agent/`, true)).toBe(false);
  expect(pod.write.mock.calls.map(([url]) => url)).toEqual([`${ROOT}agent/.acl`]);
  expect(await protectContextResource(pod, `${ROOT}agent/`, true)).toBe(false);
  expect(pod.write).toHaveBeenCalledOnce();
  expect(pod.audience).not.toHaveBeenCalled();
});

describe("setting up", () => {
  it("does not warn that refused bytes were public and releases the empty reservation", async () => {
    const { pod, documents } = acpPod();
    const write: PodPort["write"] = async (...args) => {
      if (args[0] === CONTEXT && args[3].ifMatch)
        throw Object.assign(new Error("denied"), { status: 403 });
      return pod.write(...args);
    };
    const remove = vi.fn<PodPort["delete"]>(async (url, cond) => {
      if (cond?.ifMatch !== `"${documents.get(url)?.version}"`) throw new Error("conflict");
      documents.delete(url);
    });
    const result = await setupSharedContext(
      { ...pod, write, delete: remove },
      { webId: OWNER, initialText: TEXT },
    );
    expect(result).toEqual(failed);
    expect(remove).toHaveBeenCalledExactlyOnceWith(CONTEXT, { ifMatch: '"1"' });
    expect(documents.has(CONTEXT)).toBe(false);
    expect(documents.has(INDEX)).toBe(false);
  });

  it.each(
    ADVERTISED,
  )("checks the empty document before sending text on %s", async (_, advertise) => {
    const { pod, documents } = acpPod(advertise);
    pod.audience.mockImplementation(async (url) =>
      url === CONTEXT && documents.has(CONTEXT) ? "shared" : "private",
    );
    expect(await setupSharedContext(pod, { webId: OWNER, initialText: TEXT })).toEqual(failed);
    expect(
      pod.write.mock.calls.filter(([url]) => url === CONTEXT).map(([, body]) => body.byteLength),
    ).toEqual([0]);
    expect(documents.get(CONTEXT)?.text).not.toContain(TEXT);
    expect(documents.has(INDEX)).toBe(false);
    noRulesWritten(pod);
  });

  it("reports a possible disclosure if the destination opens up during the final write", async () => {
    const { pod, documents } = acpPod();
    pod.audience.mockImplementation(async (url) =>
      url === CONTEXT && documents.get(url)?.text === TEXT ? "shared" : "private",
    );
    const remove = vi.fn<PodPort["delete"]>(async (url, cond) => {
      if (cond?.ifMatch !== `"${documents.get(url)?.version}"`) throw new Error("conflict");
      documents.delete(url);
    });
    const result = await setupSharedContext(
      { ...pod, delete: remove },
      { webId: OWNER, initialText: TEXT },
    );
    expect(result).toMatchObject({
      ...failed,
      setup: expect.stringMatching(/others may have read/i),
    });
    expect(remove).toHaveBeenCalledExactlyOnceWith(CONTEXT, { ifMatch: '"2"' });
    expect(documents.has(CONTEXT)).toBe(false);
    expect(documents.has(INDEX)).toBe(false);
    noRulesWritten(pod);
  });

  it.each([
    "missing",
    "weak",
    "changed",
    "container",
    "alias",
  ] as const)("will not fill a reservation with a %s validator or identity", async (kind) => {
    const { pod, documents } = acpPod();
    const read: PodPort["read"] = async (...args) => {
      const result = await pod.read(...args);
      if (args[0] !== CONTEXT) return result;
      if (kind === "container") return { ...result, isContainer: true };
      if (kind === "alias") return { ...result, url: PREFS };
      return { ...result, etag: { missing: undefined, weak: 'W/"1"', changed: '"2"' }[kind] };
    };
    const remove = vi.fn<PodPort["delete"]>(async () => {});
    expect(
      await setupSharedContext(
        { ...pod, read, delete: remove },
        { webId: OWNER, initialText: TEXT },
      ),
    ).toEqual(failed);
    expect(remove).toHaveBeenCalledExactlyOnceWith(CONTEXT, { ifMatch: '"1"' });
    expect(documents.get(CONTEXT)?.text).toBe("");
    expect(documents.has(INDEX)).toBe(false);
  });

  it("keeps another writer's document if they fill the reservation first", async () => {
    const { pod, documents, put } = acpPod();
    const write: PodPort["write"] = async (...args) => {
      if (args[0] === CONTEXT && args[3].ifMatch) put(CONTEXT, "Other edit", "text/markdown");
      return pod.write(...args);
    };
    const remove = vi.fn<PodPort["delete"]>();
    expect(
      await setupSharedContext(
        { ...pod, write, delete: remove },
        { webId: OWNER, initialText: TEXT },
      ),
    ).toEqual(failed);
    expect(remove).not.toHaveBeenCalled();
    expect(documents.get(CONTEXT)?.text).toBe("Other edit");
    expect(documents.has(INDEX)).toBe(false);
  });

  it.each([
    "conflict",
    "refused",
    "queued",
    "timeout",
    "no receipt",
    "lost reply",
  ] as const)("reports possible access without claiming a removal after %s", async (kind) => {
    const { pod, documents, put } = acpPod();
    const write: PodPort["write"] = async (...args) => {
      const result = await pod.write(...args);
      if (args[0] === CONTEXT && args[3].ifMatch) {
        if (kind === "no receipt") return {};
        if (kind === "lost reply") throw new Error("SECRET");
      }
      return result;
    };
    pod.audience.mockImplementation(async (url) =>
      url === CONTEXT && documents.get(url)?.text === TEXT ? "shared" : "private",
    );
    const remove = vi.fn<PodPort["delete"]>(async (url, cond) => {
      if (kind === "timeout") return new Promise(() => {});
      if (kind === "queued") return;
      if (kind === "conflict") put(CONTEXT, "Other edit", "text/markdown");
      if (cond?.ifMatch !== `"${documents.get(url)?.version}"`)
        throw Object.assign(new Error("conflict"), { status: 412 });
      throw Object.assign(new Error("SECRET"), { status: 403 });
    });
    vi.useFakeTimers();
    try {
      const setup = setupSharedContext(
        { ...pod, write, delete: remove },
        { webId: OWNER, initialText: TEXT },
      );
      await vi.advanceTimersByTimeAsync(5100);
      const result = await setup;
      expect(result).toMatchObject({
        ...failed,
        setup: expect.stringMatching(/others may have read.*check/i),
      });
      expect(JSON.stringify(result)).not.toMatch(/SECRET|removed/);
      if (kind === "no receipt" || kind === "lost reply") expect(remove).not.toHaveBeenCalled();
      else expect(remove).toHaveBeenCalledExactlyOnceWith(CONTEXT, { ifMatch: '"2"' });
      expect(documents.get(CONTEXT)?.text).toBe(kind === "conflict" ? "Other edit" : TEXT);
      expect(documents.has(INDEX)).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("reports a timed-out access check after writing and starts no registration later", async () => {
    const { pod, documents } = acpPod();
    vi.useFakeTimers();
    try {
      pod.audience.mockImplementation(async (url) => {
        if (url === CONTEXT && documents.get(url)?.text === TEXT)
          await new Promise((resolve) => setTimeout(resolve, 6000));
        return "private";
      });
      const remove = vi.fn<PodPort["delete"]>(async (url) => {
        documents.delete(url);
      });
      const setup = setupSharedContext(
        { ...pod, delete: remove },
        { webId: OWNER, initialText: TEXT },
      );
      await vi.advanceTimersByTimeAsync(5001);
      expect(await setup).toMatchObject({
        ...failed,
        setup: expect.stringMatching(/others may have read.*removed/i),
      });
      expect(remove).toHaveBeenCalledExactlyOnceWith(CONTEXT, { ifMatch: '"2"' });
      await vi.advanceTimersByTimeAsync(6000);
      expect(documents.has(INDEX)).toBe(false);
      expect(documents.has(CONTEXT)).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("reports a change to an existing private index after writing and never deletes it", async () => {
    const { pod, documents, put } = withIndex();
    const index = new Store();
    new MemoryNode(INDEX, index, DataFactory)
      .terms("http://www.w3.org/1999/02/22-rdf-syntax-ns#type")
      .add(DataFactory.namedNode("http://www.w3.org/ns/solid/terms#TypeIndex"));
    put(INDEX, serializeBoundedTurtle(index));
    pod.audience.mockImplementation(async (url) =>
      url === INDEX && documents.get(url)?.text.includes(CONTEXT) ? "shared" : "private",
    );
    const remove = vi.fn<PodPort["delete"]>();
    expect(await setupSharedContext({ ...pod, delete: remove }, { webId: OWNER })).toMatchObject({
      ...failed,
      setup: expect.stringMatching(/others may have read.*check/i),
    });
    expect(remove).not.toHaveBeenCalled();
    expect(documents.get(INDEX)?.text).toContain(CONTEXT);
  });

  it("finishes a slow reservation and its checks without a false exposure warning", async () => {
    const { pod, documents } = acpPod();
    vi.useFakeTimers();
    try {
      pod.audience.mockImplementation(async (url) => {
        if (url === CONTEXT) await new Promise((resolve) => setTimeout(resolve, 2_000));
        return "private";
      });
      const result = setupSharedContext(pod, { webId: OWNER, initialText: TEXT });
      await vi.advanceTimersByTimeAsync(12_000);
      expect(documents.get(CONTEXT)?.text).toBe(TEXT);
      expect(
        pod.audience.mock.calls.filter(([url]) => url === CONTEXT).length,
      ).toBeGreaterThanOrEqual(3);
      expect(await result).toMatchObject({ status: "created", registered: true });
      noRulesWritten(pod);
    } finally {
      vi.useRealTimers();
    }
  });

  it("bounds each folder creation separately, including its privacy checks", async () => {
    const { pod, documents } = acpPod();
    vi.useFakeTimers();
    try {
      pod.audience.mockImplementation(async (url) => {
        if (url.startsWith(`${ROOT}agent/`) && url.endsWith("/") && !documents.has(url))
          await new Promise((resolve) => setTimeout(resolve, 3000));
        return "private";
      });
      const result = setupSharedContext(pod, { webId: OWNER });
      await vi.advanceTimersByTimeAsync(6001);
      expect(await result).toMatchObject({ status: "created", registered: true });
      noRulesWritten(pod);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    `${ROOT}agent/`,
    CONTEXT,
    INDEX,
  ])("starts no more writes after a check for %s times out", async (target) => {
    const { pod, documents } = acpPod();
    vi.useFakeTimers();
    try {
      pod.audience.mockImplementation(async (url) => {
        if (url === target) await new Promise((resolve) => setTimeout(resolve, 6000));
        return "private";
      });
      const result = setupSharedContext(pod, { webId: OWNER });
      await vi.advanceTimersByTimeAsync(5001);
      expect(await result).toEqual(failed);
      expect(pod.audience).toHaveBeenCalledWith(target, OWNER);
      const writes = pod.write.mock.calls.length;
      await vi.advanceTimersByTimeAsync(6000);
      expect(pod.write).toHaveBeenCalledTimes(writes);
      expect(documents.has(target)).toBe(false);
      expect(documents.get(`${ROOT}profile/card`)?.text).toBe("");
      noRulesWritten(pod);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    `${ROOT}agent/`,
    `${ROOT}agent/context/`,
  ])("stops before sending the text when %s becomes shared on creation", async (folder) => {
    const { pod, documents } = acpPod();
    pod.audience.mockImplementation(async (url) =>
      url === folder && documents.has(url) ? "shared" : "private",
    );
    expect(await setupSharedContext(pod, { webId: OWNER, initialText: TEXT })).toEqual(failed);
    expect(documents.has(folder)).toBe(true);
    expect(documents.has(CONTEXT)).toBe(false);
    noRulesWritten(pod);
  });

  it.each([
    CONTEXT,
    INDEX,
    PREFS,
  ])("refuses a change from ACP to WAC after creating %s without provisioning an ACL", async (made) => {
    const { pod, documents } = acpPod();
    const head = async (url: string) =>
      url === made && documents.has(made) ? { acl: `${url}.acl`, exists: true } : pod.head(url);
    expect(await setupSharedContext({ ...pod, head }, { webId: OWNER })).toEqual(failed);
    expect(documents.has(made)).toBe(true);
    expect(documents.get(`${ROOT}profile/card`)?.text).toBe("");
    noRulesWritten(pod);
  });

  it("refuses ambiguous root evidence even when the audience would be private", async () => {
    const { pod } = withContext((url) => ({ ...css(url), aclError: url === ROOT }));
    expect(await setupSharedContext(pod, { webId: OWNER })).toEqual(failed);
    expect(pod.write).not.toHaveBeenCalled();
  });

  it("does not treat a missing PUT validator as permission to skip the second check", async () => {
    const { pod, documents } = acpPod();
    const write: PodPort["write"] = async (...args) => {
      await pod.write(...args);
      return {};
    };
    pod.audience.mockImplementation(async (url) => {
      if (url === INDEX && documents.has(url)) throw new Error("private backend detail");
      return "private";
    });
    expect(await setupSharedContext({ ...pod, write }, { webId: OWNER })).toEqual(failed);
    expect(documents.has(INDEX)).toBe(true);
    expect(documents.has(PREFS)).toBe(false);
    noRulesWritten(pod);
  });

  it("works where the server says nothing about what is not there yet", async () => {
    const made = acpPod();
    const { pod } = made;
    const head = async (url: string) => {
      const answer = await pod.head(url);
      return answer.exists ? answer : { exists: false };
    };
    expect(await setupSharedContext({ ...pod, head }, { webId: OWNER })).toMatchObject({
      status: "created",
    });
    noRulesWritten(pod);
    const unproven = { ...pod, head, audience: async () => "unverifiable" as const };
    await expect(protectContextResource(unproven, `${ROOT}new/`, true)).rejects.toThrow(
      "acl_unverifiable",
    );
    await expect(
      protectContextResource(
        { ...pod, head: async () => ({ exists: false, aclError: true }) },
        `${ROOT}new/`,
        true,
      ),
    ).rejects.toThrow("acl_unverifiable");
  });

  it("stays refused for a port that cannot inspect", async () => {
    const { head: _, ...pod } = acpPod().pod;
    await expect(protectContextResource(pod, CONTEXT, false)).rejects.toThrow();
    expect(pod.write).not.toHaveBeenCalled();
    const raw = { body: new Uint8Array(), contentType: "text/markdown" };
    expect(await verifyContextAcl(pod, CONTEXT, raw)).toBe(false);
  });

  // A folder is shared just as one of the documents is made. What was made is not linked.
  it.each([CONTEXT, INDEX, PREFS])("registers nothing when %s turns out shared", async (made) => {
    const { pod, documents } = acpPod();
    pod.audience.mockImplementation(async (url) =>
      url === made && documents.has(made) ? "shared" : "private",
    );
    expect(await setupSharedContext(pod, { webId: OWNER })).toEqual(failed);
    expect(documents.has(made)).toBe(true);
    expect(documents.get(`${ROOT}profile/card`)?.text).toBe("");
    expect(documents.has(INDEX)).toBe(made !== CONTEXT);
    noRulesWritten(pod);
  });

  it("does not register a document of others' that is already there", async () => {
    const { pod } = withContext();
    pod.audience.mockImplementation(async (url) => (url === CONTEXT ? "shared" : "private"));
    expect(await setupSharedContext(pod, { webId: OWNER })).toEqual(failed);
    expect(pod.write).not.toHaveBeenCalled();
  });

  it("makes no first Type Index in a pod that is not the owner's alone, or not writable", async () => {
    const shared = withContext().pod;
    shared.audience.mockImplementation(async (url) => (url === ROOT ? "shared" : "private"));
    expect(await setupSharedContext(shared, { webId: OWNER })).toEqual(failed);
    expect(shared.write).not.toHaveBeenCalled();
    const readable = withContext((url) => ({ ...css(url), wacAllow: 'user="read",public=""' })).pod;
    expect(await setupSharedContext(readable, { webId: OWNER })).toEqual(failed);
    expect(readable.write).not.toHaveBeenCalled();
  });
});

function cssPortFixture() {
  const { pod, documents, put } = acpPod();
  const rules = (who: string) => `
    @prefix acl: <http://www.w3.org/ns/auth/acl#>. @prefix acp: <http://www.w3.org/ns/solid/acp#>.
    <#root> a acp:AccessControlResource; acp:resource <${ROOT}>;
      acp:accessControl <#a>; acp:memberAccessControl <#a>.
    <#a> a acp:AccessControl; acp:apply [ a acp:Policy; acp:allow acl:Read, acl:Write, acl:Control;
      acp:anyOf [ a acp:Matcher; acp:agent ${who} ] ].`;
  put(`${ROOT}.acr`, rules(`<${OWNER}>`));
  const fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    const { url } = request;
    const headers = new Headers({ "content-type": "text/turtle" });
    if (!url.endsWith(".acr")) headers.append("link", `<${url}.acr>; rel="acl"`);
    if (url === ROOT)
      headers.append("link", '<http://www.w3.org/ns/pim/space#Storage>; rel="type"');
    let status = 200;
    let body: string | null = null;
    try {
      if (request.method === "PUT") {
        const cond = request.headers.has("if-none-match")
          ? { ifNoneMatch: "*" as const }
          : { ifMatch: request.headers.get("if-match") as string };
        await pod.write(
          url,
          new Uint8Array(await request.arrayBuffer()),
          request.headers.get("content-type") as string,
          cond,
        );
        status = 201;
      } else {
        const found = await pod.read(url);
        headers.set("etag", found.etag as string);
        headers.set("content-type", found.contentType);
        body = request.method === "HEAD" ? null : new TextDecoder().decode(found.body);
      }
    } catch (error) {
      status = (error as { status: number }).status;
    }
    const response = new Response(body, { status, headers });
    Object.defineProperty(response, "url", { value: url });
    return response;
  };
  return { pod, put, documents, rules, fetch };
}

it("works through the built-in port, with the rules Community Solid Server writes", async () => {
  const { pod, put, documents, rules, fetch } = cssPortFixture();
  const port = createFetchPodPortWithHead({
    podRoot: ROOT,
    webId: OWNER,
    readOnly: false,
    fetch: fetch as typeof globalThis.fetch,
    publicFetch: async () => new Response(null, { status: 401 }),
  });
  expect(await setupSharedContext(port, { webId: OWNER, initialText: TEXT })).toMatchObject({
    status: "created",
  });
  noRulesWritten(pod);
  expect(await readSharedContext(port)).toMatchObject({ status: "ok", text: TEXT });
  put(`${ROOT}.acr`, rules(`<${OWNER}>, <https://friend.example/card#me>`));
  expect(await readSharedContext(port)).toEqual(pointerDenied);
  documents.delete(`${ROOT}.acr`);
  expect(await readSharedContext(port)).toEqual(pointerDenied);
});

it("gives context-init a separate anonymous transport for checking CSS ancestry", async () => {
  const { documents, fetch: authenticated } = cssPortFixture();
  const anonymous = vi.fn<typeof globalThis.fetch>(async () => new Response(null, { status: 401 }));
  const previousExitCode = process.exitCode;
  const stderr = vi.spyOn(process.stderr, "write").mockReturnValue(true);
  vi.stubGlobal("fetch", anonymous);
  vi.doMock("../src/client-credentials.js", () => ({ createCliFetch: async () => authenticated }));
  vi.doMock("../src/cli-config.js", () => ({
    parseCliArguments: () => ({ command: "context-init", initialText: TEXT }),
    loadCliConfig: async () => ({ podRoot: ROOT, webId: OWNER }),
  }));
  try {
    await import("../src/cli.js");
    await vi.waitFor(() => expect(stderr).toHaveBeenCalled());
    expect(anonymous).toHaveBeenCalled();
    for (const [url, options] of anonymous.mock.calls) {
      const request = new Request(url, options);
      expect(request.credentials).toBe("omit");
      expect(request.headers.has("authorization")).toBe(false);
      expect(request.headers.has("cookie")).toBe(false);
    }
    expect(stderr).toHaveBeenCalledWith(expect.stringContaining('"status":"created"'));
    expect(documents.get(CONTEXT)?.text).toBe(TEXT);
  } finally {
    process.exitCode = previousExitCode;
    stderr.mockRestore();
    vi.unstubAllGlobals();
    vi.doUnmock("../src/cli-config.js");
    vi.doUnmock("../src/client-credentials.js");
  }
});
