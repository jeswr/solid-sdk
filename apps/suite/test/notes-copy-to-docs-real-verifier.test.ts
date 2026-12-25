// AUTHORED-BY Claude Sonnet 5.5
// AUTHORED-BY Claude Opus 5.5
import { createPodClient } from "@jeswr/storage-client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DocsStore } from "../src/apps/docs/lib/model/store";
import {
  CopyToDocsPrivacyError,
  createNoteDocsConverter,
  createNoteDocsPrivacy,
} from "../src/apps/notes/lib/copy-to-docs";
import type { StoredNote } from "../src/apps/notes/lib/model/store";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { sessionCapabilitiesCache } from "../src/lib/session/capabilities-cache";
import "./drive-ui-dom";

// Runs the privacy gate against the REAL owner-only verifier and checker (N1, N2).
const ROOT = "https://pod.example/";
const WEBID = `${ROOT}profile/card#me`;
const SOURCE = `${ROOT}notes/media/bird.png`;
const ACL = "http://www.w3.org/ns/auth/acl#";
const wac = (resource: string, who: string, modes: string) => `
@prefix acl: <${ACL}>.
<#rule> a acl:Authorization; ${who}; acl:accessTo <${resource}>; acl:default <${resource}>;
  acl:mode ${modes}.`;
const note: StoredNote = {
  url: `${ROOT}notes/original.ttl`,
  title: "Birds",
  body: `<p>Body</p><img src="${SOURCE}" alt="Bird">`,
  labels: [],
  location: "active",
  format: "text/html",
  revisions: [],
  etag: '"v1"',
};
beforeEach(() => {
  vi.spyOn(DocsStore.prototype, "ensureRegistered").mockResolvedValue();
});
afterEach(() => vi.restoreAllMocks());

async function fixture(docsAcl?: string) {
  const pod = createDemoPod({ root: ROOT });
  const put = (url: string, body: string, type: string) =>
    pod.fetch(url, { method: "PUT", body, headers: { "content-type": type } });
  await put(
    `${ROOT}.acl`,
    wac(ROOT, `acl:agent <${WEBID}>`, "acl:Read, acl:Write, acl:Control"),
    "text/turtle",
  );
  await put(SOURCE, "pixels", "image/png");
  await put(note.url, "", "text/turtle");
  // The note itself is private: only the root owner rule governs it.
  if (docsAcl) {
    await put(`${ROOT}docs/x.ttl`, "", "text/turtle");
    await pod.fetch(`${ROOT}docs/x.ttl`, { method: "DELETE" });
    await put(`${ROOT}docs/.acl`, docsAcl, "text/turtle");
  }
  const http = vi.fn<typeof fetch>((...args) => pod.fetch(...args));
  const capabilities = await sessionCapabilitiesCache({
    fetch: http,
    mode: "demo",
    storageUrl: ROOT,
    webId: WEBID,
  });
  const opened = createPodClient({ fetch: http, storage: ROOT, capabilities }).then(
    (client) => client.storage,
  );
  const dependencies = {
    fetchImpl: http,
    podRoot: ROOT,
    webId: WEBID,
    assertMovable: vi.fn(async () => {}),
    trash: vi.fn(async () => {}),
    ...createNoteDocsPrivacy({ podRoot: ROOT, webId: WEBID, openStorage: () => opened }),
  };
  const writes = () =>
    http.mock.calls.filter(([, init]) => ["PUT", "POST", "PATCH"].includes(init?.method ?? ""));
  const stored = () => pod.snapshot().resources.map(([url]) => url);
  return { dependencies, writes, stored };
}

it.each([
  "copy",
  "move",
] as const)("%s: a private note in an owner-only pod is copied with its images", async (mode) => {
  const f = await fixture();
  const result = await createNoteDocsConverter()(note, mode, f.dependencies);
  expect(result.url).toMatch(/\/docs\/[^/]+\.ttl$/);
  expect(f.stored().some((url) => /\/assets\/[^/]+\.png$/.test(url))).toBe(true);
  expect(result.data.body).toContain("/assets/");
  expect(f.dependencies.trash).toHaveBeenCalledTimes(mode === "move" ? 1 : 0);
});

