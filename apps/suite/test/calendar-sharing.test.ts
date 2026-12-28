// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { addGrant } from "@jeswr/pod-access/roles";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type CalendarEvent, calendarIO } from "../src/apps/calendar/lib/model";
import { isPrivateCalendar } from "../src/apps/calendar/state/repository";
import {
  audienceText,
  CalendarSharingAdapter,
  calendarAudience,
} from "../src/apps/calendar/state/sharing";
import type { PodSession } from "../src/lib/session/pod-session";
import { ALICE, BOB, createWacPod, overAcp, ROOT } from "./forms-pod";

const CAROL = "https://carol.example/profile/card#me";
const URL_ = `${ROOT}calendar/team.ttl`;
const FOLDER = `${ROOT}calendar/team/`;
const FIRST = `${FOLDER}first.ttl`;
const plan: CalendarEvent = { name: "Plan", start: "2026-11-02", end: "2026-11-03" };
const signal = () => new AbortController().signal;
const RESTRICTED = { mode: "restricted" } as const;

// What stands above the pod on its server, asked without an account, is closed to everyone.
beforeEach(() => {
  vi.stubGlobal("fetch", async () => new Response(null, { status: 401 }));
});
afterEach(() => vi.unstubAllGlobals());
async function setup({
  acp = false,
  refuse = () => false,
}: {
  acp?: boolean;
  /** Fail a request, given what the owner's app sends. */
  refuse?: (method: string, url: string) => boolean;
} = {}) {
  const wac = createWacPod();
  await wac.ready;
  const owner = wac.session() as Extract<PodSession, { mode: "solid" }>;
  const send = acp ? overAcp(owner.fetch) : owner.fetch;
  const session = {
    ...owner,
    fetch: (async (input, init) =>
      refuse((init?.method ?? "GET").toUpperCase(), String(input))
        ? new Response(null, { status: 503 })
        : send(input, init)) as typeof fetch,
  };
  const io = calendarIO(wac.as(ALICE), ROOT);
  await io.saveCalendar(URL_, { title: "Team" }, { create: true });
  await io.saveEvent(FIRST, plan, { create: true });
  const adapter = new CalendarSharingAdapter(session, FOLDER);
  const status = async (who: string | undefined, url: string, init?: RequestInit) =>
    (await wac.as(who)(url, init)).status;
  return { wac, session, io, adapter, status };
}

