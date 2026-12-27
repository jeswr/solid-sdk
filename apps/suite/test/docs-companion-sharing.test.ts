// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6.2-Astra
import { parseRdf } from "@jeswr/fetch-rdf";
import { addGrant, readAccessModes, readGrants, setGrants } from "@jeswr/pod-access/roles";
// AUTHORED-BY Claude Opus 5.5
import { serialize } from "@jeswr/rdf-serialize";
import { AclResource } from "@solid/object";
import { DataFactory } from "n3";
import { expect, it, vi } from "vitest";
import { buildDocument } from "../src/apps/docs/lib/model/document";
import { docContainerUrls } from "../src/apps/docs/lib/model/layout";
import {
  applyDocumentSharing,
  checkDocumentSharing,
  DOCUMENT_GROUPS_DIFFER,
  DOCUMENT_PARTS_DIFFER,
  documentGroupTargets,
  loadDocumentSharing,
  MAX_DOCUMENT_PARTS,
  NOT_A_COMPANION,
  REPAIR_FIRST,
  TOO_MANY_PARTS,
} from "../src/apps/docs/lib/sharing/document-sharing";
import {
  loadSharing,
  SharingRefreshError,
  type SharingSession,
} from "../src/apps/drive/lib/sharing/adapter";
import type { SharingRole, SharingSelection } from "../src/apps/drive/lib/sharing/types";
import { UNMAPPED, verifyCommentAccess } from "../src/apps/drive/lib/sharing/verify";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import {
  ACP,
  ALICE,
  authorization,
  BOB,
  CAROL,
  document,
  FixtureAcrs,
  PUBLIC,
  policy,
} from "./sharing-fixtures";

const ROOT = "https://example.org/";
const DOC = `${ROOT}docs/plan.ttl`;
const layout = docContainerUrls(DOC);
const parts = [layout.container, layout.updateLog, layout.assets, layout.comments, layout.versions];
/** A Docs document whose own links name its companion folder, as Docs writes it. */
async function writeDocument(
  pod: { fetch: typeof globalThis.fetch },
  links: Partial<Record<"updateLog" | "assets" | "comments", string>> = layout,
) {
  const { updateLog, assets, comments } = links;
  const dataset = buildDocument(DOC, { title: "Plan", updateLog, assets, comments });
  await pod.fetch(DOC, {
    method: "PUT",
    headers: { "content-type": "text/turtle" },
    body: await serialize([...dataset]),
  });
}
async function setup(model: "wac" | "acp" = "wac", ownChildren = false) {
  const pod = createDemoPod({ root: ROOT });
  const suffix = model === "wac" ? ".acl" : ".acr";
  async function access(url: string, people: [string, string[]][] = []) {
    const doc = document(model, false, url);
    for (const [who, modes] of [[ALICE, ["Read", "Write", "Control"]], ...people] as [
      string,
      string[],
    ][]) {
      if (model === "wac") {
        const auth = authorization(doc, who, modes);
        if (url.endsWith("/")) auth.default = url;
      } else policy(doc, who, modes);
    }
    if (model === "acp" && url.endsWith("/")) {
      for (const acr of new FixtureAcrs(doc.dataset, DataFactory).resources)
        for (const control of acr.accessControl) acr.memberAccessControl.add(control);
    }
    await pod.fetch(doc.source, {
      method: "PUT",
      headers: { "content-type": "text/turtle" },
      body: await serialize([...doc.dataset]),
    });
    return doc;
  }
  for (const url of parts) await pod.fetch(url, { method: "PUT", body: "" });
  await writeDocument(pod);
  await access(DOC);
  await access(layout.container);
  if (ownChildren) for (const url of parts.slice(1)) await access(url);
  const fetch = vi.fn<typeof globalThis.fetch>(async (url, init) => {
    const response = await pod.fetch(url, init);
    if (model === "wac" || String(url).endsWith(suffix)) return response;
    const headers = new Headers(response.headers);
    headers.set("link", `<${String(url)}.acr>; rel="${ACP}accessControl"`);
    return new Response(response.body, { status: response.status, headers });
  });
  const session: SharingSession = { fetch, storageUrl: ROOT, webId: ALICE };
  const load = () => loadDocumentSharing(session, DOC);
  const writes = () =>
    fetch.mock.calls.filter(([, init]) => init?.method === "PUT").map(([url]) => String(url));
  const roles = async (url: string) => {
    const state = (await loadSharing(session, url)).state;
    return [state.people.map(({ webId, role }) => [webId, role]), state.link];
  };
  return {
    pod,
    session,
    fetch,
    load,
    access,
    writes,
    roles,
    suffix,
    writeDocument: (links?: Parameters<typeof writeDocument>[1]) => writeDocument(pod, links),
  };
}
const select = (state: SharingSelection, role: SharingRole = "viewer"): SharingSelection => ({
  ...state,
  people: [...state.people, { webId: BOB, role }],
});

async function modesForBob(session: SharingSession, url: string) {
  const access = await readAccessModes(url, { fetch: session.fetch, root: ROOT, kind: "resource" });
  return access.resource
    .find(({ agent }) => agent.type === "webid" && agent.id === BOB)
    ?.modes.slice()
    .sort();
}