it.each([
  "copy",
  "move",
] as const)("%s: a private note is refused, writing nothing, when docs/ is readable by others", async (mode) => {
  const f = await fixture(
    wac(`${ROOT}docs/`, "acl:agentClass <http://xmlns.com/foaf/0.1/Agent>", "acl:Read"),
  );
  const before = f.stored();
  await expect(createNoteDocsConverter()(note, mode, f.dependencies)).rejects.toBeInstanceOf(
    CopyToDocsPrivacyError,
  );
  expect(f.writes()).toEqual([]);
  expect(f.stored()).toEqual(before);
  expect(f.dependencies.trash).not.toHaveBeenCalled();
});

it("refuses a note shared with one person when docs/ is not owner-only, but allows a public note", async () => {
  const shared = await fixture(
    wac(`${ROOT}docs/`, "acl:agentClass <http://xmlns.com/foaf/0.1/Agent>", "acl:Read"),
  );
  const alice = "https://friend.example/profile#me";
  await shared.dependencies.fetchImpl(`${note.url}.acl`, {
    method: "PUT",
    headers: { "content-type": "text/turtle" },
    body: `${wac(note.url, `acl:agent <${alice}>`, "acl:Read")}\n<#o> a <${ACL}Authorization>; <${ACL}agent> <${WEBID}>; <${ACL}accessTo> <${note.url}>; <${ACL}mode> <${ACL}Read>, <${ACL}Write>, <${ACL}Control>.`,
  });
  await expect(createNoteDocsConverter()(note, "copy", shared.dependencies)).rejects.toBeInstanceOf(
    CopyToDocsPrivacyError,
  );
  await shared.dependencies.fetchImpl(`${note.url}.acl`, {
    method: "PUT",
    headers: { "content-type": "text/turtle" },
    body: `${wac(note.url, "acl:agentClass <http://xmlns.com/foaf/0.1/Agent>", "acl:Read")}\n<#o> a <${ACL}Authorization>; <${ACL}agent> <${WEBID}>; <${ACL}accessTo> <${note.url}>; <${ACL}mode> <${ACL}Read>, <${ACL}Write>, <${ACL}Control>.`,
  });
  // The public note still embeds an owner-only image, which must not reach a shared Docs (E2).
  await expect(createNoteDocsConverter()(note, "copy", shared.dependencies)).rejects.toBeInstanceOf(
    CopyToDocsPrivacyError,
  );
  await shared.dependencies.fetchImpl(`${SOURCE}.acl`, {
    method: "PUT",
    headers: { "content-type": "text/turtle" },
    body: `${wac(SOURCE, "acl:agentClass <http://xmlns.com/foaf/0.1/Agent>", "acl:Read")}\n<#o> a <${ACL}Authorization>; <${ACL}agent> <${WEBID}>; <${ACL}accessTo> <${SOURCE}>; <${ACL}mode> <${ACL}Read>, <${ACL}Write>, <${ACL}Control>.`,
  });
  const result = await createNoteDocsConverter()(note, "copy", shared.dependencies);
  expect(result.url).toMatch(/\/docs\/[^/]+\.ttl$/);
});

