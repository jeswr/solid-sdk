// AUTHORED-BY Claude Opus 5.6
// Requests for one exact file or folder (sst-c88c), stamped records (sst-50a2) and finding an owner
// that the server does not name.
import { DataFactory, Parser, Store } from "n3";
import { describe, expect, it, vi } from "vitest";
import {
  BOB,
  buildPod,
  CONTACTS_CLASS,
  decisionUrl,
  INBOX,
  OWNER,
  offer,
  POD,
  PREFIXES,
  RECORDS,
  REQUEST,
  REQUESTER,
  recordTurtle,
} from "../../test/requests/fixtures.js";
import type { PodStub } from "../../test/requests/pod-stub.js";
import { readGrants } from "../roles/client.js";
import { properties } from "../roles/rdf.js";
import {
  ACCM,
  AccessRequestError,
  auditClassApprovals,
  type Companion,
  type DecideOptions,
  DecisionPreviewConflictError,
  decide,
  listRequests,
  ODRL,
  PROJECTION_VERSION,
  previewDecision,
  RDF,
  type RequestMode,
  RequestTargetMissingError,
  request,
  requestedResources,
  SOLID,
} from "./index.js";
import { values } from "./rdf.js";

const ALICE = `${POD}contacts/alice.ttl`;
const REPORT = `${POD}docs/report.ttl`;
const FOLDER = `${POD}docs/`;
const PICTURE = `${POD}docs/media/plan.png`;
const EDITOR = ["append", "read", "write"];

/** The owner's Type Index says this IRI stands for a contact: it must never be asked. */
function decoyIndex(type: string) {
  const dataset = new Store();
  const reg = properties(DataFactory.blankNode(), dataset);
  reg.add(RDF.type, SOLID.TypeRegistration);
  reg.add(SOLID.forClass, type);
  reg.add(SOLID.instance, ALICE);
  return dataset;
}
const opts = (pod: PodStub, extra: Partial<DecideOptions> = {}): DecideOptions => ({
  fetch: pod.fetch,
  webId: OWNER,
  storage: POD,
  ...extra,
});
const writes = (pod: PodStub) =>
  pod.log.filter(({ method }) => method !== "GET" && method !== "HEAD");
async function asking(modes: string[] = ["read", "write"], target = REPORT) {
  const pod = buildPod();
  pod.seed(PICTURE, "picture");
  pod.seed(REQUEST, await offer([[target, modes]]));
  return pod;
}
const roleOf = async (pod: PodStub, url: string, agent = REQUESTER) =>
  (
    await readGrants(url, {
      fetch: pod.fetch,
      root: POD,
      kind: url.endsWith("/") ? "folder" : "resource",
    })
  ).grants.find((grant) => grant.agent.type === "webid" && grant.agent.id === agent)?.role;
const parse = (pod: PodStub, url: string) =>
  new Store(new Parser({ baseIRI: url }).parse(pod.body(url) as string));