describe.each([
  ["WAC", false],
  ["ACP", true],
])("sharing a calendar on a server with %s", (_, acp) => {
  it("reads each set of rules just once per check when taking access back", async () => {
    const requests: string[] = [];
    const { adapter, status } = await setup({
      acp,
      refuse(method, url) {
        requests.push(`${method} ${url}`);
        return false;
      },
    });
    await adapter.load(URL_, signal());
    await adapter.setPerson(URL_, BOB, "viewer");
    expect(await status(BOB, FIRST)).toBe(200);
    requests.length = 0;
    await adapter.setPerson(URL_, BOB, null, { narrowOnly: true });
    expect((await adapter.load(URL_, signal())).people).toEqual([{ webId: ALICE, role: "owner" }]);
    const rules = (url: string) => `${url}.${acp ? "acr" : "acl"}`;
    expect(requests.filter((r) => r.startsWith("PUT "))).toEqual([
      `PUT ${rules(FOLDER)}`,
      `PUT ${rules(URL_)}`,
    ]);
    for (const part of [URL_, FOLDER]) {
      // Plan the two changes, recheck before writing this part, verify it and refresh the dialog.
      const access = requests.filter((r) => r.endsWith(` ${rules(part)}`));
      expect(access.map((r) => r.split(" ")[0])).toEqual(["GET", "GET", "PUT", "GET", "GET"]);
      expect(requests.filter((r) => r === `HEAD ${part}`).length).toBeLessThanOrEqual(4);
    }
    for (const url of [URL_, FOLDER, FIRST]) {
      expect(await status(BOB, url)).toBe(403);
      expect(await status(ALICE, url)).toBe(200);
    }
  });
  it("stops the removal if it cannot read the folder's saved rules back", async () => {
    let removing = false;
    let written = false;
    const folderRules = `${FOLDER}.${acp ? "acr" : "acl"}`;
    const { adapter, status } = await setup({
      acp,
      refuse(method, url) {
        if (!removing || url !== folderRules) return false;
        if (method === "PUT") written = true;
        return written && method === "GET";
      },
    });
    await adapter.load(URL_, signal());
    await adapter.setPerson(URL_, BOB, "viewer");
    removing = true;
    await expect(adapter.setPerson(URL_, BOB, null, { narrowOnly: true })).rejects.toThrow();
    expect(written).toBe(true);
    expect(await status(BOB, FIRST)).toBe(403);
    expect(await status(BOB, URL_)).toBe(200);
    removing = false;
    await adapter.setPerson(URL_, BOB, null, { narrowOnly: true });
    expect(await status(BOB, URL_)).toBe(403);
  });
  it("never creates or opens a folder whose existence it couldn't check", async () => {
    const puts: string[] = [];
    const { adapter, status } = await setup({
      acp,
      refuse(method, url) {
        if (method === "PUT") puts.push(url);
        return method === "HEAD" && url === FOLDER;
      },
    });
    await expect(adapter.load(URL_, signal())).rejects.toMatchObject({ code: "unsupported" });
    expect(puts).not.toContain(FOLDER);
    expect(await status(BOB, FIRST)).toBe(403);
  });
  it("refuses a changed access address between planning and writing", async () => {
    const { session, status } = await setup({ acp });
    const writes: string[] = [];
    let heads = 0;
    const fetch: typeof globalThis.fetch = async (input, init) => {
      if (init?.method === "PUT") writes.push(String(input));
      if (init?.method === "HEAD" && String(input) === URL_ && ++heads === 2)
        return new Response(null, {
          headers: { link: `<${ROOT}other.${acp ? "acr" : "acl"}>; rel="acl"` },
        });
      return session.fetch(input, init);
    };
    const initial = new CalendarSharingAdapter(session, FOLDER);
    await initial.load(URL_, signal());
    const adapter = new CalendarSharingAdapter({ ...session, fetch }, FOLDER);
    await expect(adapter.setPerson(URL_, BOB, "viewer")).rejects.toMatchObject({
      code: "unsupported",
    });
    expect(heads).toBe(2);
    expect(writes).toEqual([]);
    expect(await status(BOB, URL_)).toBe(403);
    expect(await status(BOB, FIRST)).toBe(403);
  });
  it("covers the calendar, its events, and events added later, for that person alone", async () => {
    const { wac, io, adapter, status } = await setup({ acp });
    expect(await adapter.load(URL_, signal())).toEqual({
      people: [{ webId: ALICE, role: "owner" }],
      general: RESTRICTED,
      canManage: true,
    });
    await adapter.setPerson(URL_, BOB, "viewer");
    const later = `${FOLDER}later.ttl`;
    await io.saveEvent(later, plan, { create: true });
    for (const url of [URL_, FOLDER, FIRST, later]) {
      expect(await status(BOB, url)).toBe(200);
      expect(await status(CAROL, url)).toBe(403);
      expect(await status(undefined, url)).toBe(401);
    }
    const bob = calendarIO(wac.as(BOB), ROOT);
    await expect(bob.saveEvent(`${FOLDER}b.ttl`, plan, { create: true })).rejects.toMatchObject({
      status: 403,
    });
    // Another calendar beside it stays the owner's.
    await io.saveCalendar(`${ROOT}calendar/own.ttl`, { title: "Own" }, { create: true });
    expect(await status(BOB, `${ROOT}calendar/own.ttl`)).toBe(403);
    expect(await status(BOB, `${ROOT}calendar/`)).toBe(403);
  });
  it("lets an editor add and change events, and a viewer no longer", async () => {
    const { wac, adapter } = await setup({ acp });
    await adapter.load(URL_, signal());
    await adapter.setPerson(URL_, BOB, "editor");
    const bob = calendarIO(wac.as(BOB), ROOT);
    await bob.saveEvent(`${FOLDER}b.ttl`, plan, { create: true });
    await adapter.setPerson(URL_, BOB, "viewer", { narrowOnly: true });
    await expect(bob.saveEvent(`${FOLDER}c.ttl`, plan, { create: true })).rejects.toMatchObject({
      status: 403,
    });
    expect((await adapter.load(URL_, signal())).people).toContainEqual({
      webId: BOB,
      role: "viewer",
    });
  });
  it("closes every file when it is taken back, those added later included", async () => {
    const { io, adapter, status } = await setup({ acp });
    await adapter.load(URL_, signal());
    await adapter.setPerson(URL_, BOB, "viewer");
    await adapter.setGeneral(URL_, { mode: "link", role: "viewer" });
    expect(await status(undefined, FIRST)).toBe(200);
    expect((await adapter.load(URL_, signal())).general).toEqual({ mode: "link", role: "viewer" });
    await adapter.setGeneral(URL_, RESTRICTED, { narrowOnly: true });
    await adapter.setPerson(URL_, BOB, null, { narrowOnly: true });
    const later = `${FOLDER}later.ttl`;
    await io.saveEvent(later, plan, { create: true });
    for (const url of [URL_, FOLDER, FIRST, later]) {
      expect(await status(BOB, url)).toBe(403);
      expect(await status(undefined, url)).toBe(401);
    }
    expect((await adapter.load(URL_, signal())).people).toEqual([{ webId: ALICE, role: "owner" }]);
  });
});

