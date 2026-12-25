// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import { calendarIO } from "../src/apps/calendar/lib/model/io";
import { DocsStore } from "../src/apps/docs/lib/model/store";
import { loadPermissions } from "../src/apps/home/lib/permissions/walk";
import { MailStore } from "../src/apps/mail/lib/model/io";
import { createNotesStore } from "../src/apps/notes/lib/model";
import { createSheetStorage } from "../src/apps/sheets/lib/model/storage";

const POD = "https://pod.example/";
const ME = `${POD}profile/card#me`;
const LDP = "http://www.w3.org/ns/ldp#";
const ACL = "http://www.w3.org/ns/auth/acl#";

/** A pod whose folder answers also hold a membership statement about something else, first. */
function pod(files: Record<string, string>) {
  const asked: string[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = String(input instanceof Request ? input.url : input).split("#")[0] as string;
    asked.push(url);
    const folder = url.endsWith("/");
    const link = `<${url}.acl>; rel="acl"${folder ? `, <${LDP}Container>; rel="type"` : ""}`;
    const body = files[url];
    if (body === undefined) return new Response(null, { status: 404, headers: { link } });
    const stated = folder ? `<#note> <${LDP}contains> <${url}other.ttl>. ${body}` : body;
    return new Response(init?.method === "HEAD" ? null : stated, {
      headers: {
        "content-type": "text/turtle",
        etag: '"1"',
        link,
        "wac-allow": 'user="read write append control"',
      },
    });
  };
  return { asked, fetch };
}
const listing = (...names: string[]) =>
  `<> a <${LDP}Container>; <${LDP}contains> ${names.map((name) => `<${name}>`).join(", ")}.`;

// Each of these read the first folder a listing mentioned, so one statement about something
// else in the answer hid everything the folder really holds.
describe("a folder's members are the ones stated of that folder", () => {
  it("in Mail, Calendar and Sheets", async () => {
    const folder = `${POD}things/`;
    const { fetch } = pod({ [folder]: listing("a.ttl", "b.ttl") });
    const members = [`${folder}a.ttl`, `${folder}b.ttl`];
    expect((await new MailStore(fetch, POD).list(folder)).sort()).toEqual(members);
    expect((await calendarIO(fetch, POD).listResources(folder)).sort()).toEqual(members);
    const listed = await createSheetStorage(fetch, POD).listContainer(folder);
    expect(listed.map((resource) => resource.id).sort()).toEqual(members);
  });

  it("in Notes", async () => {
    const { asked, fetch } = pod({ [`${POD}notes/`]: listing("a.ttl") });
    await createNotesStore({ fetch, podRoot: POD, webId: ME }).list("active");
    expect(asked).toContain(`${POD}notes/a.ttl`);
    expect(asked).not.toContain(`${POD}notes/other.ttl`);
  });

  it("in Docs", async () => {
    const { asked, fetch } = pod({
      [`${POD}profile/card`]: `<#me> a <http://xmlns.com/foaf/0.1/Person>.`,
      [`${POD}docs/`]: listing("a.ttl"),
    });
    const store = new DocsStore(POD, ME, fetch);
    await store.list();
    const { container } = store;
    expect(asked).toContain(`${container}a.ttl`);
    expect(asked).not.toContain(`${container}other.ttl`);
  });

  it("in Home's list of who has access", async () => {
    const authorization = (resource: string) =>
      `<#owner> a <${ACL}Authorization>; <${ACL}agent> <${ME}>; <${ACL}accessTo> <${resource}>; <${ACL}default> <${resource}>; <${ACL}mode> <${ACL}Read>, <${ACL}Write>, <${ACL}Control>.`;
    const open = `${POD}shared/public.ttl`;
    const { fetch } = pod({
      [POD]: listing("shared/"),
      [`${POD}shared/`]: listing("public.ttl"),
      [open]: `<> <http://purl.org/dc/terms/title> "Minutes".`,
      [`${POD}.acl`]: authorization(POD),
      [`${open}.acl`]: `${authorization(open)} <#all> a <${ACL}Authorization>; <${ACL}agentClass> <http://xmlns.com/foaf/0.1/Agent>; <${ACL}accessTo> <${open}>; <${ACL}mode> <${ACL}Read>.`,
    });
    const snapshot = await loadPermissions({ fetch, storage: POD, webId: ME, records: "skip" });
    expect(
      JSON.stringify(snapshot, (_key, value) => (value instanceof Map ? [...value] : value)),
    ).toContain(open);
  });
});