describe("a request for one resource", () => {
  it("lists the resource, and approving shares exactly it and records what was asked", async () => {
    const pod = await asking();
    const options = opts(pod, { typeIndex: decoyIndex(REPORT) });
    const [entry] = await listRequests(options);
    expect(entry).toMatchObject({
      resources: [REPORT],
      modesByType: { [REPORT]: ["read", "write"] },
    });
    const expected = await previewDecision({ id: REQUEST }, { approve: true }, options);
    expect(expected.targets).toEqual([
      { url: REPORT, role: "editor", modes: EDITOR, dataTypes: [REPORT] },
    ]);
    expect(writes(pod)).toEqual([]);
    const result = await decide({ id: REQUEST }, { approve: true }, { ...options, expected });
    expect(result.choices?.targetRoles).toEqual({ [REPORT]: "editor" });
    expect(await roleOf(pod, REPORT)).toBe("editor");
    expect(await roleOf(pod, ALICE)).toBeUndefined();
    const record = await decisionUrl(pod, { asked: { [REPORT]: ["read", "write"] } });
    const [stored] = values(parse(pod, record), record, `${ACCM.ns}snapshot`);
    expect(JSON.parse(stored as string)).toMatchObject({
      projection: PROJECTION_VERSION,
      asked: { [REPORT]: ["read", "write"] },
    });
  });

  it("shares no more than was asked for, and no more than the owner chose", async () => {
    const viewer = await asking(["read"]);
    await decide({ id: REQUEST }, { approve: true, role: "editor" }, opts(viewer));
    expect(await roleOf(viewer, REPORT)).toBe("viewer");
    const narrowed = await asking(["read", "write"]);
    await decide({ id: REQUEST }, { approve: true, role: "viewer" }, opts(narrowed));
    expect(await roleOf(narrowed, REPORT)).toBe("viewer");
  });

  it("shares a folder as a folder", async () => {
    const pod = await asking(["read"], FOLDER);
    const preview = await previewDecision({ id: REQUEST }, { approve: true }, opts(pod));
    expect(preview.targets.map(({ url }) => url)).toEqual([FOLDER]);
    await decide({ id: REQUEST }, { approve: true }, { ...opts(pod), expected: preview });
    expect(await roleOf(pod, FOLDER)).toBe("viewer");
  });

  it("denies one, changing nobody's access", async () => {
    const pod = await asking();
    const before = pod.body(`${REPORT}.acl`);
    expect((await decide({ id: REQUEST }, { approve: false }, opts(pod))).status).toBe("denied");
    expect(pod.body(`${REPORT}.acl`)).toBe(before);
  });

  it.each([
    ["the storage root", POD],
    ["the owner's settings", `${POD}settings/publicTypeIndex.ttl`],
    ["the settings folder", `${POD}settings/`],
    ["settings by another spelling", `${POD}Settings/x.ttl`],
    ["an ACL", `${REPORT}.acl`],
    ["an ACR", `${REPORT}.acr`],
    ["metadata", `${REPORT}.meta`],
    ["an encoded slash", `${POD}docs%2Freport.ttl`],
    ["an encoded dot segment", `${POD}docs/%2e%2e/contacts/alice.ttl`],
    ["a dot segment", `${POD}docs/../contacts/alice.ttl`],
    ["a query", `${REPORT}?x=1`],
    ["a fragment", `${REPORT}#it`],
    ["the owner's profile", `${POD}profile/card`],
    ["the profile folder", `${POD}profile/`],
    ["the inbox", INBOX],
    ["the inbox by another spelling", `${POD}Inbox/`],
    ["the inbox without its slash", `${POD}inbox`],
    ["the request itself", REQUEST],
    ["another host", "https://other.example/docs/report.ttl"],
    ["the same host by plain HTTP", "http://pod.example/docs/report.ttl"],
  ])("refuses %s without writing", async (_, target) => {
    const pod = await asking(["read", "write"], target);
    for (const run of [previewDecision, decide])
      await expect(run({ id: REQUEST }, { approve: true }, opts(pod))).rejects.toThrow();
    expect(writes(pod)).toEqual([]);
  });

  it("refuses another person's pod on the same host", async () => {
    const root = `${POD}alice/`;
    const id = `${root}inbox/r.ttl`;
    const pod = buildPod();
    pod.seed(id, await offer([[`${POD}mallory/diary.ttl`, ["read"]]], { id }));
    pod.seed(`${POD}mallory/diary.ttl`, "");
    pod.seed(`${root}.acl`, pod.body(`${POD}.acl`) as string);
    await expect(
      decide({ id }, { approve: true }, { ...opts(pod), storage: root, typeIndex: new Store() }),
    ).rejects.toThrow();
    expect(writes(pod)).toEqual([]);
  });

  it("allows a profile outside the storage, whose path means nothing here", async () => {
    const pod = await asking(["read"], `${POD}profile/card`);
    pod.delete(REQUEST);
    const target = `${POD}people/card`;
    pod.seed(target, "");
    pod.seed(REQUEST, await offer([[target, ["read"]]]));
    const webId = "https://id.example/people/card#me";
    pod.seed(`${POD}.acl`, (pod.body(`${POD}.acl`) as string).replaceAll(OWNER, webId));
    const preview = await previewDecision(
      { id: REQUEST },
      { approve: true },
      { ...opts(pod), webId },
    );
    expect(preview.targets.map(({ url }) => url)).toEqual([target]);
  });

  it("keeps a declared class's meaning when a resource is named beside it", async () => {
    const pod = buildPod();
    pod.seed(
      REQUEST,
      await offer(
        [
          [CONTACTS_CLASS, ["read"]],
          [REPORT, ["read", "write"]],
        ],
        { classes: [CONTACTS_CLASS] },
      ),
    );
    const [entry] = await listRequests(opts(pod));
    expect(entry).not.toHaveProperty("resources");
    const companions = vi.fn();
    const preview = await previewDecision(
      { id: REQUEST },
      { approve: true },
      opts(pod, { companions }),
    );
    expect(preview.targets.map(({ url, role }) => [url, role])).toEqual([
      [ALICE, "viewer"],
      [`${POD}contacts/carol.ttl`, "viewer"],
    ]);
    expect(companions).not.toHaveBeenCalled();
    await expect(
      previewDecision({ id: REQUEST }, { approve: true, dataTypes: [REPORT] }, opts(pod)),
    ).rejects.toThrow("subset");
    expect(requestedResources({ dataTypes: [REPORT] }, POD)).toEqual([]);
  });

  it("refuses what is no longer there, at the preview and between it and the approval", async () => {
    const missing = await asking(["read"], `${POD}docs/gone.ttl`);
    await expect(
      previewDecision({ id: REQUEST }, { approve: true }, opts(missing)),
    ).rejects.toThrow(RequestTargetMissingError);
    const pod = await asking(["read"]);
    const expected = await previewDecision({ id: REQUEST }, { approve: true }, opts(pod));
    pod.delete(REPORT);
    await expect(
      decide({ id: REQUEST }, { approve: true }, opts(pod, { expected })),
    ).rejects.toMatchObject({ name: "RequestTargetMissingError", target: REPORT });
    expect(writes(pod)).toEqual([]);
  });

  it.each([
    ["target", () => offer([[ALICE, ["read"]]])],
    ["modes", () => offer([[REPORT, ["read", "write"]]])],
    ["requester", () => offer([[REPORT, ["read"]]], { agent: BOB })],
    [
      "class",
      () =>
        offer(
          [
            [REPORT, ["read"]],
            [CONTACTS_CLASS, ["read"]],
          ],
          { classes: [CONTACTS_CLASS] },
        ),
    ],
  ])("refuses an approval once the request's %s changed after the preview", async (_, body) => {
    const pod = await asking(["read"]);
    const expected = await previewDecision({ id: REQUEST }, { approve: true }, opts(pod));
    pod.seed(REQUEST, await body());
    await expect(
      decide({ id: REQUEST }, { approve: true }, opts(pod, { expected })),
    ).rejects.toThrow(DecisionPreviewConflictError);
    expect(writes(pod)).toEqual([]);
  });
});