for (const model of ["wac", "acp"] as const) {
  it(`leaves an inherited document role locked when the folder could grant Append on ${model}`, async () => {
    const env = await setup(model);
    await env.access(`${ROOT}docs/`, [[BOB, ["Read"]]]);
    await env.pod.fetch(DOC + env.suffix, { method: "DELETE" });
    await env.access(layout.container, [[BOB, ["Read"]]]);
    const before = await env.load();
    expect(before.state.people.find((p) => p.webId === BOB)).toMatchObject({
      inherited: true,
      role: "viewer",
    });
    const desired = {
      ...before.state,
      people: before.state.people.map((p) =>
        p.webId === BOB ? { ...p, role: "commenter" as const } : p,
      ),
    };
    env.fetch.mockClear();
    await expect(applyDocumentSharing(env.session, before, desired)).rejects.toThrow(
      "Inherited access",
    );
    expect(env.writes()).toEqual([]);
    expect(await modesForBob(env.session, layout.comments)).toEqual(["read"]);
  });
  it.each([
    "own",
    "inherited",
    "missing",
  ])(`only a Commenter can add to the comments folder without editing the document (${model}, %s)`, async (policy) => {
    const env = await setup(model, policy === "own");
    if (policy === "missing") await env.pod.fetch(layout.comments, { method: "DELETE" });
    const before = await env.load();
    expect(before.needsSave).toBeUndefined();
    const choice = select(before.state, "commenter");
    const shared = await applyDocumentSharing(env.session, before, choice);
    expect(shared.notice).toBeUndefined();
    const reopened = await env.load();
    expect(reopened.state.people).toContainEqual(
      expect.objectContaining({ webId: BOB, role: "commenter" }),
    );
    const comment = layout.comments + "first.ttl";
    const update = layout.updateLog + "next.ttl";
    for (const url of [comment, update]) await env.pod.fetch(url, { method: "PUT", body: "" });
    for (const url of [DOC, ...parts, comment, update])
      expect(await modesForBob(env.session, url), url).toEqual(
        url === layout.comments ? ["append", "read"] : ["read"],
      );
    // Keep his role across an unrelated edit, then downgrade, elevate and remove him entirely.
    const extra = {
      ...choice,
      people: [...choice.people, { webId: CAROL, role: "viewer" as const }],
    };
    const added = await applyDocumentSharing(env.session, reopened, extra);
    expect(await modesForBob(env.session, layout.comments)).toEqual(["append", "read"]);
    const reader = await applyDocumentSharing(env.session, added, select(before.state));
    expect(await modesForBob(env.session, layout.comments)).toEqual(["read"]);
    const editor = await applyDocumentSharing(env.session, reader, select(before.state, "editor"));
    expect(await modesForBob(env.session, DOC)).toContain("write");
    const reduced = await applyDocumentSharing(env.session, editor, choice);
    expect(await modesForBob(env.session, DOC)).toEqual(["read"]);
    expect(await modesForBob(env.session, layout.comments)).toEqual(["append", "read"]);
    expect(await modesForBob(env.session, comment)).toEqual(["read"]);
    await applyDocumentSharing(env.session, reduced, before.state);
    for (const url of [DOC, ...parts, comment, update])
      expect(await modesForBob(env.session, url), url).toBeUndefined();
  });

  it(`refuses a comments folder granting Append on the comments themselves on ${model}`, async () => {
    const env = await setup(model);
    await env.access(layout.comments, [[BOB, ["Read", "Append"]]]);
    env.fetch.mockClear();
    await expect(env.load()).rejects.toThrow();
    expect(env.writes()).toEqual([]);
  });

  it(`does not grant access to a comments folder replaced since the dialog opened on ${model}`, async () => {
    const env = await setup(model);
    const before = await env.load();
    await env.access(layout.comments, [[CAROL, ["Read"]]]);
    env.fetch.mockClear();
    await expect(
      applyDocumentSharing(env.session, before, select(before.state, "commenter")),
    ).rejects.toThrow(SharingRefreshError);
    expect(env.writes()).not.toContain(layout.comments + env.suffix);
    expect(env.writes()).not.toContain(DOC + env.suffix);
    for (const url of [DOC, ...parts])
      expect(await modesForBob(env.session, url), url).toBeUndefined();
  });

  it(`refuses a new comment folder if the document points to another part on ${model}`, async () => {
    const env = await setup(model);
    await env.writeDocument({ ...layout, comments: layout.updateLog });
    env.fetch.mockClear();
    await expect(env.load()).rejects.toThrow(NOT_A_COMPANION);
    expect(env.writes()).toEqual([]);
  });

  it(`takes back the comment grant if the entry point refuses the save on ${model}`, async () => {
    const env = await setup(model);
    const before = await env.load();
    let refused = false;
    const fetch: typeof globalThis.fetch = async (url, init) => {
      if (url === DOC + env.suffix && init?.method === "PUT") {
        refused = true;
        return new Response(null, { status: 403 });
      }
      return env.session.fetch(url, init);
    };
    await expect(
      applyDocumentSharing({ ...env.session, fetch }, before, select(before.state, "commenter")),
    ).rejects.toThrow(SharingRefreshError);
    expect(refused).toBe(true);
    for (const url of [DOC, ...parts])
      expect(await modesForBob(env.session, url), url).toBeUndefined();
  });
}

it.each([
  "wac",
  "acp",
] as const)("shares all inherited parts as Viewer/Editor and revokes people/public access with %s", async (model) => {
  const env = await setup(model);
  let snapshot = await env.load();
  expect(snapshot.needsSave).toBeUndefined();
  for (const role of ["viewer", "editor"] as const) {
    const selection = {
      ...select(
        { ...snapshot.state, people: snapshot.state.people.filter((p) => p.webId !== BOB) },
        role,
      ),
      link: role,
      public: "viewer",
    } as const;
    env.fetch.mockClear();
    snapshot = await applyDocumentSharing(env.session, snapshot, selection);
    expect(snapshot.notice).toBeUndefined();
    expect(env.writes()).toEqual([`${layout.container}${env.suffix}`, `${DOC}${env.suffix}`]);
    for (const url of [DOC, ...parts])
      expect(await env.roles(url)).toEqual([
        [
          [ALICE, "owner"],
          [BOB, role],
        ],
        role,
      ]);
    // Inheriting children keep inheriting; only the two root targets get policies.
    for (const url of parts.slice(1))
      expect((await env.pod.fetch(`${url}${env.suffix}`)).status).toBe(404);
  }
  env.fetch.mockClear();
  snapshot = await applyDocumentSharing(env.session, snapshot, {
    ...snapshot.state,
    people: snapshot.state.people.filter((p) => p.webId !== BOB),
    link: "none",
    public: "none",
  });
  expect(env.writes()).toEqual([`${DOC}${env.suffix}`, `${layout.container}${env.suffix}`]);
  for (const url of [DOC, ...parts])
    expect(await env.roles(url)).toEqual([[[ALICE, "owner"]], "none"]);
  env.fetch.mockClear();
  await applyDocumentSharing(env.session, snapshot, snapshot.state);
  expect(env.writes()).toEqual([]);
});

it.each([
  "wac",
  "acp",
] as const)("repairs legacy own sub-container policies with %s", async (model) => {
  const env = await setup(model, true);
  await env.access(DOC, [
    [BOB, ["Read", "Write"]],
    [PUBLIC, ["Read"]],
  ]);
  const snapshot = await env.load();
  expect(snapshot).toMatchObject({
    notice: expect.stringContaining(DOCUMENT_PARTS_DIFFER),
    needsSave: true,
  });
  expect(snapshot.state.people.find((p) => p.webId === BOB)?.role).toBe("editor");
  env.fetch.mockClear();
  const result = await applyDocumentSharing(env.session, snapshot, snapshot.state);
  expect(result.notice).toBeUndefined();
  expect(env.writes()).toEqual(
    (model === "wac" ? [layout.container, ...parts.slice(1)] : [layout.container]).map(
      (url) => `${url}${env.suffix}`,
    ),
  );
  for (const url of parts)
    expect(await env.roles(url)).toEqual([
      [
        [ALICE, "owner"],
        [BOB, "editor"],
      ],
      "viewer",
    ]);
  const raised = await applyDocumentSharing(env.session, result, {
    ...result.state,
    link: "editor",
  });
  const lowered = await applyDocumentSharing(env.session, raised, {
    ...raised.state,
    people: raised.state.people.map((p) => (p.webId === BOB ? { ...p, role: "viewer" } : p)),
    link: "viewer",
  });
  const removed = await applyDocumentSharing(env.session, lowered, {
    ...lowered.state,
    people: lowered.state.people.filter((p) => p.webId !== BOB),
    link: "none",
    public: "none",
  });
  expect(removed.needsSave).toBeUndefined();
  for (const url of [DOC, ...parts])
    expect(await env.roles(url)).toEqual([[[ALICE, "owner"]], "none"]);
});

it("handles mixed additions and revocations without granting the entry point early", async () => {
  const env = await setup();
  let snapshot = await env.load();
  snapshot = await applyDocumentSharing(env.session, snapshot, select(snapshot.state, "editor"));
  env.fetch.mockClear();
  await applyDocumentSharing(env.session, snapshot, {
    ...snapshot.state,
    people: [
      ...snapshot.state.people.filter((p) => p.webId !== BOB),
      { webId: CAROL, role: "viewer" },
    ],
  });
  expect(env.writes()).toEqual([`${DOC}.acl`, `${layout.container}.acl`, `${DOC}.acl`]);
});