it.each([
  "copy",
  "move",
] as const)("%s: removes the written copy and refuses when Docs stops being owner-only during the write (sst-yavk)", async (mode) => {
  const f = await fixture();
  const http = f.dependencies.fetchImpl;
  const pod = http.getMockImplementation() as typeof fetch;
  http.mockImplementation(async (url, init) => {
    const response = await pod(url, init);
    if (init?.method === "PUT" && /\/docs\/[^/]+\.ttl$/.test(String(url)) && response.ok)
      await pod(`${ROOT}docs/.acl`, {
        method: "PUT",
        headers: { "content-type": "text/turtle" },
        body: `${wac(`${ROOT}docs/`, "acl:agentClass <http://xmlns.com/foaf/0.1/Agent>", "acl:Read")}\n<#o> a <${ACL}Authorization>; <${ACL}agent> <${WEBID}>; <${ACL}accessTo> <${ROOT}docs/>; <${ACL}default> <${ROOT}docs/>; <${ACL}mode> <${ACL}Read>, <${ACL}Write>, <${ACL}Control>.`,
      });
    return response;
  });
  const error = await createNoteDocsConverter()(note, mode, f.dependencies).catch((e) => e);
  expect(error).toBeInstanceOf(CopyToDocsPrivacyError);
  expect(error.left).toBeUndefined();
  expect(f.stored().filter((url) => /\/docs\/[^/]+\.ttl$|\/assets\/.+\.png$/.test(url))).toEqual(
    [],
  );
  expect(f.dependencies.trash).not.toHaveBeenCalled();
});

it("confirms a stored owner-only document with or without the written ETag (sst-yavk)", async () => {
  const f = await fixture();
  const document = await createNoteDocsConverter()(note, "copy", f.dependencies);
  expect(await f.dependencies.confirmPrivateWrite(document.url)).toBe(true);
  expect(await f.dependencies.confirmPrivateWrite(document.url, '"stale"')).toBe(false);
});

// sst-37f3: a note shared with specific people may go to a Docs folder whose audience is within
// the note's (and each embedded image's), compared by pod-access checkAudienceWithin.
const ALICE = "https://friend.example/profile#me";
const BOB = "https://other.example/profile#me";
const owner = (resource: string, inherit = false) =>
  `<#o> a <${ACL}Authorization>; <${ACL}agent> <${WEBID}>; <${ACL}accessTo> <${resource}>;${inherit ? ` <${ACL}default> <${resource}>;` : ""} <${ACL}mode> <${ACL}Read>, <${ACL}Write>, <${ACL}Control>.`;
async function shareWith(
  f: Awaited<ReturnType<typeof fixture>>,
  resource: string,
  agent: string,
  inherit = false,
) {
  const response = await f.dependencies.fetchImpl(`${resource}.acl`, {
    method: "PUT",
    headers: { "content-type": "text/turtle" },
    body: `${wac(resource, `acl:agent <${agent}>`, "acl:Read")}\n${owner(resource, inherit)}`,
  });
  expect(response.ok).toBe(true);
}

it("copies a note shared with Alice into a Docs folder shared with Alice only (sst-37f3)", async () => {
  const f = await fixture(
    `${wac(`${ROOT}docs/`, `acl:agent <${ALICE}>`, "acl:Read")}\n${owner(`${ROOT}docs/`, true)}`,
  );
  await shareWith(f, note.url, ALICE);
  // The embedded image is still owner-only: refused, and nothing reaches Docs.
  await expect(createNoteDocsConverter()(note, "copy", f.dependencies)).rejects.toBeInstanceOf(
    CopyToDocsPrivacyError,
  );
  expect(f.stored().filter((url) => /\/docs\/[^/]+\.ttl$/.test(url))).toEqual([]);
  await shareWith(f, SOURCE, ALICE);
  const result = await createNoteDocsConverter()(note, "move", f.dependencies);
  expect(result.url).toMatch(/\/docs\/[^/]+\.ttl$/);
  expect(f.stored()).toContain(result.url);
  expect(f.dependencies.trash).toHaveBeenCalledTimes(1);
});

it("refuses a note shared with Alice when the Docs folder lets Bob in (sst-37f3)", async () => {
  const f = await fixture(
    `${wac(`${ROOT}docs/`, `acl:agent <${BOB}>`, "acl:Read")}\n${owner(`${ROOT}docs/`, true)}`,
  );
  await shareWith(f, note.url, ALICE);
  await shareWith(f, SOURCE, ALICE);
  const before = f.stored();
  const written = f.writes().length;
  await expect(createNoteDocsConverter()(note, "copy", f.dependencies)).rejects.toBeInstanceOf(
    CopyToDocsPrivacyError,
  );
  expect(f.writes()).toHaveLength(written);
  expect(f.stored()).toEqual(before);
});