describe("the files an app adds to an approved resource", () => {
  it("shares, records and replays them with the resource, never wider than it", async () => {
    const pod = await asking(["read", "write"]);
    pod.seed(`${POD}docs/files/`, "");
    const companions = vi.fn(
      async (): Promise<Companion[]> => [
        { url: `${POD}docs/files/`, role: "editor" },
        { url: PICTURE, role: "viewer" },
        { url: PICTURE, role: "editor" },
        { url: REPORT, role: "viewer" },
        { url: `${POD}docs/media/deleted.png`, role: "viewer" },
      ],
    );
    const expected = await previewDecision(
      { id: REQUEST },
      { approve: true },
      opts(pod, { companions }),
    );
    expect(companions).toHaveBeenCalledExactlyOnceWith(REPORT, "editor");
    expect(expected.targets.map(({ url, role, dataTypes }) => [url, role, dataTypes])).toEqual([
      [`${POD}docs/files/`, "editor", [REPORT]],
      [PICTURE, "viewer", [REPORT]],
      [REPORT, "editor", [REPORT]],
    ]);
    // A picture added to the document since the owner looked is shown to them first.
    await expect(
      decide({ id: REQUEST }, { approve: true }, opts(pod, { expected })),
    ).rejects.toThrow(DecisionPreviewConflictError);
    const done = await decide(
      { id: REQUEST },
      { approve: true },
      opts(pod, { companions, expected }),
    );
    expect(await roleOf(pod, PICTURE)).toBe("viewer");
    expect(await roleOf(pod, `${POD}docs/files/`)).toBe("editor");
    const grant = parse(pod, done.grantUrl as string);
    expect(
      new Set(grant.getObjects(null, `${ODRL.ns}target`, null).map(({ value }) => value)),
    ).toEqual(new Set([REPORT, PICTURE, `${POD}docs/files/`]));
    // The finished decision is replayed from its record, whatever the app says by then.
    companions.mockClear();
    await decide({ id: REQUEST }, { approve: true }, opts(pod, { companions }));
    expect(companions).not.toHaveBeenCalled();
  });

  it("gives a viewer nothing to edit", async () => {
    const pod = await asking(["read", "write"]);
    const { targets } = await previewDecision(
      { id: REQUEST },
      { approve: true, role: "viewer" },
      opts(pod, { companions: async () => [{ url: PICTURE, role: "editor" }] }),
    );
    expect(targets.map(({ role }) => role)).toEqual(["viewer", "viewer"]);
  });

  it("adds up what two asked-for files need of one another", async () => {
    const pod = buildPod();
    pod.seed(
      REQUEST,
      await offer([
        [ALICE, ["read"]],
        [REPORT, ["read", "write"]],
      ]),
    );
    const { targets } = await previewDecision(
      { id: REQUEST },
      { approve: true },
      opts(pod, {
        companions: async (url) => (url === REPORT ? [{ url: ALICE, role: "editor" }] : []),
      }),
    );
    expect(targets).toEqual([
      { url: ALICE, role: "editor", modes: EDITOR, dataTypes: [ALICE, REPORT] },
      { url: REPORT, role: "editor", modes: EDITOR, dataTypes: [REPORT] },
    ]);
  });

  it.each([
    ["outside the storage", "https://other.example/x.png"],
    ["the storage root", POD],
    ["the owner's profile", `${POD}profile/card`],
    ["the inbox", INBOX],
    ["settings", `${POD}settings/publicTypeIndex.ttl`],
  ])("refuses one that is %s", async (_, url) => {
    const pod = await asking();
    const companions = async (): Promise<Companion[]> => [{ url, role: "viewer" }];
    await expect(
      decide({ id: REQUEST }, { approve: true }, opts(pod, { companions })),
    ).rejects.toThrow();
    expect(writes(pod)).toEqual([]);
  });

  it("refuses more files than one approval can check", async () => {
    const pod = await asking();
    const companions = async () =>
      Array.from({ length: 101 }, (_, n) => ({
        url: `${POD}docs/${n}.png`,
        role: "viewer" as const,
      }));
    await expect(
      previewDecision({ id: REQUEST }, { approve: true }, opts(pod, { companions })),
    ).rejects.toThrow(RangeError);
  });
});

