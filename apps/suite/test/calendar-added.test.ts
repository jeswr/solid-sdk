// AUTHORED-BY Claude Opus 5.6
import { parseRdf } from "@jeswr/fetch-rdf";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CALENDAR_CLASS } from "../src/apps/calendar/lib/model";
import {
  addCalendar,
  MAX_ADDED,
  mergeAdded,
  readAdded,
  removeAdded,
  updateAdded,
} from "../src/apps/calendar/state/added";
import { discoverCalendars } from "../src/apps/calendar/state/repository";
import { PALETTE } from "../src/apps/calendar/state/view";
import { OWN, THEIRS, twoPeople } from "./calendar-shared-pods";

beforeEach(() => {
  vi.stubGlobal("fetch", async () => new Response(null, { status: 401 }));
});
afterEach(() => vi.unstubAllGlobals());

const TEAM = `${THEIRS}team.ttl`;
const colour = PALETTE[2] as string;

it("keeps added calendars in the person's private index, and asks none of them for anything", async () => {
  const pods = await twoPeople();
  const session = pods.session();
  const before = await discoverCalendars(session);
  expect(before.added).toEqual([]);
  await addCalendar(session, { url: TEAM, title: "Team", owner: "Alice", colour });
  const { added, calendars } = await discoverCalendars(session);
  expect(added).toEqual([
    { url: TEAM, title: "Team", owner: "Alice", colour, indexes: [expect.stringMatching(OWN)] },
  ]);
  // It is not one of their own.
  expect(calendars.map(({ url }) => url)).toEqual(before.calendars.map(({ url }) => url));
  expect(pods.sent.filter(({ url }) => !url.startsWith(OWN))).toEqual([]);
  // The next sign-in, on another device, finds it too.
  expect((await discoverCalendars(pods.session())).added).toEqual(added);
});
it("changes the entry of a calendar that is added again, rather than listing it twice", async () => {
  const pods = await twoPeople();
  const session = pods.session();
  await addCalendar(session, { url: TEAM, title: "Team", owner: "Alice", colour });
  await addCalendar(session, { url: TEAM, title: "The team", colour });
  const { added } = await discoverCalendars(session);
  expect(added).toMatchObject([{ url: TEAM, title: "The team", colour }]);
  expect(added[0]).not.toHaveProperty("owner");
});
it("recolours and removes one calendar and leaves the others", async () => {
  const pods = await twoPeople();
  const session = pods.session();
  const other = `${THEIRS}choir.ttl`;
  await addCalendar(session, { url: TEAM, title: "Team", colour });
  await addCalendar(session, { url: other, title: "Choir", colour });
  const [choir, team] = (await discoverCalendars(session)).added;
  if (!team || !choir) throw new Error("Two calendars were added");
  await updateAdded(session, team, { colour: PALETTE[4] as string });
  expect((await discoverCalendars(session)).added).toEqual([
    choir,
    { ...team, colour: PALETTE[4] },
  ]);
  await removeAdded(session, team);
  expect((await discoverCalendars(session)).added).toEqual([choir]);
  // Taking off what is already gone changes nothing.
  await removeAdded(session, team);
  expect((await discoverCalendars(session)).added).toEqual([choir]);
  expect((await discoverCalendars(session)).calendars.length).toBeGreaterThan(0);
});
it("starts again from the newer list when another device changed it meanwhile, and not for ever", async () => {
  const pods = await twoPeople();
  const session = pods.session();
  await addCalendar(session, { url: TEAM, title: "Team", colour });
  const [team] = (await discoverCalendars(session)).added;
  if (!team) throw new Error("A calendar was added");
  let conflicts = 2;
  pods.hooks.intercept = async (method) =>
    method === "PUT" && conflicts-- > 0 ? new Response(null, { status: 412 }) : undefined;
  await updateAdded(session, team, { title: "The team" });
  expect((await discoverCalendars(session)).added).toMatchObject([{ title: "The team" }]);
  conflicts = 100;
  await expect(removeAdded(session, team)).rejects.toMatchObject({ status: 412 });
  expect(conflicts).toBe(96);
});
it("reads only named calendars at web addresses outside the person's own pod", async () => {
  const index = `${OWN}settings/privateTypeIndex.ttl`;
  const entry = (instance: string, more = '; rdfs:label "Named"') =>
    `[] a solid:TypeRegistration; solid:forClass <${CALENDAR_CLASS}>; solid:instance <${instance}>${more}.`;
  const dataset = await parseRdf(
    `@prefix solid: <http://www.w3.org/ns/solid/terms#>.
     @prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#>.
     @prefix schema: <https://schema.org/>.
     ${entry(`${OWN}calendar/own.ttl`)}
     ${entry("https://a.example/unnamed.ttl", "")}
     ${entry("ftp://a.example/file.ttl")}
     ${entry("urn:uuid:1")}
     ${entry("https://a.example/blank.ttl#it", '; rdfs:label "  "; schema:color "javascript:red"')}
     [] a solid:TypeRegistration; solid:forClass <${CALENDAR_CLASS}>; rdfs:label "No address".
     [] a solid:TypeRegistration; rdfs:label "No class"; solid:instance <https://a.example/x.ttl>.`,
    "text/turtle",
    { baseIRI: index },
  );
  expect(readAdded(dataset, OWN, index)).toEqual([
    {
      url: "https://a.example/blank.ttl",
      title: "Calendar",
      colour: expect.stringMatching(/^oklch/),
      indexes: [index],
    },
  ]);
});
it("lists a calendar once when two indexes name it, in order of name, up to a limit", () => {
  const one = (title: string, index: string, url = `https://a.example/${title}.ttl`) => ({
    url,
    title,
    colour,
    indexes: [index],
  });
  expect(
    mergeAdded([one("B", "x"), one("A", "x"), one("A", "y"), one("A", "x", "https://0.example/")]),
  ).toEqual([
    one("A", "x", "https://0.example/"),
    { ...one("A", "x"), indexes: ["x", "y"] },
    one("B", "x"),
  ]);
  expect(
    mergeAdded(Array.from({ length: MAX_ADDED + 5 }, (_, n) => one(String(n), "x"))),
  ).toHaveLength(MAX_ADDED);
});
