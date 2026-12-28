// AUTHORED-BY Claude Opus 5.6
// What a request can never be approved for: files and kinds of data at once, and editing anything
// that says who the owner is or who may open their things.
import { Store } from "n3";
import { describe, expect, it } from "vitest";
import {
  buildPod,
  CONTACTS_CLASS,
  INBOX,
  OWNER,
  offer,
  POD,
  PREFIXES,
  REQUEST,
  rootAclTurtle,
} from "../../test/requests/fixtures.js";
import type { PodStub } from "../../test/requests/pod-stub.js";
import { MAX_CHECKED_DOCUMENTS } from "./controls.js";
import {
  type DecideOptions,
  decide,
  isMixedRequest,
  listRequests,
  MixedRequestError,
  previewDecision,
  RequestControlDocumentError,
} from "./index.js";

const REPORT = `${POD}docs/report.ttl`;
const FOLDER = `${POD}docs/`;
const EDIT = ["read", "write"];
const VCARD = "http://www.w3.org/2006/vcard/ns#";
const opts = (pod: PodStub, extra: Partial<DecideOptions> = {}): DecideOptions => ({
  fetch: pod.fetch,
  webId: OWNER,
  storage: POD,
  ...extra,
});
const writes = (pod: PodStub) =>
  pod.log.filter(({ method }) => method !== "GET" && method !== "HEAD");
async function asking(
  target: string,
  { modes = EDIT, body }: { modes?: string[]; body?: string } = {},
) {
  const pod = buildPod();
  if (body !== undefined) pod.seed(target, `${PREFIXES}${body}`);
  pod.seed(REQUEST, await offer([[target, modes]]));
  return pod;
}
async function refused(pod: PodStub, error: string | RegExp | (new (...args: never[]) => Error)) {
  for (const run of [previewDecision, decide])
    await expect(run({ id: REQUEST }, { approve: true }, opts(pod))).rejects.toThrow(
      error as string,
    );
  expect(writes(pod)).toEqual([]);
}
const allowed = (pod: PodStub, extra: Partial<DecideOptions> = {}) =>
  previewDecision({ id: REQUEST }, { approve: true }, opts(pod, extra));

describe("a request that names files and an undeclared kind of data", () => {
  it.each([
    ["one file", [REPORT]],
    ["several files", [REPORT, `${POD}contacts/alice.ttl`]],
  ])("is listed whole and never approved, for %s", async (_, files) => {
    const pod = buildPod();
    pod.seed(
      REQUEST,
      await offer([
        ...files.map((file): [string, string[]] => [file, ["read"]]),
        [CONTACTS_CLASS, EDIT],
      ]),
    );
    const [entry] = await listRequests(opts(pod));
    expect(entry?.dataTypes).toEqual([...files, CONTACTS_CLASS]);
    expect(isMixedRequest(entry as never, POD)).toBe(true);
    await refused(pod, MixedRequestError);
    // Choosing only the file doesn't make it a request for one file.
    await expect(
      decide({ id: REQUEST }, { approve: true, dataTypes: [REPORT] }, opts(pod)),
    ).rejects.toThrow(MixedRequestError);
    expect(writes(pod)).toEqual([]);
    expect((await decide({ id: REQUEST }, { approve: false }, opts(pod))).status).toBe("denied");
  });

  it("is not one for files alone, or for kinds of data alone", async () => {
    expect(isMixedRequest({ dataTypes: [REPORT, FOLDER] }, POD)).toBe(false);
    expect(isMixedRequest({ dataTypes: [CONTACTS_CLASS] }, POD)).toBe(false);
    expect(
      isMixedRequest(
        { dataTypes: [REPORT, CONTACTS_CLASS], declaredDataTypes: [CONTACTS_CLASS] },
        POD,
      ),
    ).toBe(false);
  });
});