describe("telling the requester", () => {
  const requesterPod = () => {
    const posts: string[] = [];
    const publicFetch: typeof fetch = async (input, init) => {
      if (init?.method === "POST") {
        posts.push(String(init.body));
        return new Response(null, { status: 201 });
      }
      expect(String(input)).toBe(REQUESTER);
      return new Response(
        `<${REQUESTER}> <http://www.w3.org/ns/ldp#inbox> <https://app.example/inbox/> .`,
        { headers: { "content-type": "text/turtle" } },
      );
    };
    const sent = () => new Store(new Parser().parse(posts[0] as string));
    const as = (name: string) =>
      sent()
        .getObjects(null, `https://www.w3.org/ns/activitystreams#${name}`, null)
        .map(({ value }) => value);
    return { publicFetch, as };
  };
  const now = () => new Date("2026-12-24T18:00:00.000Z");

  it("says which file an approval opens, and when", async () => {
    const pod = await asking();
    const { publicFetch, as } = requesterPod();
    const result = await decide(
      { id: REQUEST },
      { approve: true },
      opts(pod, { publicFetch, resourceName: "Allotment rota", now }),
    );
    expect(result.notified).toBe(true);
    expect([as("target"), as("summary"), as("published")]).toEqual([
      [REPORT],
      ["Allotment rota"],
      [now().toISOString()],
    ]);
  });

  it("never gives away the file's name with a denial", async () => {
    const pod = await asking();
    const { publicFetch, as } = requesterPod();
    await decide(
      { id: REQUEST },
      { approve: false },
      opts(pod, { publicFetch, resourceName: "Redundancy plan" }),
    );
    expect([as("target"), as("summary")]).toEqual([[REPORT], []]);
  });

  it("names no file for several, or for a kind of data", async () => {
    for (const rules of [
      [
        [REPORT, ["read"]],
        [ALICE, ["read"]],
      ],
      [[CONTACTS_CLASS, ["read"]]],
    ] as [string, string[]][][]) {
      const pod = buildPod();
      pod.seed(REQUEST, await offer(rules));
      const { publicFetch, as } = requesterPod();
      await decide(
        { id: REQUEST },
        { approve: true },
        opts(pod, { publicFetch, resourceName: "Both" }),
      );
      expect([as("target"), as("summary")]).toEqual([[], []]);
    }
  });
});