it.each([
  "grant",
  "revoke",
] as const)("reports a second-target failure during %s and repairs after Retry reloads", async (direction) => {
  const env = await setup();
  let snapshot = await env.load();
  if (direction === "revoke")
    snapshot = await applyDocumentSharing(env.session, snapshot, select(snapshot.state));
  const selection =
    direction === "grant"
      ? select(snapshot.state)
      : { ...snapshot.state, people: snapshot.state.people.filter((p) => p.webId !== BOB) };
  const failed = direction === "grant" ? DOC : layout.container;
  const fetch: typeof globalThis.fetch = (url, init) =>
    init?.method === "PUT" && url === `${failed}.acl`
      ? Promise.resolve(new Response(null, { status: 503 }))
      : env.session.fetch(url, init);
  const error = await applyDocumentSharing({ ...env.session, fetch }, snapshot, selection).catch(
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(SharingRefreshError);
  expect(error).toMatchObject({ message: expect.stringContaining(`Not confirmed: ${failed}`) });
  expect((error as Error).message).toContain(
    direction === "grant" ? "companion access matches" : "document access reduced",
  );
  expect((error as Error).message).toContain("Retry");
  // A grant whose document write failed reverts the companion it already widened.
  if (direction === "grant") {
    expect((error as Error).message).toContain(
      "Access added to the document's other parts was reverted.",
    );
    expect(await env.roles(layout.container)).toEqual([[[ALICE, "owner"]], "none"]);
  }
  const fresh = await env.load();
  expect(fresh.needsSave).toBe(direction === "grant" ? undefined : true);
  // Revoke already reduced the doc; grant needs the original selection again.
  const repaired = await applyDocumentSharing(env.session, fresh, selection);
  expect(repaired.needsSave).toBeUndefined();
});

it("stops on the first failed target, with no doc grant", async () => {
  const env = await setup();
  const snapshot = await env.load();
  const fetch: typeof globalThis.fetch = (url, init) =>
    init?.method === "PUT"
      ? Promise.resolve(new Response(null, { status: 503 }))
      : env.session.fetch(url, init);
  await expect(
    applyDocumentSharing({ ...env.session, fetch }, snapshot, select(snapshot.state)),
  ).rejects.toThrow("Confirmed: no targets");
  expect(await env.roles(DOC)).toEqual([[[ALICE, "owner"]], "none"]);
});

it("refuses partial folder scopes rather than hiding or weakening them", async () => {
  const env = await setup();
  const doc = await env.access(layout.assets);
  authorization(doc, BOB, ["Read"]); // Resource only: no matching member grant.
  await env.pod.fetch(doc.source, {
    method: "PUT",
    headers: { "content-type": "text/turtle" },
    body: await serialize([...doc.dataset]),
  });
  await expect(env.load()).rejects.toMatchObject({ cause: { code: "partial-scope" } });
  expect(env.writes()).toEqual([]);
});

it("skips absent lazy containers but fails closed on unreadable parts", async () => {
  const env = await setup();
  await env.pod.fetch(layout.versions, { method: "DELETE" });
  expect((await env.load()).companions).toHaveLength(4);
  const fetch: typeof globalThis.fetch = (url, init) =>
    url === layout.assets && init?.method === "HEAD"
      ? Promise.resolve(new Response(null, { status: 403 }))
      : env.session.fetch(url, init);
  await expect(loadDocumentSharing({ ...env.session, fetch }, DOC)).rejects.toThrow(
    `Couldn't check document part ${layout.assets}`,
  );
});

it("requires ownership of the entry point and every companion and preflights immutable rows", async () => {
  const env = await setup();
  const snapshot = await env.load();
  await expect(
    applyDocumentSharing(env.session, { ...snapshot, canManage: false }, snapshot.state),
  ).rejects.toThrow("Only an owner");
  await expect(
    applyDocumentSharing(
      env.session,
      { ...snapshot, canManage: false, readOnly: "Read only" },
      snapshot.state,
    ),
  ).rejects.toThrow("Read only");
  await env.access(layout.comments, [[CAROL, ["Read", "Write", "Control"]]]);
  await expect(applyDocumentSharing(env.session, await env.load(), snapshot.state)).rejects.toThrow(
    "Owner rows are read-only",
  );
  expect(env.writes()).toEqual([]);
  const other = await loadDocumentSharing({ ...env.session, webId: BOB }, DOC);
  expect(other).toMatchObject({
    canManage: false,
    readOnly: "Only an owner of every document part can change sharing.",
  });
});

it("checks the final access of skipped inheriting children and the main resource", async () => {
  const env = await setup();
  const snapshot = await env.load();
  const fetch: typeof globalThis.fetch = async (url, init) => {
    const response = await env.session.fetch(url, init);
    if (init?.method === "PUT" && url === `${DOC}.acl`) await env.access(layout.assets); // Concurrent explicit override.
    return response;
  };
  await expect(
    applyDocumentSharing({ ...env.session, fetch }, snapshot, select(snapshot.state)),
  ).rejects.toThrow("Document sharing is incomplete");
});

it("reports a main-resource read-back mismatch rather than claiming success", async () => {
  const env = await setup();
  const snapshot = await env.load();
  let checks = 0;
  const fetch: typeof globalThis.fetch = async (url, init) => {
    // Change the doc only when the whole-plan read starts, after its adapter verified it.
    if (url === DOC && init?.method === "HEAD" && ++checks === 3) await env.access(DOC);
    return env.session.fetch(url, init);
  };
  await expect(
    applyDocumentSharing({ ...env.session, fetch }, snapshot, select(snapshot.state)),
  ).rejects.toBeInstanceOf(SharingRefreshError);
});

it("uses folder accessTo+default modes for the companion", async () => {
  const env = await setup();
  const snapshot = await env.load();
  await applyDocumentSharing(env.session, snapshot, select(snapshot.state, "editor"));
  const url = `${layout.container}.acl`;
  const dataset = await parseRdf(await (await env.pod.fetch(url)).text(), "text/turtle", {
    baseIRI: url,
  });
  const bob = [...new AclResource(dataset, DataFactory).authorizations].find((a) =>
    a.agent.has(BOB),
  );
  expect(bob).toMatchObject({ accessTo: layout.container, default: layout.container });
  expect([...(bob as NonNullable<typeof bob>).mode].sort()).toEqual(
    ["Append", "Read", "Write"].map((mode) => `http://www.w3.org/ns/auth/acl#${mode}`),
  );
});

it("normalises the public-only presentation of anonymous Viewer", async () => {
  const env = await setup();
  const snapshot = await env.load();
  const result = await applyDocumentSharing(env.session, snapshot, {
    ...snapshot.state,
    link: "none",
    public: "viewer",
  });
  expect(result.state.link).toBe("viewer");
  expect(result.needsSave).toBeUndefined();
});

it("refuses an access document that changes while loading the companion tree", async () => {
  const env = await setup();
  let gets = 0;
  const fetch: typeof globalThis.fetch = async (url, init) => {
    if (url === `${layout.container}.acl` && (init?.method ?? "GET") === "GET" && ++gets === 2)
      await env.access(layout.container, [[BOB, ["Read"]]]);
    return env.session.fetch(url, init);
  };
  await expect(loadDocumentSharing({ ...env.session, fetch }, DOC)).rejects.toThrow(
    "Sharing changed while it was being saved",
  );
});

it("does not refresh a child's snapshot over a concurrent own-policy edit", async () => {
  const env = await setup("acp", true);
  const snapshot = await env.load();
  const fetch: typeof globalThis.fetch = async (url, init) => {
    const response = await env.session.fetch(url, init);
    if (url === `${layout.container}.acr` && init?.method === "PUT")
      await env.access(layout.assets, [[CAROL, ["Read"]]]);
    return response;
  };
  await expect(
    applyDocumentSharing({ ...env.session, fetch }, snapshot, select(snapshot.state)),
  ).rejects.toThrow(`Not confirmed: ${layout.assets}`);
  expect((await env.roles(layout.assets))[0]).toContainEqual([CAROL, "viewer"]);
  expect((await env.roles(DOC))[0]).not.toContainEqual([BOB, "viewer"]);
});

it("stops a revoke on the entry point before touching companions", async () => {
  const env = await setup();
  let snapshot = await env.load();
  snapshot = await applyDocumentSharing(env.session, snapshot, select(snapshot.state));
  const fetch: typeof globalThis.fetch = (url, init) =>
    init?.method === "PUT"
      ? Promise.resolve(new Response(null, { status: 403 }))
      : env.session.fetch(url, init);
  await expect(
    applyDocumentSharing({ ...env.session, fetch }, snapshot, {
      ...snapshot.state,
      people: snapshot.state.people.filter((p) => p.webId !== BOB),
    }),
  ).rejects.toThrow(`Confirmed: no targets. Not confirmed: ${DOC}`);
  expect((await env.roles(layout.container))[0]).toContainEqual([BOB, "viewer"]);
});

it("keeps external ACP inheritance immutable on explicit children", async () => {
  const env = await setup("acp", true);
  await env.access(`${ROOT}docs/`, [[CAROL, ["Read"]]]);
  const snapshot = await env.load();
  await expect(
    applyDocumentSharing(env.session, snapshot, {
      ...snapshot.state,
      people: snapshot.state.people.filter((p) => p.webId !== CAROL),
    }),
  ).rejects.toThrow("Inherited access must be changed at its source");
  expect(env.writes()).toEqual([]);
});

it("preserves external people/public inheritance while editing child contributions", async () => {
  const env = await setup("acp", true);
  await env.access(`${ROOT}docs/`, [
    [CAROL, ["Read"]],
    [PUBLIC, ["Read"]],
  ]);
  const snapshot = await env.load();
  const result = await applyDocumentSharing(env.session, snapshot, select(snapshot.state));
  expect(result.state.people.find((p) => p.webId === CAROL)).toMatchObject({
    inherited: true,
    role: "viewer",
  });
  expect(result.state.general.inherited).toBe(true);
});

it.each([
  "main",
  "companion",
] as const)("checks final semantic access even when the %s validator is incorrectly reused", async (target) => {
  const env = await setup();
  const snapshot = await env.load();
  const url = target === "main" ? `${DOC}.acl` : `${layout.container}.acl`;
  const original = await (await env.pod.fetch(url)).text();
  let wroteDoc = false;
  let readsAfterWrite = 0;
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const response = await env.session.fetch(input, init);
    if (input === `${DOC}.acl` && init?.method === "PUT") wroteDoc = true;
    if (
      input === url &&
      (init?.method ?? "GET") === "GET" &&
      wroteDoc &&
      ++readsAfterWrite >= (target === "main" ? 2 : 1)
    )
      return new Response(original, { headers: response.headers });
    return response;
  };
  const error = await applyDocumentSharing(
    { ...env.session, fetch },
    snapshot,
    select(snapshot.state),
  ).catch((reason: unknown) => reason);
  expect(error).toMatchObject({
    message: expect.stringContaining("Not confirmed: final verification"),
    cause: { message: "Current document parts do not all match the selected access." },
  });
});

