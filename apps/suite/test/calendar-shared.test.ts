// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type CalendarEvent, CalendarHttpError } from "../src/apps/calendar/lib/model";
import { loadRange } from "../src/apps/calendar/state/repository";
import {
  consented,
  isPrivate,
  loadSharedCalendar,
  noteConsent,
  SHARED_WAIT_MS,
  SharedLinkError,
  SharedSaveError,
  sharedAccount,
  sharedAddress,
  sharedAddresses,
  sharedProblem,
} from "../src/apps/calendar/state/shared";
import { sharedCalendarHref } from "../src/apps/calendar/state/shared-link";
import { type CalendarInfo, isReadOnly, PALETTE } from "../src/apps/calendar/state/view";
import { type SolidSession, THEIRS, twoPeople } from "./calendar-shared-pods";
import { ALICE } from "./forms-pod";

const plan: CalendarEvent = { name: "Plan", start: "2026-11-02", end: "2026-11-03" };
const COLOUR = PALETTE[3] as string;
const FROM = new Date(2026, 10, 1);
const TO = new Date(2026, 10, 30);

beforeEach(() => {
  vi.stubGlobal("fetch", async () => new Response(null, { status: 401 }));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
async function agree(session: SolidSession, url: string) {
  for (const address of sharedAddresses(url)) await session.grantResource?.(address);
  noteConsent(session, url);
}

it("names a calendar in a link and reads it back, without a fragment or query", () => {
  const href = sharedCalendarHref(`${THEIRS}team.ttl`);
  expect(href).toMatch(/^\/calendar\/shared\?calendar=/);
  const ref = (link: string) => new URL(link, "https://suite.example").searchParams.get("calendar");
  expect(sharedAddress(ref(href))).toBe(`${THEIRS}team.ttl`);
  expect(sharedAddress(ref(sharedCalendarHref(`${THEIRS}team.ttl?a=b#it`)))).toBe(
    `${THEIRS}team.ttl`,
  );
  expect(sharedAddress(null)).toBeUndefined();
  expect(sharedAddress("%%%")).toBeUndefined();
});

describe("opening another person's calendar", () => {
  it("sends nothing that identifies the reader until they agree, for that calendar alone", async () => {
    const pods = await twoPeople();
    const team = await pods.calendar("team", "Team", { plan }, "viewer");
    const choir = await pods.calendar("choir", "Choir", { plan }, "viewer");
    const session = pods.session();
    const refused = await loadSharedCalendar(session, team.url).catch((error) => error);
    expect(isPrivate(refused)).toBe(true);
    expect(pods.sent.every(({ who }) => who === undefined)).toBe(true);
    await agree(session, team.url);
    const { calendar, mayAsk } = await loadSharedCalendar(session, `${team.url}#it`);
    expect(calendar).toMatchObject({
      url: team.url,
      title: "Team",
      container: team.folder,
      shared: { host: "pod.example", canEdit: false },
    });
    expect(isReadOnly(calendar)).toBe(true);
    expect(mayAsk).toBe(false);
    expect((await loadRange(session, [calendar], FROM, TO, "Europe/London")).events).toHaveLength(
      1,
    );
    expect(isPrivate(await loadSharedCalendar(session, choir.url).catch((error) => error))).toBe(
      true,
    );
  });
  it("asks only for what is in the calendar's own folder, whatever that folder lists", async () => {
    const pods = await twoPeople();
    const team = await pods.calendar("listing", "Team", { plan }, "link");
    const session = pods.session();
    const { calendar } = await loadSharedCalendar(session, team.url);
    const strangers = ["https://192.168.1.1/a.ttl", "https://elsewhere.example/b.ttl"];
    pods.hooks.intercept = async (method, url) =>
      url === team.folder && method === "GET"
        ? new Response(
            `<> <http://www.w3.org/ns/ldp#contains> ${[...strangers, `${team.folder}plan.ttl`]
              .map((member) => `<${member}>`)
              .join(", ")}.`,
            { headers: { "content-type": "text/turtle" } },
          )
        : undefined;
    pods.sent.length = 0;
    const { warnings } = await loadRange(session, [calendar], FROM, TO, "Europe/London");
    expect(warnings).toMatchObject([{ calendarUrl: team.url, whole: true }]);
    expect(pods.sent.every(({ url }) => url.startsWith(team.folder))).toBe(true);
  });
  it("lets the person change it once its pod says they may", async () => {
    const pods = await twoPeople();
    const team = await pods.calendar("edited", "Team", { plan }, "editor");
    const session = pods.session();
    await agree(session, team.url);
    const { calendar } = await loadSharedCalendar(session, team.url);
    expect(calendar.shared.canEdit).toBe(true);
    expect(isReadOnly(calendar)).toBe(false);
  });
  it("opens a calendar anyone can see without an account, and says there may be more to ask", async () => {
    const pods = await twoPeople();
    const team = await pods.calendar("open", "Team", { plan }, "link");
    const session = pods.session();
    // Its pod says what everyone may do, and not whether this person may do more.
    const silent = await loadSharedCalendar(session, team.url);
    expect(silent.calendar.shared.canEdit).toBe(false);
    expect(silent.mayAsk).toBe(true);
    expect(pods.sent.every(({ method }) => method === "GET" || method === "HEAD")).toBe(true);
    // Having agreed, and still told nothing, the person is not promised that they can change it.
    noteConsent(session, team.url);
    const asked = await loadSharedCalendar(session, team.url);
    expect(asked.calendar.shared.canEdit).toBe(false);
    expect(asked.mayAsk).toBe(false);
  });
  it.each([
    ["says nothing about access", undefined, 409, true],
    ["says nothing about access", undefined, 403, false],
    ["says nothing about access", undefined, 405, false],
    ["says only what everyone may do", 'user="read",public="read"', 409, true],
    ["says only what everyone may do", 'user="read",public="read"', 403, false],
  ])("asks the calendar itself where the folder %s (%#)", async (_, wacAllow, patch, canEdit) => {
    const pods = await twoPeople();
    const team = await pods.calendar("acp", "Team", { plan }, "viewer");
    const session = pods.session();
    const inner = session.fetch;
    const asked: string[] = [];
    const quiet: typeof fetch = async (input, init) => {
      const url = input instanceof Request ? input.url : String(input);
      if (init?.method === "PATCH") {
        asked.push(url);
        return new Response(null, { status: patch });
      }
      const response = await inner(input, init);
      const headers = new Headers(response.headers);
      headers.delete("wac-allow");
      if (wacAllow) headers.set("wac-allow", wacAllow);
      headers.set("accept-patch", "text/n3");
      return Object.defineProperty(
        new Response(init?.method === "HEAD" ? null : response.body, {
          status: response.status,
          headers,
        }),
        "url",
        { value: url },
      );
    };
    await agree(session, team.url);
    const { calendar, mayAsk } = await loadSharedCalendar(session, team.url, { transport: quiet });
    expect(calendar.shared.canEdit).toBe(canEdit);
    expect(isReadOnly(calendar)).toBe(!canEdit);
    expect(mayAsk).toBe(false);
    expect(asked).toEqual([team.url]);
  });
  it("refuses an address on the reader's own network, and a file that is no calendar", async () => {
    const pods = await twoPeople();
    const session = pods.session();
    const reason = async (url: string) =>
      loadSharedCalendar(session, url).then(
        () => "opened",
        (error) => (error instanceof SharedLinkError ? error.reason : error),
      );
    expect(await reason("https://192.168.1.1/calendar/a.ttl")).toBe("address");
    expect(await reason("http://pod.example/calendar/a.ttl")).toBe("address");
    expect(pods.sent).toEqual([]);
    expect(await reason(THEIRS)).toBe("wrong");
    const note = `${THEIRS}note.ttl`;
    for (const body of ["<#it> <https://schema.org/name> 'A note'.", "not turtle {"]) {
      pods.hooks.intercept = async (_method, url) =>
        url === note
          ? new Response(body, { status: 200, headers: { "content-type": "text/turtle" } })
          : new Response(null, { status: 200 });
      expect(await reason(note)).toBe("wrong");
    }
  });
  it("never treats a policy failure when opening the folder as permission to edit offline", async () => {
    const pods = await twoPeople();
    const team = await pods.calendar("policy", "Team", { plan }, "link");
    const offlineAccess = vi.fn(() => true);
    pods.hooks.intercept = async (method, url) => {
      if (method === "HEAD" && url === team.folder) throw new Error("Policy refused");
      return undefined;
    };
    await expect(loadSharedCalendar(pods.session(), team.url, { offlineAccess })).rejects.toThrow(
      "Policy refused",
    );
    expect(offlineAccess).not.toHaveBeenCalled();
  });
  it("fails when the events are closed to the reader, and shows a calendar that has none yet", async () => {
    const pods = await twoPeople();
    const team = await pods.calendar("closed", "Team", { plan }, "link");
    const session = pods.session();
    let status = 403;
    pods.hooks.intercept = async (_method, url) =>
      url === team.folder ? new Response(null, { status }) : undefined;
    await expect(loadSharedCalendar(session, team.url)).rejects.toMatchObject({ status: 403 });
    status = 404;
    const { calendar } = await loadSharedCalendar(session, team.url);
    expect(calendar.shared.canEdit).toBe(false);
    const range = () => loadRange(session, [calendar], FROM, TO, "Europe/London");
    expect(await range()).toEqual({ events: [], warnings: [] });
    status = 410;
    expect(await range()).toEqual({ events: [], warnings: [] });
    status = 403;
    expect((await range()).warnings).toMatchObject([{ whole: true }]);
  });
  it("prefers the name and colour the person knows it by", async () => {
    const pods = await twoPeople();
    const team = await pods.calendar("team", "Team", {}, "link");
    const known = { title: "Old", owner: "Alice", colour: COLOUR };
    const { calendar } = await loadSharedCalendar(pods.session(), team.url, { known });
    expect(calendar).toMatchObject({
      title: "Team",
      colour: COLOUR,
      shared: { owner: "Alice" },
    });
  });
  it("gives a calendar whose name shows nothing the name it is known by, or a plain one", async () => {
    const pods = await twoPeople();
    const blank = await pods.calendar("blank", "\u200b", {}, "link");
    const title = async (known?: { title: string; colour: string }) =>
      (await loadSharedCalendar(pods.session(), blank.url, { known })).calendar.title;
    expect(await title({ title: "Team", colour: COLOUR })).toBe("Team");
    expect(await title()).toBe("Calendar");
  });
  it("gives up on a pod that never answers, and passes on the caller's own signal", async () => {
    const waits: AbortSignal[] = [];
    const timeout = vi.spyOn(AbortSignal, "timeout");
    const pods = await twoPeople();
    const { fetch } = sharedAccount(pods.session(), `${THEIRS}team.ttl`, async (_input, init) => {
      waits.push(init?.signal as AbortSignal);
      return new Response();
    });
    await fetch(THEIRS);
    expect(timeout).toHaveBeenCalledWith(SHARED_WAIT_MS);
    const mine = new AbortController();
    await fetch(THEIRS, { signal: mine.signal });
    expect(waits[1]?.aborted).toBe(false);
    mine.abort();
    expect(waits[1]?.aborted).toBe(true);
    timeout.mockRestore();
  });
});

it("remembers an agreement for the account and calendar it was given for", async () => {
  const pods = await twoPeople();
  const session = pods.session();
  const url = `${THEIRS}remember.ttl`;
  expect(consented(session, url)).toBe(false);
  noteConsent(session, url);
  expect(consented(session, url)).toBe(true);
  expect(consented(session, `${THEIRS}other.ttl`)).toBe(false);
  expect(consented({ ...session, webId: ALICE }, url)).toBe(false);
});

describe("what other people's events may ask of this device", () => {
  it("shows what can be read and says that some can't", async () => {
    const pods = await twoPeople();
    const team = await pods.calendar("team", "Team", { plan, broken: plan }, "link");
    const session = pods.session();
    const { calendar } = await loadSharedCalendar(session, team.url);
    pods.hooks.intercept = async (_method, url) =>
      url.endsWith("broken.ttl")
        ? new Response("not turtle {", { headers: { "content-type": "text/turtle" } })
        : undefined;
    const { events, warnings } = await loadRange(session, [calendar], FROM, TO, "Europe/London");
    expect(events.map(({ data }) => data.name)).toEqual(["Plan"]);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).not.toHaveProperty("whole");
  });
  it("stops at a number of dates", async () => {
    const pods = await twoPeople();
    const daily = Object.fromEntries(
      Array.from({ length: 170 }, (_, n) => [
        `e${n}`,
        { ...plan, name: `E${n}`, recurrence: { frequency: "DAILY" } },
      ]),
    ) as Record<string, CalendarEvent>;
    const team = await pods.calendar("team", "Team", daily, "link");
    const { calendar } = await loadSharedCalendar(pods.session(), team.url);
    const { events, warnings } = await loadRange(
      pods.session(),
      [calendar],
      FROM,
      new Date(2026, 11, 30),
      "Europe/London",
    );
    expect(events).toHaveLength(5_000);
    expect(warnings).toMatchObject([{ title: "Team has too many events" }]);
  });
});

it("says in a few words why a calendar shows nothing", () => {
  const problem = (status: number) => sharedProblem(new CalendarHttpError(status, null));
  expect(problem(401)).toBe("Private");
  expect(problem(403)).toBe("No longer shared with you");
  expect(problem(404)).toBe("It isn't there any more");
  expect(problem(410)).toBe("It isn't there any more");
  expect(problem(500)).toBe("Can't be reached right now");
  expect(sharedProblem(new TypeError("network"))).toBe("Can't be reached right now");
  expect(sharedProblem(new SharedLinkError("address"))).toBe("Its address can't be opened");
  expect(sharedProblem(new SharedLinkError("wrong"))).toBe("It is no longer a calendar");
});
it("says why a change to someone else's calendar was not saved", () => {
  const calendar = { title: "Team", shared: { host: "pod.example" } } as CalendarInfo;
  const said = (cause: unknown, offline = false, where = calendar) =>
    new SharedSaveError(where, cause, offline).message;
  const http = (status: number) => new CalendarHttpError(status, null);
  expect(said(new TypeError(), true)).toMatch(/offline.*Team need a connection/);
  expect(said(http(403))).toBe("pod.example doesn't let you change Team.");
  expect(
    said(http(401), false, {
      ...calendar,
      shared: { ...calendar.shared, owner: "Alice" },
    } as CalendarInfo),
  ).toBe("Alice doesn't let you change Team.");
  expect(said(http(412))).toMatch(/changed this event/);
  expect(said(http(409))).toMatch(/changed this event/);
  expect(said(new TypeError())).toMatch(/Couldn't reach pod\.example/);
  expect(said(http(500))).toMatch(/pod\.example didn't save the change/);
  expect(new SharedSaveError(calendar, http(403), false).status).toBe(403);
});