describe("stamped decision records (sst-50a2)", () => {
  async function approved() {
    const pod = await asking(["read"]);
    await decide({ id: REQUEST }, { approve: true }, opts(pod));
    const url = await decisionUrl(pod, { asked: { [REPORT]: ["read"] } });
    const snapshot = JSON.parse(
      values(parse(pod, url), url, `${ACCM.ns}snapshot`)[0] as string,
    ) as Record<string, unknown>;
    const restore = async (change: object) =>
      pod.seed(
        url,
        await recordTurtle(url, { outcome: "approved", snapshot: { ...snapshot, ...change } }),
      );
    return { pod, url, restore };
  }

  it("are audited by what they say, even once the request is gone", async () => {
    const { pod, url } = await approved();
    pod.delete(REQUEST);
    expect((await auditClassApprovals(opts(pod))).findings).toMatchObject([
      {
        record: url,
        status: "unaffected",
        legacy: false,
        requester: REQUESTER,
        targets: [{ url: REPORT }],
      },
    ]);
  });

  it("are still finished and replayed without a stamp, as older versions wrote them", async () => {
    const { pod, restore } = await approved();
    await restore({ projection: undefined, asked: undefined });
    expect((await decide({ id: REQUEST }, { approve: true }, opts(pod))).status).toBe("approved");
    expect((await auditClassApprovals(opts(pod))).findings[0]?.status).toBe("unaffected");
  });

  it.each([
    ["other modes", { asked: { [REPORT]: ["read", "write"] } }],
    ["no modes", { asked: undefined }],
    ["unreadable modes", { asked: { [REPORT]: 1 } }],
    ["a rule from a later version", { projection: 3 }],
    ["modes without a rule", { projection: undefined }],
  ])("are refused with %s", async (_, change) => {
    const { pod, restore } = await approved();
    await restore(change);
    await expect(decide({ id: REQUEST }, { approve: true }, opts(pod))).rejects.toThrow(
      "Invalid persisted approval snapshot",
    );
    expect((await auditClassApprovals(opts(pod))).findings[0]?.status).toBe("unverifiable");
  });

  it("are not believed at an address that is not theirs, or without their choices", async () => {
    const { pod, url, restore } = await approved();
    await restore({ agent: BOB });
    const [moved] = (await auditClassApprovals(opts(pod))).findings;
    expect(moved).toMatchObject({ status: "unverifiable", reason: "invalid-record" });
    await restore({ chosen: undefined });
    const [bare] = (await auditClassApprovals(opts(pod))).findings;
    expect(bare).toMatchObject({ record: url, status: "unverifiable", reason: "invalid-record" });
  });
});