it("materialises a companion policy that previously inherited from outside the tree", async () => {
  const env = await setup("wac", true);
  await env.access(`${ROOT}docs/`);
  await env.pod.fetch(`${layout.container}.acl`, { method: "DELETE" });
  const snapshot = await env.load();
  const fresh = await applyDocumentSharing(env.session, snapshot, select(snapshot.state));
  expect(fresh.needsSave).toBeUndefined();
});

it.each([
  ["no ETag", null],
  ["a weak ETag", 'W/"weak"'],
] as const)("completes a save when the server answers PUT with %s (CSS)", async (_name, etag) => {
  const env = await setup();
  const fetch: typeof globalThis.fetch = async (url, init) => {
    const response = await env.session.fetch(url, init);
    if (init?.method !== "PUT") return response;
    const headers = new Headers(response.headers);
    if (etag) headers.set("etag", etag);
    else headers.delete("etag");
    return new Response(response.body, { status: response.status, headers });
  };
  const session = { ...env.session, fetch };
  let snapshot = await loadDocumentSharing(session, DOC);
  snapshot = await applyDocumentSharing(session, snapshot, select(snapshot.state));
  expect(snapshot.notice).toBeUndefined();
  for (const url of [DOC, ...parts])
    expect(await env.roles(url)).toEqual([
      [
        [ALICE, "owner"],
        [BOB, "viewer"],
      ],
      "none",
    ]);
  // A second save, and a revocation, still pin each reload.
  snapshot = await applyDocumentSharing(session, snapshot, {
    ...snapshot.state,
    people: snapshot.state.people.filter((p) => p.webId !== BOB),
  });
  for (const url of [DOC, ...parts])
    expect(await env.roles(url)).toEqual([[[ALICE, "owner"]], "none"]);
});

it("still refuses a concurrent change after an ETag-less PUT once the reload is pinned", async () => {
  const env = await setup();
  const acl = `${layout.container}.acl`;
  let written = false;
  let edited = false;
  const fetch: typeof globalThis.fetch = async (url, init) => {
    const response = await env.session.fetch(url, init);
    const method = init?.method ?? "GET";
    if (String(url) === acl && method === "GET" && written && !edited) {
      // Someone else edits the companion policy right after our reload pinned it.
      edited = true;
      await env.access(layout.container, [[CAROL, ["Read"]]]);
    }
    if (method !== "PUT") return response;
    if (String(url) === acl) written = true;
    const headers = new Headers(response.headers);
    headers.delete("etag");
    return new Response(response.body, { status: response.status, headers });
  };
  const session = { ...env.session, fetch };
  const snapshot = await loadDocumentSharing(session, DOC);
  await expect(applyDocumentSharing(session, snapshot, select(snapshot.state))).rejects.toThrow(
    "Document sharing is incomplete",
  );
  expect(edited).toBe(true);
});