describe("places that control access or identity", () => {
  it.each([
    "groups/",
    "groups/family.ttl",
    "groups",
    "Groups/family.ttl",
    "profile/more.ttl",
    "inbox-1a2b3c4d/",
    "inbox-1a2b3c4d/x.ttl",
    "agent/",
    "agent/policy.ttl",
    "private/",
    "private/pkg/index.ttl",
    "wallet/card.ttl",
    "access-manager/grants/x.ttl",
    "integrations/connections.json",
    "integrations/",
    ".well-known/solid",
  ])("refuses %s, for reading and for editing", async (path) => {
    for (const modes of [["read"], EDIT]) {
      const pod = await asking(POD + path, { modes, body: "" });
      await refused(pod, "can't be shared through an access request");
    }
  });

  it.each([
    "groupsize.ttl",
    "docs/groups/list.ttl",
    "inbox-notes/x.ttl",
    "private/diary.ttl",
    "integrations/log.ttl",
  ])("allows %s, which only looks like one", async (path) => {
    const pod = await asking(POD + path, { body: `<#it> foaf:name "x" .` });
    expect((await allowed(pod)).targets.map(({ url }) => url)).toEqual([POD + path]);
  });

  it("refuses what the owner's profile and preferences link to, wherever it is kept", async () => {
    const linked = {
      "mail/": "ldp:inbox",
      "x/prefs.ttl": "pim:preferencesFile",
      "x/index.ttl": "solid:publicTypeIndex",
      "x/about.ttl": "<http://www.w3.org/2000/01/rdf-schema#seeAlso>",
    };
    for (const path of [...Object.keys(linked), "x/private.ttl", "x/", "mail/1.ttl"]) {
      const pod = await asking(POD + path, { modes: ["read"], body: "" });
      const statements = Object.entries(linked).map(([p, link]) => `${link} <${POD}${p}>`);
      pod.seed(
        `${POD}profile/card`,
        `${PREFIXES}<${OWNER}> ${statements.join("; ")}; pim:storage <${POD}> .`,
      );
      pod.seed(
        `${POD}x/prefs.ttl`,
        `${PREFIXES}<${OWNER}> solid:privateTypeIndex <${POD}x/private.ttl> .`,
      );
      await refused(pod, "can't be shared through an access request");
    }
  });

  // Every file used to be refused, since everything is inside the storage's own address.
  it("keeps only the address itself when the Account ID is a folder's, even the storage's", async () => {
    const at = async (webId: string, path: string, modes = ["read"]) => {
      const pod = await asking(POD + path, { modes, body: `<#it> foaf:name "x" .` });
      const document = webId.split("#")[0] as string;
      pod.seed(`${POD}.acl`, rootAclTurtle().replaceAll(OWNER, webId));
      pod.intercept = (method, url) =>
        url === document && method === "GET"
          ? new Response(`${PREFIXES}<${webId}> pim:storage <${POD}>; ldp:inbox <${INBOX}> .`, {
              headers: { "content-type": "text/turtle" },
            })
          : undefined;
      return previewDecision({ id: REQUEST }, { approve: true }, opts(pod, { webId }));
    };
    expect((await at(`${POD}#me`, "docs/plan.ttl")).targets).toHaveLength(1);
    expect((await at(`${POD}me/#it`, "me/report.ttl")).targets).toHaveLength(1);
    for (const path of ["me/", "groups/a.ttl"])
      await expect(at(`${POD}me/#it`, path)).rejects.toThrow("can't be shared through");
    // A folder that is always kept stays so when it is the Account ID as well.
    for (const place of ["profile/", "agent/"])
      await expect(at(`${POD}${place}#it`, `${place}more.ttl`)).rejects.toThrow(
        "can't be shared through",
      );
  });

  it("approves nothing while the profile can't be read, and ignores links that lead elsewhere", async () => {
    const down = await asking(REPORT);
    down.intercept = (_, url) =>
      url === `${POD}profile/card` ? new Response(null, { status: 500 }) : undefined;
    await refused(down, /./);
    const odd = await asking(REPORT, { modes: ["read"] });
    odd.seed(
      `${POD}profile/card`,
      `${PREFIXES}<${OWNER}> solid:publicTypeIndex <https://other.example/i.ttl>, <${POD}%ff>, <${POD}gone.ttl>;
        pim:preferencesFile <${POD}gone.ttl>; pim:storage <${POD}> .`,
    );
    expect((await allowed(odd)).targets).toHaveLength(1);
    const none = await asking(REPORT, { modes: ["read"] });
    none.delete(`${POD}profile/card`);
    expect((await allowed(none)).targets).toHaveLength(1);
  });
});