it("takes the events away first, and stops there when that fails", async () => {
  let broken = "";
  const { adapter, status } = await setup({
    refuse: (method, url) => method === "PUT" && url === broken,
  });
  await adapter.load(URL_, signal());
  await adapter.setPerson(URL_, BOB, "editor");
  broken = `${FOLDER}.acl`;
  await expect(adapter.setPerson(URL_, BOB, null)).rejects.toMatchObject({ code: "network" });
  expect((await adapter.load(URL_, signal())).people).toContainEqual({
    webId: BOB,
    role: "editor",
  });
  // The other half failing leaves the events closed, and the person still listed for another try.
  broken = `${URL_}.acl`;
  await expect(adapter.setPerson(URL_, BOB, null)).rejects.toMatchObject({ code: "network" });
  expect(await status(BOB, FIRST)).toBe(403);
  const half = await adapter.load(URL_, signal());
  expect(half.people).toContainEqual({ webId: BOB, role: "editor" });
  expect(half.behind).toEqual({ people: [BOB], resource: "the calendar's events" });
  broken = "";
  await adapter.setPerson(URL_, BOB, null, { narrowOnly: true });
  expect(await status(BOB, URL_)).toBe(403);
});

it.each([
  ["a person", (a: CalendarSharingAdapter) => a.setPerson(URL_, BOB, "viewer")],
  ["a link", (a: CalendarSharingAdapter) => a.setGeneral(URL_, { mode: "link", role: "viewer" })],
])("gives %s all of the calendar or none of it", async (_, give) => {
  let broken = "";
  const { adapter, status } = await setup({
    refuse: (method, url) => method === "PUT" && url === broken,
  });
  await adapter.load(URL_, signal());
  broken = `${FOLDER}.acl`;
  await expect(give(adapter)).rejects.toMatchObject({ code: "network" });
  for (const url of [URL_, FIRST]) {
    expect(await status(BOB, url)).toBe(403);
    expect(await status(undefined, url)).toBe(401);
  }
});

it("puts an earlier role back when a higher one could not cover the events", async () => {
  let broken = "";
  const { adapter } = await setup({ refuse: (method, url) => method === "PUT" && url === broken });
  await adapter.load(URL_, signal());
  await adapter.setPerson(URL_, BOB, "viewer");
  broken = `${FOLDER}.acl`;
  await expect(adapter.setPerson(URL_, BOB, "editor")).rejects.toThrow();
  broken = "";
  const state = await adapter.load(URL_, signal());
  expect(state.people).toContainEqual({ webId: BOB, role: "viewer" });
  expect(state.behind).toBeUndefined();
});

it("reports access that differs between the calendar and its events, and evens it out only when asked", async () => {
  const { session, adapter, status } = await setup();
  await adapter.load(URL_, signal());
  await adapter.setPerson(URL_, BOB, "viewer");
  await adapter.setPerson(URL_, CAROL, "viewer");
  // Someone changed the two apart, in another app.
  const { VerifiedWacSharingAdapter } = await import("../src/shell/share/verified-wac-adapter");
  const parts = new VerifiedWacSharingAdapter(session);
  await parts.load(URL_, signal());
  await parts.setPerson(URL_, BOB, null);
  const before = await adapter.load(URL_, signal());
  expect(before.behind).toEqual({ people: [BOB], resource: "part of the calendar" });
  expect(await status(BOB, URL_)).toBe(403);
  await adapter.matchAccess(URL_, [BOB, ALICE, "https://nobody.example/#me"]);
  expect(await status(BOB, URL_)).toBe(200);
  expect((await adapter.load(URL_, signal())).behind).toBeUndefined();
});