it("treats a member with its own policy as a document part", async () => {
  const env = await setup();
  const image = `${layout.assets}image.png`;
  await env.pod.fetch(image, {
    method: "PUT",
    body: "png",
    headers: { "content-type": "image/png" },
  });
  await env.access(image, [[BOB, ["Read", "Write"]]]);
  // A member that only inherits is not a separate part.
  await env.pod.fetch(`${layout.comments}inherits.ttl`, { method: "PUT", body: "" });
  const snapshot = await env.load();
  expect(snapshot).toMatchObject({
    notice: expect.stringContaining(DOCUMENT_PARTS_DIFFER),
    needsSave: true,
  });
  expect(snapshot.companions.map((part) => part.resource)).toEqual([...parts, image]);
  const result = await applyDocumentSharing(env.session, snapshot, snapshot.state);
  expect(result.notice).toBeUndefined();
  expect(await env.roles(image)).toEqual([[[ALICE, "owner"]], "none"]);
});

it("fails closed when a listed member cannot be checked", async () => {
  const env = await setup();
  const image = `${layout.assets}image.png`;
  await env.pod.fetch(image, {
    method: "PUT",
    body: "png",
    headers: { "content-type": "image/png" },
  });
  const failing = (match: (url: string, init?: RequestInit) => Response | undefined) =>
    loadDocumentSharing(
      {
        ...env.session,
        fetch: async (url, init) => match(String(url), init) ?? env.session.fetch(url, init),
      },
      DOC,
    );
  const message = `Couldn't check document part ${image}`;
  const head = (url: string, init?: RequestInit) => url === image && init?.method === "HEAD";
  await expect(
    failing((url, init) => (head(url, init) ? new Response(null, { status: 500 }) : undefined)),
  ).rejects.toThrow(message);
  await expect(
    failing((url, init) => (head(url, init) ? new Response(null) : undefined)),
  ).rejects.toThrow(message);
  await expect(
    failing((url, init) =>
      url === `${image}.acl` && init?.method === "HEAD"
        ? new Response(null, { status: 403 })
        : undefined,
    ),
  ).rejects.toThrow(message);
  const foreign = `${ROOT}docs/other.ttl`;
  await expect(
    failing((url, init) =>
      url === layout.assets && (init?.method ?? "GET") === "GET"
        ? new Response(`<> <http://www.w3.org/ns/ldp#contains> <${foreign}>.`, {
            headers: { "content-type": "text/turtle" },
          })
        : undefined,
    ),
  ).rejects.toThrow(`Couldn't check document part ${foreign}`);
});

it("refuses to check a companion tree with too many members", async () => {
  const env = await setup();
  for (let index = 0; index <= MAX_DOCUMENT_PARTS; index++)
    await env.pod.fetch(`${layout.assets}${index}.bin`, { method: "PUT", body: "" });
  await expect(env.load()).rejects.toThrow(TOO_MANY_PARTS);
});

// AUTHORED-BY Claude Opus 5.5
it("keeps sharing for a long-lived document whose update logs exceed the part cap", async () => {
  const env = await setup();
  const recovery = `${layout.container}updates-1700000000000/`;
  await env.pod.fetch(recovery, { method: "PUT", body: "" });
  for (let index = 0; index <= MAX_DOCUMENT_PARTS; index++)
    await env.pod.fetch(`${index % 2 ? layout.updateLog : recovery}${index}.bin`, {
      method: "PUT",
      body: "",
    });
  // Log entries are still checked one by one: a shared entry is still a part.
  const entry = `${layout.updateLog}7.bin`;
  await env.access(entry, [[BOB, ["Read"]]]);
  const snapshot = await env.load();
  expect(snapshot.companions.map((part) => part.resource)).toContain(entry);
  expect(snapshot.needsSave).toBe(true);
});

it("checks the companion tree's members concurrently, at most eight at a time", async () => {
  const env = await setup();
  for (let index = 0; index < 40; index++)
    await env.pod.fetch(`${layout.comments}${index}.ttl`, { method: "PUT", body: "" });
  let active = 0;
  let peak = 0;
  const fetch: typeof globalThis.fetch = async (url, init) => {
    if (init?.method !== "HEAD") return env.session.fetch(url, init);
    peak = Math.max(peak, ++active);
    await new Promise((resolve) => setTimeout(resolve, 1));
    try {
      return await env.session.fetch(url, init);
    } finally {
      active--;
    }
  };
  await loadDocumentSharing({ ...env.session, fetch }, DOC);
  expect(peak).toBeGreaterThan(1);
  expect(peak).toBeLessThanOrEqual(8);
});

it("decides the Share button from the entry point and companion root without walking the tree", async () => {
  const env = await setup();
  for (let index = 0; index < 20; index++)
    await env.pod.fetch(`${layout.updateLog}${index}.bin`, { method: "PUT", body: "" });
  env.fetch.mockClear();
  expect(await checkDocumentSharing(env.session, DOC)).toEqual({
    canManage: true,
    shared: "—",
  });
  const urls = env.fetch.mock.calls.map(([url]) => String(url));
  expect(urls.some((url) => url.startsWith(layout.updateLog))).toBe(false);
  expect(await checkDocumentSharing({ ...env.session, webId: BOB }, DOC)).toMatchObject({
    canManage: false,
  });
  await env.access(layout.container, [[CAROL, ["Read", "Write", "Control"]]]);
  const other = await checkDocumentSharing({ ...env.session, webId: CAROL }, DOC);
  expect(other).toEqual({ canManage: false });
});

const GROUP = "https://example.org/groups/team.ttl#group";
async function shareWithGroup(env: Awaited<ReturnType<typeof setup>>, url: string) {
  const result = await addGrant(
    [url],
    { agent: { type: "group", id: GROUP }, role: "viewer", inherited: false, source: "" },
    {
      fetch: env.session.fetch,
      root: ROOT,
      webId: ALICE,
      model: "wac",
      kind: url.endsWith("/") ? "folder" : "resource",
    },
  );
  expect(result.failed).toEqual([]);
}

it("reports group grants that differ between the document and its companion", async () => {
  const env = await setup();
  expect((await env.load()).notice).toBeUndefined();
  await shareWithGroup(env, layout.container);
  const snapshot = await env.load();
  expect(snapshot.notice).toContain(DOCUMENT_GROUPS_DIFFER);
  expect(snapshot.notice).toContain("Shared differently: the document folder");
  // Group differences are repaired from the Groups panel, not by the people Save.
  expect(snapshot.needsSave).toBeUndefined();
  await shareWithGroup(env, DOC);
  expect((await env.load()).notice).toBeUndefined();
  // People changes keep group rows on every part.
  const result = await applyDocumentSharing(env.session, await env.load(), select(snapshot.state));
  expect(result.notice).toBeUndefined();
});

it("includes every independently shared part as a group target, the entry point first", async () => {
  const env = await setup("wac", true);
  const snapshot = await env.load();
  expect(documentGroupTargets(snapshot)).toEqual([DOC, ...parts]);
  expect(documentGroupTargets({ ...snapshot, companions: undefined } as never)).toEqual([DOC]);
});

it.each([
  ["moved without its folder", { updateLog: `${ROOT}elsewhere/updates/` }],
  ["linking a part outside its folder", { ...layout, comments: `${ROOT}docs/comments/` }],
] as const)("refuses companion sharing for a document %s", async (_case, links) => {
  const env = await setup();
  await env.writeDocument(links);
  env.fetch.mockClear();
  await expect(env.load()).rejects.toThrow(NOT_A_COMPANION);
  expect(env.writes()).toEqual([]);
});