describe("documents that control access or identity, wherever they are", () => {
  const Controls: [string, string][] = [
    ["a group", `<#g> a vcard:Group; vcard:hasMember <${OWNER}> .`],
    ["an empty group", "<#g> a foaf:Group ."],
    ["a group that isn't called one", `<#g> vcard:hasMember <${OWNER}> .`],
    ["a Type Index", "<> a solid:TypeIndex ."],
    ["a Type Index entry", "<#r> a solid:TypeRegistration ."],
    ["access rules", "<#r> a acl:Authorization ."],
    ["ACP rules", "<#p> a <http://www.w3.org/ns/solid/acp#Policy> ."],
    ["who signs somebody in", "<#me> solid:oidcIssuer <https://idp.example/> ."],
    ["somebody's inbox", "<#me> ldp:inbox <x/> ."],
    ["a document that doesn't parse", "<#g> a vcard:Group"],
  ];
  it.each(Controls)("refuses to let %s be edited", async (_, body) => {
    const url = `${POD}notes/x.ttl`;
    const pod = await asking(url, { body });
    await refused(pod, RequestControlDocumentError);
    // Choosing "can view" asks for nothing that would change it, and neither does asking to read.
    const viewed = await previewDecision(
      { id: REQUEST },
      { approve: true, role: "viewer" },
      opts(pod),
    );
    expect(viewed.targets.map(({ role }) => role)).toEqual(["viewer"]);
    expect((await decide({ id: REQUEST }, { approve: false }, opts(pod))).status).toBe("denied");
  });

  it("refuses a folder with one anywhere inside it", async () => {
    const pod = await asking(FOLDER);
    expect((await allowed(pod)).targets).toHaveLength(1);
    pod.seed(`${FOLDER}deep/er/team.ttl`, `${PREFIXES}<#g> a vcard:Group .`);
    await refused(pod, RequestControlDocumentError);
  });

  it("finds one that was written between the preview and the approval", async () => {
    const pod = await asking(REPORT);
    const expected = await allowed(pod);
    pod.seed(REPORT, `${PREFIXES}<#g> a vcard:Group .`);
    await expect(
      decide({ id: REQUEST }, { approve: true }, opts(pod, { expected })),
    ).rejects.toThrow(RequestControlDocumentError);
    expect(writes(pod)).toEqual([]);
  });

  it("allows the people of a project's own document, a chat room, and what isn't RDF", async () => {
    for (const body of [
      `<#project> <http://www.w3.org/2005/01/wf/flow#assigneeGroup> <#team> .
       <#team> a vcard:Group; vcard:hasMember <${OWNER}> .`,
      `<#room> a <http://www.w3.org/ns/pim/meeting#LongChat>; vcard:hasMember <${OWNER}> .`,
    ])
      expect((await allowed(await asking(`${POD}x/y.ttl`, { body }))).targets).toHaveLength(1);
    const text = await asking(`${POD}x/y.md`);
    text.seed(`${POD}x/y.md`, "<#g> a vcard:Group", "text/markdown");
    expect((await allowed(text)).targets).toHaveLength(1);
    expect(text.log.some(({ method, url }) => method === "GET" && url === `${POD}x/y.md`)).toBe(
      false,
    );
    const untyped = await asking(`${POD}x/y`);
    untyped.seed(`${POD}x/y`, "");
    untyped.intercept = (method, url) =>
      url === `${POD}x/y` && method === "HEAD"
        ? new Response(null, { headers: { link: `<${url}.acl>; rel="acl"` } })
        : undefined;
    expect((await allowed(untyped)).targets).toHaveLength(1);
  });

  it("refuses to approve what it can't look at", async () => {
    for (const failing of ["HEAD", "GET"]) {
      const pod = await asking(REPORT);
      pod.intercept = (method, url) =>
        method === failing && url === REPORT ? new Response(null, { status: 503 }) : undefined;
      await refused(pod, "Checking what would be shared failed (503)");
    }
  });

  it("refuses a folder with too much to look through, and one that lists what isn't in it", async () => {
    const many = await asking(FOLDER);
    for (let i = 0; i <= MAX_CHECKED_DOCUMENTS; i++)
      many.seed(`${FOLDER}${i}.txt`, "", "text/plain");
    await refused(many, "Too many files to share");
    const outside = await asking(FOLDER);
    outside.seed(FOLDER, `${PREFIXES}<${FOLDER}> ldp:contains <${POD}contacts/alice.ttl> .`);
    await refused(outside, /./);
  });

  it("looks past itself, rules, descriptions and folders that went away", async () => {
    const pod = await asking(FOLDER);
    pod.seed(
      FOLDER,
      `${PREFIXES}<${FOLDER}> ldp:contains <${FOLDER}>, <${FOLDER}a/>, <${FOLDER}gone/>, <${FOLDER}gone.ttl>, <${FOLDER}x.acl>, <${FOLDER}x.meta> .`,
    );
    pod.seed(`${FOLDER}a/`, `${PREFIXES}<${FOLDER}a/> ldp:contains <${FOLDER}a/> .`);
    pod.seed(`${FOLDER}x.acl`, `${PREFIXES}<#r> a acl:Authorization .`);
    expect((await allowed(pod)).targets).toHaveLength(1);
  });

  it("applies to the files of a kind of data, but still lets a profile in one be read", async () => {
    const ask = async (modes: string[]) => {
      const pod = buildPod();
      pod.seed(REQUEST, await offer([[CONTACTS_CLASS, modes]], { classes: [CONTACTS_CLASS] }));
      return pod;
    };
    const register = (pod: PodStub, instance: string) =>
      pod.seed(
        `${POD}settings/publicTypeIndex.ttl`,
        `${PREFIXES}<#r> a solid:TypeRegistration; solid:forClass vcard:Individual; solid:instance <${instance}> .`,
      );
    const card = `${POD}profile/card`;
    const read = await ask(["read"]);
    register(read, card);
    expect((await allowed(read)).targets.map(({ url }) => url)).toEqual([card]);
    const edit = await ask(EDIT);
    register(edit, card);
    await refused(edit, RequestControlDocumentError);
    const group = await ask(EDIT);
    group.seed(`${POD}contacts/team.ttl`, `${PREFIXES}<#g> <${VCARD}hasMember> <${OWNER}> .`);
    register(group, `${POD}contacts/team.ttl`);
    await refused(group, RequestControlDocumentError);
  });

  it("applies to what an app adds beside the file", async () => {
    const pod = await asking(REPORT);
    pod.seed(`${POD}media/team.ttl`, `${PREFIXES}<#g> a vcard:Group .`);
    for (const url of [`${POD}media/team.ttl`, `${POD}groups/x.ttl`])
      await expect(
        allowed(pod, { companions: async () => [{ url, role: "editor" }] }),
      ).rejects.toThrow();
    expect(writes(pod)).toEqual([]);
  });
});