it("never gives access where a change should only take it away", async () => {
  const { adapter, status } = await setup();
  await adapter.load(URL_, signal());
  await expect(adapter.setPerson(URL_, BOB, "viewer", { narrowOnly: true })).rejects.toMatchObject({
    code: "would-grant",
  });
  expect(await status(BOB, URL_)).toBe(403);
});

it.each([
  { mode: "link", role: "editor" },
  { mode: "signed-in", role: "viewer" },
] as const)("does not open a calendar to everyone as $mode $role", async (general) => {
  const { adapter } = await setup();
  await adapter.load(URL_, signal());
  await expect(adapter.setGeneral(URL_, general)).rejects.toMatchObject({ code: "unsupported" });
});

it("stops between two steps when it is told to", async () => {
  const { adapter, status } = await setup();
  await adapter.load(URL_, signal());
  const stopped = AbortSignal.abort();
  await expect(adapter.setPerson(URL_, BOB, "viewer", { signal: stopped })).rejects.toThrow();
  expect(await status(BOB, URL_)).toBe(403);
});

it("lists the groups that reach any part of the calendar", async () => {
  const { wac, adapter } = await setup();
  await adapter.load(URL_, signal());
  const group = `${ROOT}groups/family.ttl#it`;
  const acl = await (await wac.pod.fetch(`${FOLDER}.acl`)).text();
  await wac.pod.fetch(`${FOLDER}.acl`, {
    method: "PUT",
    headers: { "content-type": "text/turtle" },
    body: `${acl}
      <#family> a <http://www.w3.org/ns/auth/acl#Authorization>;
        <http://www.w3.org/ns/auth/acl#agentGroup> <${group}>;
        <http://www.w3.org/ns/auth/acl#accessTo> <${FOLDER}>;
        <http://www.w3.org/ns/auth/acl#default> <${FOLDER}>;
        <http://www.w3.org/ns/auth/acl#mode> <http://www.w3.org/ns/auth/acl#Read>.`,
  });
  expect((await adapter.load(URL_, signal())).groups).toEqual([group]);
});

it("locks the dialog once the owner's app may no longer read who has access", async () => {
  let gone = false;
  const { session } = await setup();
  const fetch = (async (input, init) =>
    gone && String(input).endsWith("/team/.acl")
      ? new Response(null, { status: 403 })
      : session.fetch(input, init)) as typeof globalThis.fetch;
  const adapter = new CalendarSharingAdapter({ ...session, fetch }, FOLDER);
  await adapter.load(URL_, signal());
  gone = true;
  expect((await adapter.load(URL_, signal())).readOnly).toBe("forbidden");
});

it("says a change failed, and shows what is left of it, when it can't be undone either", async () => {
  let writes = 0;
  const { adapter, status } = await setup({
    refuse: (method, url) => method === "PUT" && url.endsWith(".acl") && writes++ > 2,
  });
  await adapter.load(URL_, signal());
  await expect(adapter.setPerson(URL_, BOB, "viewer")).rejects.toMatchObject({ code: "network" });
  expect(await status(BOB, FIRST)).toBe(403);
  expect((await adapter.load(URL_, signal())).behind).toEqual({
    people: [BOB],
    resource: "the calendar's events",
  });
});

it("makes the events folder of a calendar that has none yet", async () => {
  const { wac, adapter, status } = await setup();
  const bare = `${ROOT}calendar/bare.ttl`;
  await calendarIO(wac.as(ALICE), ROOT).saveCalendar(bare, { title: "Bare" }, { create: true });
  const own = new CalendarSharingAdapter(wac.session(), `${ROOT}calendar/bare/`);
  await own.load(bare, signal());
  await own.setPerson(bare, BOB, "viewer");
  expect(await status(BOB, `${ROOT}calendar/bare/`)).toBe(200);
  expect(adapter.contents).toBe(FOLDER);
});