it("refuses companion sharing for a .ttl that is not a Docs document", async () => {
  const env = await setup();
  await env.pod.fetch(DOC, {
    method: "PUT",
    headers: { "content-type": "text/turtle" },
    body: '<#it> <http://purl.org/dc/terms/title> "Not a document".',
  });
  await expect(env.load()).rejects.toThrow(NOT_A_COMPANION);
});

it("accepts a legacy Docs document that records no companion links", async () => {
  const env = await setup();
  await env.writeDocument({});
  expect((await env.load()).needsSave).toBeUndefined();
  // Versions are lazy and older recovery logs may still be present.
  await env.pod.fetch(layout.versions, { method: "DELETE" });
  await env.pod.fetch(`${layout.container}updates-1700000000000/`, { method: "PUT", body: "" });
  expect((await env.load()).needsSave).toBeUndefined();
});

it.each([
  "missing update log",
  "unrelated root member",
])("refuses a linkless Docs document with an unconfirmed sibling folder (%s)", async (reason) => {
  const env = await setup();
  await env.writeDocument({});
  if (reason === "missing update log") await env.pod.fetch(layout.updateLog, { method: "DELETE" });
  else await env.pod.fetch(`${layout.container}budget.ttl`, { method: "PUT", body: "" });
  await expect(env.load()).rejects.toThrow(NOT_A_COMPANION);
  expect(env.writes()).toEqual([]);
});

it.each([
  "assets/",
  "assets/image.png",
])("requires the repair Save before rewriting %s with its own access", async (path) => {
  const env = await setup();
  const part = `${layout.container}${path}`;
  if (!part.endsWith("/"))
    await env.pod.fetch(part, {
      method: "PUT",
      body: "png",
      headers: { "content-type": "image/png" },
    });
  await env.access(part, [[CAROL, ["Read"]]]);
  const snapshot = await env.load();
  expect(snapshot.notice).toContain(`Shared differently: ${path}.`);
  env.fetch.mockClear();
  await expect(applyDocumentSharing(env.session, snapshot, select(snapshot.state))).rejects.toThrow(
    REPAIR_FIRST,
  );
  expect(env.writes()).toEqual([]);
  expect((await env.roles(part))[0]).toContainEqual([CAROL, "viewer"]);
  // The explicit repair, then the change.
  const repaired = await applyDocumentSharing(env.session, snapshot, snapshot.state);
  expect((await env.roles(part))[0]).not.toContainEqual([CAROL, "viewer"]);
  const shared = await applyDocumentSharing(env.session, repaired, select(repaired.state));
  expect(shared.needsSave).toBeUndefined();
});

it("reverts a widened companion grant when the document write fails", async () => {
  const env = await setup("wac", true);
  const snapshot = await env.load();
  const fetch: typeof globalThis.fetch = (url, init) =>
    init?.method === "PUT" && url === `${DOC}.acl`
      ? Promise.resolve(new Response(null, { status: 412 }))
      : env.session.fetch(url, init);
  const error = await applyDocumentSharing(
    { ...env.session, fetch },
    snapshot,
    select(snapshot.state, "editor"),
  ).catch((e: unknown) => e);
  expect((error as Error).message).toContain("was reverted");
  for (const url of [DOC, ...parts])
    expect(await env.roles(url)).toEqual([[[ALICE, "owner"]], "none"]);
});

it("reports a companion grant it could not revert", async () => {
  const env = await setup();
  const snapshot = await env.load();
  let companionWrites = 0;
  const fetch: typeof globalThis.fetch = (url, init) => {
    if (init?.method === "PUT" && url === `${DOC}.acl`)
      return Promise.resolve(new Response(null, { status: 503 }));
    if (init?.method === "PUT" && url === `${layout.container}.acl` && ++companionWrites > 1)
      return Promise.resolve(new Response(null, { status: 503 }));
    return env.session.fetch(url, init);
  };
  const error = await applyDocumentSharing(
    { ...env.session, fetch },
    snapshot,
    select(snapshot.state),
  ).catch((e: unknown) => e);
  expect((error as Error).message).toContain(
    `Access added to ${layout.container} could not be reverted; review it in Drive.`,
  );
});

import { DocumentCommentStore } from "../src/apps/docs/lib/model/comments";
import {
  afterCommentPosted,
  confirmCommentAccess,
} from "../src/apps/docs/lib/sharing/comment-access";