describe("an inbox with more than can be read", () => {
  const Dct = "http://purl.org/dc/terms/modified";
  const item = (i: number) => `${INBOX}n${String(i).padStart(3, "0")}.ttl`;
  /** 150 junk items first, as a server lists them, and the real request last and newest. */
  function flooded(dates = true) {
    const pod = buildPod();
    const all = [...Array.from({ length: 150 }, (_, i) => item(i)), REQUEST];
    for (const url of all.slice(0, -1)) pod.seed(url, `${PREFIXES}<${url}> foaf:name "x" .`);
    const stamp = (i: number) =>
      dates ? `<${all[i]}> <${Dct}> "${new Date(1.8e12 + i * 1000).toISOString()}" .` : "";
    pod.seed(
      INBOX,
      `${PREFIXES}${all.map((url, i) => `<${INBOX}> ldp:contains <${url}> . ${stamp(i)}`).join("\n")}`,
    );
    return pod;
  }

  it("reads the newest, and says how many it left", async () => {
    const pod = flooded();
    const told: number[][] = [];
    const onTruncated = (...counts: number[]) => told.push(counts);
    const entries = await listRequests({ ...opts(pod), onTruncated });
    expect(entries).toHaveLength(100);
    expect(entries.find(({ id }) => id === REQUEST)?.status).toBe("pending");
    expect(entries.some(({ id }) => id === item(50))).toBe(false);
    expect(entries.some(({ id }) => id === item(51))).toBe(true);
    expect(told).toEqual([[151, 100]]);
  });

  it("keeps the server's order where it gives no dates, and says nothing when all was read", async () => {
    const told: number[][] = [];
    const onTruncated = (...counts: number[]) => told.push(counts);
    const entries = await listRequests({ ...opts(flooded(false)), onTruncated });
    expect(entries.some(({ id }) => id === item(0))).toBe(true);
    expect(entries.some(({ id }) => id === REQUEST)).toBe(false);
    expect(told).toEqual([[151, 100]]);
    await listRequests({ ...opts(buildPod()), typeIndex: new Store(), onTruncated });
    expect(told).toHaveLength(1);
  });
});