it.each([
  [403, "forbidden"],
  [500, "network"],
])("does not share a calendar whose events folder can't be made (%i)", async (status, code) => {
  const { wac } = await setup();
  const bare = `${ROOT}calendar/bare.ttl`;
  await calendarIO(wac.as(ALICE), ROOT).saveCalendar(bare, { title: "Bare" }, { create: true });
  const fetch = (async (input, init) =>
    init?.method === "PUT" && String(input).endsWith("/bare/")
      ? new Response(null, { status })
      : wac.as(ALICE)(input, init)) as typeof globalThis.fetch;
  const own = new CalendarSharingAdapter(
    { ...wac.session(), fetch } as PodSession,
    `${ROOT}calendar/bare/`,
  );
  await expect(own.load(bare, signal())).rejects.toMatchObject({ code });
});

it("takes removed access off events that have rules of their own", async () => {
  const { wac, adapter, status } = await setup();
  await adapter.load(URL_, signal());
  await adapter.setPerson(URL_, BOB, "viewer");
  // Sharing one event further, in Drive, copies the folder's rules to it.
  await addGrant(
    [FIRST],
    {
      agent: { type: "webid", id: CAROL },
      role: "viewer",
      inherited: false,
      source: `${FIRST}.acl`,
    },
    { fetch: wac.as(ALICE), webId: ALICE, root: ROOT },
  );
  await adapter.setPerson(URL_, BOB, null);
  expect(await status(BOB, FIRST)).toBe(200);
  const result = await adapter.clearInside(adapter.contents, { type: "webid", id: BOB });
  expect(result).toMatchObject({ changed: [FIRST], remaining: [], unchecked: [] });
  expect(await status(BOB, FIRST)).toBe(403);
  expect(await status(CAROL, FIRST)).toBe(200);
});

it("leaves the calendar as it was when its folder can't be opened as far", async () => {
  let refusing = false;
  const { session, adapter, status } = await setup({
    refuse: (method, url) => refusing && method === "PUT" && url === `${FOLDER}.acl`,
  });
  const { VerifiedWacSharingAdapter } = await import("../src/shell/share/verified-wac-adapter");
  const parts = new VerifiedWacSharingAdapter(session);
  await parts.load(URL_, signal());
  await parts.setPerson(URL_, BOB, "viewer");
  await adapter.load(URL_, signal());
  refusing = true;
  await expect(adapter.matchAccess(URL_, [BOB])).rejects.toThrow();
  expect(await status(BOB, URL_)).toBe(200);
  expect(await status(BOB, FIRST)).toBe(403);
});
it("no longer counts as the owner's alone, so nothing is put there unasked", async () => {
  const { session, adapter } = await setup();
  const calendar = { container: FOLDER };
  expect(await isPrivateCalendar(session, calendar)).toBe(true);
  await adapter.load(URL_, signal());
  await adapter.setPerson(URL_, BOB, "viewer");
  expect(await isPrivateCalendar(session, calendar)).toBe(false);
  await adapter.setPerson(URL_, BOB, null);
  expect(await isPrivateCalendar(session, calendar)).toBe(true);
});

describe("who else sees a calendar", () => {
  it("counts people and says when anyone can", async () => {
    const { session, adapter } = await setup();
    const audience = () => calendarAudience(session, { container: FOLDER });
    expect(await audience()).toEqual({ people: 0, link: false });
    await adapter.load(URL_, signal());
    await adapter.setPerson(URL_, BOB, "viewer");
    expect(await audience()).toEqual({ people: 1, link: false });
    await adapter.setGeneral(URL_, { mode: "link", role: "viewer" });
    expect(await audience()).toEqual({ people: 1, link: true });
  });
  it("says nothing when it can't be read", async () => {
    const { session } = await setup();
    const fetch = async () => new Response(null, { status: 503 });
    expect(await calendarAudience({ ...session, fetch }, { container: FOLDER })).toBeUndefined();
  });
  it.each([
    [{ people: 0, link: false }, undefined],
    [{ people: 1, link: false }, "Shared with 1 person"],
    [{ people: 2, link: false }, "Shared with 2 people"],
    [{ people: 2, link: true }, "Anyone with the link can see it"],
  ])("puts %o in words", (audience, text) => {
    expect(audienceText(audience)).toBe(text);
  });
});