const quote = { exact: "Hello", prefix: "", suffix: "", start: "AA==", end: "AQ==" };
it("creates a private annotation ACL for the manager, reduces other editors to readers and only then attempts delivery", async () => {
  const env = await setup();
  await env.access(DOC, [[BOB, ["Read", "Write"]]]);
  await env.access(layout.comments, [[BOB, ["Read", "Write"]]]);
  const store = new DocumentCommentStore(layout.comments, DOC, env.fetch);
  const annotation = await store.create("Review", ALICE, quote, undefined, [ALICE, BOB, BOB]);
  const publicFetch = vi.fn();
  const session = {
    ...env.session,
    mode: "solid" as const,
    displayName: "Alice",
    subscribe: () => () => {},
    publicFetch,
  };
  const notify = vi.fn(async () => {
    expect(env.writes()).toContain(`${annotation.url}.acl`);
    return { delivered: false as const, inbox: null, reason: "no-inbox" as const };
  });
  const factory = vi.fn(() => notify);
  expect(await afterCommentPosted(session, DOC, annotation, true, factory)).toContain(
    "couldn't be delivered",
  );
  expect(factory).toHaveBeenCalledWith({
    webId: ALICE,
    fetch: publicFetch,
    ownStorageRoots: [env.session.storageUrl],
  });
  expect(notify).toHaveBeenCalledExactlyOnceWith(BOB, {
    actor: ALICE,
    type: "Create",
    object: annotation.url,
    target: DOC,
  });
  expect((await env.roles(annotation.url))[0]).toEqual(
    expect.arrayContaining([
      [ALICE, "owner"],
      [BOB, "viewer"],
    ]),
  );
  expect(await store.list()).toHaveLength(1);
  expect(env.fetch.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(1);
  const reply = await store.reply(annotation, "Done", ALICE, undefined, [BOB]);
  expect(await afterCommentPosted(session, DOC, reply, false, factory)).toBeUndefined();
  expect(notify).toHaveBeenCalledOnce();
});
it("verifies the distinct author's Write and owner's Control on an Append-provisioned child and refuses a missing owner", async () => {
  const env = await setup();
  await env.access(DOC, [[BOB, ["Read"]]]);
  const store = new DocumentCommentStore(layout.comments, DOC, env.fetch);
  const comment = await store.create("Request", BOB, quote);
  await env.access(comment.url, [[BOB, ["Read", "Write"]]]);
  await confirmCommentAccess(DOC, comment.url, { ...env.session, webId: BOB });
  expect(env.writes()).toEqual([]);
  await env.access(comment.url, [[BOB, ["Read", "Write", "Control"]]]);
  await expect(
    confirmCommentAccess(DOC, comment.url, { ...env.session, webId: BOB }),
  ).rejects.toThrow("confirm");
  expect(env.writes()).toEqual([]);
});

it("retains creator Write through document sharing, limits a new editor to Read on annotations and revokes a removed person", async () => {
  const env = await setup();
  const before = await env.load();
  const shared = await applyDocumentSharing(env.session, before, select(before.state, "viewer"));
  const store = new DocumentCommentStore(layout.comments, DOC, env.fetch);
  const comment = await store.create("Mine", BOB, quote);
  await env.access(comment.url, [[BOB, ["Read", "Write"]]]);
  const current = await env.load();
  expect(current.repairFirst).toBeUndefined();
  expect(current.needsSave).toBeUndefined();
  const next = await applyDocumentSharing(env.session, current, {
    ...shared.state,
    people: [...shared.state.people, { webId: CAROL, role: "editor" }],
  });
  expect((await env.roles(comment.url))[0]).toEqual(
    expect.arrayContaining([
      [ALICE, "owner"],
      [BOB, "editor"],
      [CAROL, "viewer"],
    ]),
  );
  await applyDocumentSharing(env.session, next, {
    ...next.state,
    people: next.state.people.filter((person) => person.webId !== BOB),
  });
  expect((await env.roles(comment.url))[0]).toEqual([
    [ALICE, "owner"],
    [CAROL, "viewer"],
  ]);
});

it("reports an inherited Append-only child's unconfirmed policy separately and suppresses delivery", async () => {
  const env = await setup();
  await env.access(DOC, [[BOB, ["Read"]]]);
  const store = new DocumentCommentStore(layout.comments, DOC, env.fetch);
  const annotation = await store.create("Saved", BOB, quote, undefined, [ALICE]);
  const publicFetch = vi.fn();
  const session = {
    ...env.session,
    webId: BOB,
    mode: "solid" as const,
    displayName: "Bob",
    subscribe: () => () => {},
    publicFetch,
  };
  expect(await afterCommentPosted(session, DOC, annotation, true)).toContain("owner needs to set");
  expect(publicFetch).not.toHaveBeenCalled();
  expect(env.writes()).toEqual([]);
  expect(await store.list()).toHaveLength(1);
});

it.each([
  false,
  true,
])("gives a named commenter Read throughout and Append only on the comments folder with own policies %s", async (own) => {
  const env = await setup("wac", own);
  const snapshot = await env.load();
  const shared = await applyDocumentSharing(
    env.session,
    snapshot,
    select(snapshot.state, "commenter"),
  );
  expect(shared.state.people.find((p) => p.webId === BOB)?.role).toBe("commenter");
  expect(shared.needsSave).toBeUndefined();
  const modes = async (url: string) => {
    const read = await readAccessModes(url, { fetch: env.fetch, root: ROOT });
    return {
      direct: read.resource.find((r) => r.agent.type === "webid" && r.agent.id === BOB)?.modes,
      members: read.members.find((r) => r.agent.type === "webid" && r.agent.id === BOB)?.modes,
    };
  };
  for (const url of [DOC, ...parts]) {
    expect(await modes(url)).toEqual({
      direct: url === layout.comments ? ["append", "read"] : ["read"],
      members: url === DOC ? undefined : ["read"],
    });
  }
  const reloaded = await env.load();
  expect(reloaded.state.people.find((p) => p.webId === BOB)?.role).toBe("commenter");
  const viewer = await applyDocumentSharing(env.session, reloaded, select(snapshot.state));
  expect(await modes(layout.comments)).toEqual({ direct: ["read"], members: ["read"] });
  expect(viewer.state.people.find((p) => p.webId === BOB)?.role).toBe("viewer");
  await applyDocumentSharing(env.session, viewer, snapshot.state);
  for (const url of [DOC, ...parts])
    expect(await modes(url)).toEqual({ direct: undefined, members: undefined });
});

it("recognises a folder whose commenter grant was made by the roles client", async () => {
  const env = await setup("wac");
  const start = await env.load();
  await applyDocumentSharing(env.session, start, select(start.state));
  const options = {
    kind: "document" as const,
    fetch: env.fetch,
    root: ROOT,
    webId: ALICE,
    model: "wac" as const,
    commentsContainer: layout.comments,
  };
  const current = await readGrants(DOC, options);
  const changes = current.grants.map((g) =>
    g.agent.type === "webid" && g.agent.id === BOB ? { ...g, role: "commenter" as const } : g,
  );
  const result = await setGrants([DOC], changes, { ...options, expected: current });
  expect(result.failed).toEqual([]);
  const modes = await readAccessModes(layout.comments, { root: ROOT, fetch: env.fetch });
  expect(modes.resource.find((r) => r.agent.type === "webid" && r.agent.id === BOB)?.modes).toEqual(
    ["append", "read"],
  );
  expect(modes.members.find((r) => r.agent.type === "webid" && r.agent.id === BOB)?.modes).toEqual([
    "read",
  ]);
  expect((await env.load()).state.people.find((p) => p.webId === BOB)?.role).toBe("commenter");
});

it("keeps existing commenters when editing people and link access", async () => {
  const env = await setup("wac");
  const start = await env.load();
  const one = await applyDocumentSharing(env.session, start, select(start.state, "commenter"));
  const both = await applyDocumentSharing(env.session, one, {
    ...one.state,
    people: [...one.state.people, { webId: CAROL, role: "commenter" }],
  });
  const roles = async () =>
    (await env.load()).state.people.filter((p) => p.webId !== ALICE).map((p) => p.role);
  expect(await roles()).toEqual(["commenter", "commenter"]);
  const linked = await applyDocumentSharing(env.session, both, {
    ...both.state,
    link: "viewer",
    public: "viewer",
  });
  expect(await roles()).toEqual(["commenter", "commenter"]);
  const editing = await applyDocumentSharing(env.session, linked, {
    ...linked.state,
    people: linked.state.people.map((p) => (p.webId === CAROL ? { ...p, role: "editor" } : p)),
  });
  expect(await roles()).toEqual(["commenter", "editor"]);
  const again = await applyDocumentSharing(env.session, editing, {
    ...one.state,
    link: "none",
    public: "none",
  });
  expect(await roles()).toEqual(["commenter"]);
  const count = env.writes().length;
  await applyDocumentSharing(env.session, again, again.state);
  expect(env.writes()).toHaveLength(count);
  await applyDocumentSharing(env.session, again, start.state);
  expect(await roles()).toEqual([]);
  for (const url of [DOC, ...parts])
    expect(await env.roles(url)).toEqual([[[ALICE, "owner"]], "none"]);
});

it("a concurrent commenter downgrade is respected during another change", async () => {
  const env = await setup();
  const start = await env.load();
  const before = await applyDocumentSharing(env.session, start, select(start.state, "commenter"));
  await applyDocumentSharing(env.session, await env.load(), select(start.state, "viewer"));
  await expect(
    applyDocumentSharing(env.session, before, {
      ...before.state,
      people: [...before.state.people, { webId: CAROL, role: "viewer" }],
    }),
  ).rejects.toBeInstanceOf(SharingRefreshError);
  const current = await env.load();
  expect(current.state.people.find((p) => p.webId === BOB)?.role).toBe("viewer");
  expect(current.state.people.some((p) => p.webId === CAROL)).toBe(false);
  expect(await env.roles(layout.comments)).toEqual([
    [
      [ALICE, "owner"],
      [BOB, "viewer"],
    ],
    "none",
  ]);
});

it("tells the owner of a comment right left behind by a lost reply, who can take it back or complete it", async () => {
  const env = await setup();
  const start = await env.load();
  const disconnected = {
    ...env.session,
    fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
      const result = await env.fetch(input, init);
      if (String(input) === `${layout.comments}.acl` && init?.method === "PUT" && result.ok)
        throw new TypeError("Offline");
      return result;
    },
  };
  await expect(
    applyDocumentSharing(disconnected, start, select(start.state, "commenter")),
  ).rejects.toBeInstanceOf(SharingRefreshError);
  const confirmed = await env.load();
  expect(confirmed.state.people.some((p) => p.webId === BOB)).toBe(false);
  // The comments folder may have kept it, so the owner is told and can save again.
  expect(confirmed.needsSave).toBe(true);
  expect(confirmed.notice).toContain("comments/");
  const repaired = await applyDocumentSharing(env.session, confirmed, confirmed.state);
  expect((await env.roles(layout.comments))[0]).toEqual([[ALICE, "owner"]]);
  const again = await applyDocumentSharing(
    env.session,
    repaired,
    select(repaired.state, "commenter"),
  );
  expect(again.state.people.find((p) => p.webId === BOB)?.role).toBe("commenter");
});