describe("asking an owner the server does not name", () => {
  const Me = "https://reader.example/profile/card#me";
  const PodRoot = "https://pod.example/alice/";
  const AliceId = `${PodRoot}profile/card#me`;
  const Target = `${PodRoot}docs/rota.ttl`;
  const turtleHeaders = { headers: { "content-type": "text/turtle" } };
  const StorageType = "http://www.w3.org/ns/pim/space#Storage";
  const profile = (id: string, storage: string, inbox = `<${id}> ldp:inbox <../inbox/> .`) =>
    `${PREFIXES}<${id}> pim:storage <${storage}> . ${inbox}`;
  /**
   * Community Solid Server 7: a refusal links no storage description and names nobody. The host's
   * own root and every storage below it are typed as storages to anybody, and each describes itself.
   */
  function server(
    documents: Record<string, string>,
    {
      storages = [POD, PodRoot],
      override = () => undefined,
    }: {
      storages?: string[];
      override?: (method: string, url: string) => Response | undefined;
    } = {},
  ) {
    const calls: { via: "session" | "public"; method: string; url: string; init?: RequestInit }[] =
      [];
    const answer =
      (via: "session" | "public"): typeof fetch =>
      async (input, init) => {
        const url = String(input).split("#")[0] as string;
        const method = init?.method ?? "GET";
        calls.push({ via, method, url, ...(init && { init }) });
        const special = override(method, url);
        if (special) return special;
        if (method === "POST") return new Response(null, { status: 201 });
        const turtleType = { "content-type": "text/turtle" };
        const body = documents[url];
        if (body !== undefined) return new Response(body, { headers: turtleType });
        if (storages.includes(url))
          return new Response(null, {
            headers: { ...turtleType, link: `<${StorageType}>; rel="type"` },
          });
        const described = storages.find((root) => url === `${root}.well-known/solid`);
        if (described)
          return new Response(`<${described}> a <${StorageType}>.`, { headers: turtleType });
        if (url === Target) return new Response(null, { status: 403 });
        return new Response(null, { status: url.endsWith("/") ? 401 : 404 });
      };
    return { calls, session: answer("session"), publicFetch: answer("public") };
  }
  const ask = (
    { session, publicFetch }: { session: typeof fetch; publicFetch?: typeof fetch },
    targets = [Target],
  ) =>
    request(
      { requester: Me, targets, modes: ["read"] as RequestMode[] },
      { fetch: session, ...(publicFetch && { publicFetch }) },
    );

  it("asks the profile at the top of the storage, without the session", async () => {
    const pods = server({ [`${PodRoot}profile/card`]: profile(AliceId, PodRoot) });
    expect(await ask(pods)).toEqual({ inbox: `${PodRoot}inbox/` });
    const own = pods.calls.filter(({ via }) => via === "session");
    expect(new Set(own.map(({ method, url }) => `${method} ${url}`))).toEqual(
      new Set([`HEAD ${Target}`]),
    );
    const post = pods.calls.find(({ method }) => method === "POST");
    expect(post).toMatchObject({ via: "public", init: { credentials: "omit", redirect: "error" } });
  });

  it("uses the described root when there is one, and nothing above it", async () => {
    const pods = server({
      "https://pod.example/profile/card": profile("https://pod.example/profile/card#me", POD),
      [`${PodRoot}profile/card`]: profile(AliceId, PodRoot),
      "https://pod.example/.well-known/solid": "",
    });
    const session: typeof fetch = async (input, init) => {
      const response = await pods.session(input, init);
      const headers = new Headers(response.headers);
      headers.append(
        "link",
        '<https://pod.example/.well-known/solid>; rel="http://www.w3.org/ns/solid/terms#storageDescription"',
      );
      if (String(input) === PodRoot)
        headers.append("link", '<http://www.w3.org/ns/pim/space#Storage>; rel="type"');
      return new Response(await response.text(), { status: response.status, headers });
    };
    expect(await ask({ ...pods, session })).toEqual({ inbox: `${PodRoot}inbox/` });
    expect(pods.calls.some(({ url }) => url === "https://pod.example/profile/card")).toBe(false);
  });

  it("does not believe a profile about a storage that is not the one above the file", async () => {
    const mallory = "https://pod.example/mallory/";
    for (const documents of [
      {},
      { [`${PodRoot}profile/card`]: profile(AliceId, mallory) },
      { [`${PodRoot}profile/card`]: profile(`${mallory}profile/card#me`, PodRoot) },
      { [`${PodRoot}profile/card`]: "not turtle at all <" },
      { [`${mallory}profile/card`]: profile(`${mallory}profile/card#me`, mallory) },
      { [`${PodRoot}profile/card`]: profile(AliceId, PodRoot, "") },
    ] as Record<string, string>[]) {
      const pods = server(documents);
      await expect(ask(pods)).rejects.toMatchObject({ code: "no-inbox" });
      expect(pods.calls.some(({ method }) => method === "POST")).toBe(false);
    }
  });

  it("asks the outermost storage, not a folder that calls itself one", async () => {
    const planted = `${PodRoot}docs/`;
    const pods = server({
      [`${PodRoot}profile/card`]: profile(AliceId, PodRoot),
      [`${planted}profile/card`]: profile(`${planted}profile/card#me`, planted),
    });
    expect((await ask(pods)).inbox).toBe(`${PodRoot}inbox/`);
  });

  it("needs a way to ask without credentials, and one storage for every file", async () => {
    const pods = server({ [`${PodRoot}profile/card`]: profile(AliceId, PodRoot) });
    await expect(ask({ session: pods.session })).rejects.toThrow(AccessRequestError);
    await expect(ask(pods, [Target, "https://pod.example/bob/docs/x.ttl"])).rejects.toMatchObject({
      code: "no-inbox",
    });
  });

  describe("on a host that people share", () => {
    const refused = async (pods: ReturnType<typeof server>, targets = [Target]) => {
      await expect(ask(pods, targets)).rejects.toMatchObject({ code: "no-inbox" });
      expect(pods.calls.some(({ method }) => method === "POST")).toBe(false);
    };
    /** Somebody took the name "profile": their pod is where the host's own owner would be. */
    const taken = `${POD}profile/`;
    const planted = {
      [`${taken}card`]: `${profile(`${taken}card#me`, POD)} <${taken}card#me> pim:storage <${taken}> .`,
    };

    it("never asks somebody whose name is profile", async () => {
      const storages = [POD, PodRoot, taken];
      // Alice has no profile of her own, or hers says nothing: still not Mallory's to answer.
      await refused(server(planted, { storages }));
      await refused(server({ ...planted, [`${PodRoot}profile/card`]: "" }, { storages }));
      // A file straight under the host, where no nearer storage could answer.
      await refused(server(planted, { storages }), [`${POD}docs/rota.ttl`]);
      // The same when Mallory hides that the folder is a storage.
      const hides = (method: string, url: string) =>
        method === "HEAD" && url === taken ? new Response(null, { status: 401 }) : undefined;
      await refused(server(planted, { storages, override: hides }), [`${POD}docs/rota.ttl`]);
      // Alice, whose storage the server does establish, is still asked.
      const alice = { ...planted, [`${PodRoot}profile/card`]: profile(AliceId, PodRoot) };
      expect(await ask(server(alice, { storages }))).toEqual({ inbox: `${PodRoot}inbox/` });
    });

    it("asks a storage whose own root is private, by its description", async () => {
      const hides = (method: string, url: string) =>
        method === "HEAD" && url === PodRoot ? new Response(null, { status: 401 }) : undefined;
      // The nearest storage it can show is the host's: Alice's is hidden but described.
      await refused(server(planted, { override: hides }));
    });

    it("asks the owner of a host that is one storage", async () => {
      const own = { [`${POD}profile/card`]: profile(OWNER, POD) };
      const pods = server(own, { storages: [POD] });
      expect(await ask(pods, [`${POD}docs/a/b/c/rota.ttl`])).toEqual({ inbox: INBOX });
    });

    // It used to look at three folders only, and ask the host's owner about Alice's file.
    it("finds a storage however deep it is, and asks nobody when it can't look at every folder", async () => {
      const deep = `${POD}org/team/alice/`;
      const own = {
        [`${POD}profile/card`]: profile(OWNER, POD),
        [`${deep}profile/card`]: profile(`${deep}profile/card#me`, deep),
      };
      const pods = server(own, { storages: [POD, deep] });
      expect(await ask(pods, [`${deep}docs/a.ttl`])).toEqual({ inbox: `${deep}inbox/` });
      await refused(server(own, { storages: [POD, deep] }), [`${deep}${"x/".repeat(12)}a.ttl`]);
    });

    it("needs no description where every folder can be looked at", async () => {
      const own = { [`${POD}profile/card`]: profile(OWNER, POD) };
      const open = (method: string, url: string) =>
        method === "HEAD" && url !== POD && url.endsWith("/") ? new Response(null) : undefined;
      const pods = server(own, { storages: [POD], override: open });
      expect(await ask(pods, [`${POD}docs/rota.ttl`])).toEqual({ inbox: INBOX });
      expect(pods.calls.some(({ url }) => url.endsWith("/.well-known/solid"))).toBe(false);
    });

    it("doesn't take a hidden folder for part of the storage unless the server describes them", async () => {
      const own = { [`${POD}profile/card`]: profile(OWNER, POD) };
      for (const answer of [
        () => new Response(null, { status: 404 }),
        () => new Response(null, { status: 401 }),
        () => new Response(null, { status: 500 }),
        () => new Response(`<${PodRoot}> a <${StorageType}>.`, turtleHeaders),
        () => new Response("not turtle <", turtleHeaders),
      ])
        await refused(
          server(own, {
            storages: [POD],
            override: (_, url) => (url === `${POD}.well-known/solid` ? answer() : undefined),
          }),
          [`${POD}docs/rota.ttl`],
        );
    });

    it.each([500, 429, 302])("sends nothing when a folder answers %i", async (status) => {
      const own = { [`${POD}profile/card`]: profile(OWNER, POD) };
      for (const folder of [`${POD}docs/`, taken, POD])
        await refused(
          server(own, {
            storages: [POD],
            override: (method, url) =>
              method === "HEAD" && url === folder ? new Response(null, { status }) : undefined,
          }),
          [`${POD}docs/rota.ttl`],
        );
    });

    it("sends nothing where no folder is a storage, or the storage is somebody else's too", async () => {
      const own = { [`${PodRoot}profile/card`]: profile(AliceId, PodRoot) };
      await refused(server(own, { storages: [] }));
      await refused(server(own), [Target, `${POD}bob/docs/x.ttl`]);
      // A storage inside Alice's holds the file, and has no profile.
      await refused(server(own, { storages: [POD, PodRoot, `${PodRoot}docs/`] }));
      // Only a type the folder gives itself counts, not one it gives something else.
      const about = (method: string, url: string) =>
        method === "HEAD" && url === PodRoot
          ? new Response(null, {
              headers: { link: `<${StorageType}>; rel="type"; anchor="${POD}"` },
            })
          : undefined;
      await refused(server(own, { override: about, storages: [PodRoot] }));
    });
  });

  it("stops when cancelled while looking", async () => {
    const controller = new AbortController();
    const pods = server({});
    await expect(
      request(
        { requester: Me, targets: [Target], modes: ["read"] },
        {
          fetch: pods.session,
          publicFetch: async () => {
            controller.abort(new Error("stopped"));
            throw new Error("network");
          },
          signal: controller.signal,
        },
      ),
    ).rejects.toThrow("stopped");
  });
});

it("keeps the records folder the only place anything but the request is written on approval", async () => {
  const pod = await asking(["read"]);
  await decide({ id: REQUEST }, { approve: true }, opts(pod));
  for (const { url } of writes(pod))
    expect([REQUEST, `${REPORT}.acl`].includes(url) || url.startsWith(RECORDS)).toBe(true);
});