it("keeps other split folder permissions out of the comments role", async () => {
  const env = await setup();
  const original = await env.load();
  await applyDocumentSharing(env.session, original, select(original.state, "viewer"));
  for (const [target, who, right] of [
    [layout.comments, PUBLIC, "Append"],
    [layout.comments, BOB, "Write"],
    [layout.updateLog, BOB, "Append"],
  ] as const) {
    const doc = await env.access(target, [[who, ["Read"]]]);
    authorization(doc, who, [right]);
    await env.pod.fetch(doc.source, {
      method: "PUT",
      headers: { "content-type": "text/turtle" },
      body: await serialize([...doc.dataset]),
    });
    await expect(env.load()).rejects.toThrow();
    await env.pod.fetch(doc.source, { method: "DELETE" });
  }
});

it("repairs a comments folder granting extra editing without presenting it as comment access", async () => {
  const env = await setup();
  const start = await env.load();
  await applyDocumentSharing(env.session, start, select(start.state));
  await env.access(layout.comments, [[BOB, ["Read", "Write"]]]);
  const before = await env.load();
  expect(before.state.people.find((p) => p.webId === BOB)?.role).toBe("viewer");
  expect(before.needsSave).toBe(true);
  expect(before.repairFirst).toBe(true);
  const fresh = await applyDocumentSharing(env.session, before, before.state);
  expect(fresh.needsSave).toBeUndefined();
  expect((await env.roles(layout.comments))[0]).toContainEqual([BOB, "viewer"]);
});

it("checks inherited readers before changing any other part of sharing", async () => {
  const env = await setup();
  await env.access(`${ROOT}docs/`, [[BOB, ["Read"]]]);
  await env.access(layout.container, [[BOB, ["Read"]]]);
  await env.pod.fetch(`${DOC}.acl`, { method: "DELETE" });
  const before = await env.load();
  expect(before.state.people.find((p) => p.webId === BOB)?.inherited).toBe(true);
  const selection: SharingSelection = {
    ...before.state,
    people: [
      ...before.state.people.map((p) =>
        p.webId === BOB ? { ...p, role: "commenter" as const } : p,
      ),
      { webId: CAROL, role: "viewer" },
    ],
  };
  await expect(applyDocumentSharing(env.session, before, selection)).rejects.toThrow(/Inherited/);
  expect(env.writes()).toEqual([]);
});

it("requires a direct, independently verified comments policy for the same folder", () => {
  const resource = layout.comments;
  const acl = document("wac", false, resource);
  const capturing = (doc: typeof acl) => ({ resource, url: doc.source, dataset: doc.dataset });
  expect(() => verifyCommentAccess(layout.assets, capturing(acl), [])).toThrow(UNMAPPED);
  const acr = document("acp", false, resource);
  policy(acr, BOB, ["Read"]);
  expect(() => verifyCommentAccess(resource, capturing(acr), [])).toThrow(UNMAPPED);
  expect(() => verifyCommentAccess(resource, capturing(acl), [])).toThrow(UNMAPPED);
  const auth = authorization(acl, BOB, ["Read", "Append"]);
  expect(() => verifyCommentAccess(resource, capturing(acl), [])).toThrow(UNMAPPED);
  auth.default = resource;
  expect(() => verifyCommentAccess(resource, capturing(acl), [])).toThrow(UNMAPPED);
});

it("retains named commenters when an owner adds and then removes a group of editors", async () => {
  const env = await setup();
  const start = await env.load();
  const shared = await applyDocumentSharing(env.session, start, select(start.state, "commenter"));
  const access = shared.groupPart;
  if (!access) throw new Error("Expected a companion group policy");
  const cancel = new AbortController();
  await expect(access.change("not a group address", "viewer", cancel.signal)).rejects.toThrow();
  await access.change(GROUP, "editor", cancel.signal);
  const writes = env.writes().length;
  await access.change(GROUP, "editor", cancel.signal);
  expect(env.writes()).toHaveLength(writes);
  expect(await access.read(cancel.signal)).toContainEqual(
    expect.objectContaining({
      agent: { type: "group", id: GROUP },
      role: "editor",
    }),
  );
  await access.change(GROUP, null, cancel.signal);
  expect((await access.read()).some((row) => row.agent.type === "group")).toBe(false);
  expect((await env.load()).state.people.find((p) => p.webId === BOB)?.role).toBe("commenter");
  cancel.abort();
  await expect(access.change(GROUP, "viewer", cancel.signal)).rejects.toThrow();
  await env.access(layout.comments, [[BOB, ["Read"]]]);
  await expect(access.change(GROUP, "viewer", new AbortController().signal)).rejects.toThrow();
});

it("checks a posted comment and reply at their own addresses before offering another attempt", async () => {
  const env = await setup();
  let posts = 0;
  const send: typeof fetch = async (url, init) => {
    const answer = await env.fetch(url, init);
    if (init?.method !== "POST" || !answer.ok) return answer;
    if (++posts === 1) throw new TypeError("Disconnected");
    return new Response(null, { status: 503 });
  };
  const store = new DocumentCommentStore(layout.comments, DOC, send);
  const root = await store.create("Read this", ALICE, quote, undefined, [BOB, CAROL]);
  const reply = await store.reply(root, "Updated", BOB);
  const list = await store.list();
  expect(list).toEqual([{ root, replies: [reply] }]);
  expect(posts).toBe(2);
  expect(root.etag).toBeTruthy();
  expect(reply.etag).toBeTruthy();
});

it("accepts only the exact comment confirmed at the new address", async () => {
  const env = await setup();
  const send: typeof fetch = async (url, init) => {
    if (init?.method !== "POST") return env.fetch(url, init);
    const body = String(init.body).replace("Read this", "Different");
    const answer = await env.fetch(url, { ...init, body });
    expect(answer.ok).toBe(true);
    throw new TypeError("Disconnected");
  };
  const store = new DocumentCommentStore(layout.comments, DOC, send);
  await expect(store.create("Read this", ALICE, quote)).rejects.toThrow("Disconnected");
  expect((await store.list())[0]?.root.text).toBe("Different");
});
