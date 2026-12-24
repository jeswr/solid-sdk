// AUTHORED-BY Claude Opus 5.6
/** What the apps and importers really write, as Home shows it. */
import { fetchRdf } from "@jeswr/fetch-rdf";
import { serializeMediaLog } from "@jeswr/solid-media-log";
import { expect, it } from "vitest";
import { type DomainItem, discoverDomainItems } from "../src/apps/home/lib/model/discovery";
import { subjectOf } from "../src/apps/home/lib/model/rdf";
import { type RegisteredLocation, readTypeIndexes } from "../src/apps/home/lib/model/type-index";
import { itemActions } from "../src/apps/home/state/presentation";
import { recentWork, weekEvents } from "../src/apps/home/state/today";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { buildDemoSeed, DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/seed";
import { encodeRef } from "../src/lib/refs";

const PREFIXES = `@prefix schema: <https://schema.org/>. @prefix vcard: <http://www.w3.org/2006/vcard/ns#>.
@prefix meeting: <http://www.w3.org/ns/pim/meeting#>. @prefix dct: <http://purl.org/dc/terms/>.`;

async function shown(files: Record<string, string>, typeIndex: RegisteredLocation[] = []) {
  const pod = createDemoPod({
    root: DEMO_ROOT,
    seed: Object.entries(files).map(([path, body]) => ({
      path,
      body: PREFIXES + body,
      contentType: "text/turtle",
    })),
  });
  const { items, failures } = await discoverDomainItems("all", {
    storage: DEMO_ROOT,
    fetch: pod.fetch,
    typeIndex,
  });
  expect(failures).toEqual([]);
  return items.map((item) => [item.dataType?.id ?? item.domain.id, item.title]);
}

it("reads the demo's week without calling a calendar an unreadable event", async () => {
  const pod = createDemoPod({ root: DEMO_ROOT, seed: await buildDemoSeed(Date.now()) });
  const { dataset } = await fetchRdf(DEMO_WEBID, { fetch: pod.fetch });
  const { locations } = await readTypeIndexes(pod.fetch, DEMO_WEBID, dataset, DEMO_ROOT);
  const { items } = await discoverDomainItems("all", {
    storage: DEMO_ROOT,
    webId: DEMO_WEBID,
    fetch: pod.fetch,
    typeIndex: locations,
  });
  const of = (id: string) => items.filter((item: DomainItem) => item.dataType?.id === id);
  const types = of("agenda").flatMap((item) => subjectOf(item.dataset, item.subject).types);
  expect(types).toContain("https://jeswr.org/ns/sectors/scheduling#Calendar");
  expect(weekEvents(items, new Date(), "UTC").unread).toBe(false);
  // Notes are marked as Docs documents too.
  expect(of("notes").length).toBeGreaterThan(0);
  expect(of("docs").every((item) => !item.url.includes("/notes/"))).toBe(true);
});

it("finds each workbook in its own folder, opens it in Sheets and never deletes its index", async () => {
  const pod = createDemoPod({
    root: DEMO_ROOT,
    seed: [
      {
        path: "sheets/budget/index.ttl",
        body: `${PREFIXES}<#it> a schema:SpreadsheetDigitalDocument, schema:Dataset;
          schema:name "Budget"; dct:modified "2026-12-21T10:00:00Z".`,
        contentType: "text/turtle",
      },
      { path: "sheets/budget/workbook.json", body: "{}", contentType: "application/json" },
    ],
  });
  const { items, failures } = await discoverDomainItems("all", {
    storage: DEMO_ROOT,
    fetch: pod.fetch,
    typeIndex: [
      {
        forClass: "https://schema.org/SpreadsheetDigitalDocument",
        container: `${DEMO_ROOT}sheets/`,
      },
    ],
  });
  expect(failures).toEqual([]);
  expect(items.map(({ title }) => title)).toEqual(["Budget"]);
  const [work] = recentWork(items, DEMO_ROOT);
  expect(work?.href).toBe(`/sheets/s/${encodeRef(`${DEMO_ROOT}sheets/budget/`)}`);
  expect(itemActions(items[0] as DomainItem, DEMO_ROOT).map(({ id }) => id)).not.toContain(
    "delete",
  );
});

it("titles a log entry with the film or book it is about", async () => {
  const url = `${DEMO_ROOT}media/log/x.ttl`;
  const entry = await serializeMediaLog(url, {
    title: "Paddington",
    kind: "film",
    status: "finished",
  });
  const pod = [{ forClass: "https://jeswr.org/ns/media-log#LogEntry", instance: url }];
  expect(await shown({ "media/log/x.ttl": entry }, pod)).toEqual([["media-log", "Paddington"]]);
});

it("shows other apps' records kept in the contacts, mail and chat folders", async () => {
  const items = await shown(
    {
      "mail/m1.ttl": `<#it> a schema:EmailMessage; schema:name "Tenancy agreement".`,
      "chat/index.ttl": `<#this> a meeting:LongChat; dct:title "Project room".`,
      "contacts/vip.ttl": `<#it> a <https://other.example/Lead>; schema:name "Lead: Ana".`,
      "mail/x.ttl": `<#it> a <https://other.example/Thing>.`,
      "contacts/groups.ttl": `<> schema:about <ana.ttl>.`,
    },
    ["mail/", "chat/"].map((path) => ({
      forClass: "https://schema.org/EmailMessage",
      container: DEMO_ROOT + path,
    })),
  );
  expect(items.toSorted()).toEqual([
    ["conversations", "Project room"],
    ["conversations", "Tenancy agreement"],
    ["other", "Lead: Ana"],
    ["other", "x.ttl"],
  ]);
});

it("keeps imported visits apart from saved places", async () => {
  const path = "integrations/google/visits.ttl";
  expect(
    await shown(
      {
        [path]: `<#it> a schema:Place; schema:startTime "2026-05-04T12:00:00.000Z".`,
        "integrations/google/named.ttl": `<#it> a schema:Place; schema:address "1 High Street";
        schema:startTime "2026-05-04T12:00:00Z".`,
        "integrations/other/saved.ttl": `<#it> a schema:Place; schema:name "Old town".`,
        "places/places/saved.ttl": `<#it> a schema:Place; schema:name "The library".`,
      },
      [
        {
          forClass: "https://schema.org/Place",
          container: `${DEMO_ROOT}places/places/`,
        },
      ],
    ),
  ).toEqual(
    expect.arrayContaining([
      ["journeys", expect.stringMatching(/^Visit, .*2026/)],
      ["journeys", "1 High Street"],
      ["journeys", "Old town"],
      ["places", "The library"],
    ]),
  );
});

it("names a week's meal plan, and a day written without a time as that day", async () => {
  const items = await shown(
    {
      "recipes/plan.ttl": `<#it> a <https://jeswr.org/ns/recipe#MealPlan>; schema:name "2026-12-21".`,
      "journal/a.ttl": `<#it> a <https://jeswr.org/ns/journal#Entry>; schema:dateCreated "2026-12-21".`,
    },
    ["recipes/", "journal/"].map((path) => ({
      forClass: "https://schema.org/Recipe",
      container: DEMO_ROOT + path,
    })),
  );
  const titles = items.map(([, title]) => title);
  expect(titles).toContainEqual(expect.stringMatching(/^Meal plan, week of .*21.*2026/));
  expect(titles).toContainEqual(expect.stringMatching(/^Journal entry, .*21.*2026/));
});

it("goes on with a presentation in Slides, and leaves the journal out", async () => {
  const pod = createDemoPod({
    root: DEMO_ROOT,
    seed: [
      ["slides/map.ttl", `<#it> a schema:PresentationDigitalDocument; schema:name "Map"`],
      ["publish/site.ttl", `<#it> a schema:WebSite; schema:name "My site"`],
      ["journal/a.ttl", `<#it> a <https://jeswr.org/ns/journal#Entry>; schema:name "Tuesday"`],
    ].map(([path, body]) => ({
      path: path as string,
      body: `${PREFIXES}${body}; dct:modified "2026-12-21T10:00:00Z".`,
      contentType: "text/turtle",
    })),
  });
  const { items } = await discoverDomainItems("all", {
    storage: DEMO_ROOT,
    fetch: pod.fetch,
    typeIndex: ["slides/", "publish/", "journal/"].map((path) => ({
      forClass: "https://schema.org/WebSite",
      container: DEMO_ROOT + path,
    })),
  });
  const deck = new URLSearchParams({ deck: `${DEMO_ROOT}slides/map.ttl` });
  expect(recentWork(items, DEMO_ROOT).map(({ app, href }) => [app, href])).toEqual([
    ["slides", `/slides?${deck}`],
    ["publish", "/publish"],
  ]);
});

it("never offers Contacts' own lists as records, or their deletion", async () => {
  const { buildDemoStory } = await import("../src/lib/demo-pod/story");
  const pod = createDemoPod({ root: DEMO_ROOT, snapshot: await buildDemoStory(Date.now()) });
  const { dataset } = await fetchRdf(DEMO_WEBID, { fetch: pod.fetch });
  const { locations } = await readTypeIndexes(pod.fetch, DEMO_WEBID, dataset, DEMO_ROOT);
  const { items } = await discoverDomainItems("all", {
    storage: DEMO_ROOT,
    webId: DEMO_WEBID,
    fetch: pod.fetch,
    typeIndex: locations,
  });
  const inBook = items.filter(({ url }) => /\/contacts\/[^/]+$/.test(url));
  expect(inBook.map(({ url }) => url)).not.toContain(`${DEMO_ROOT}contacts/people.ttl`);
  for (const item of inBook)
    expect(itemActions(item, DEMO_ROOT, true, DEMO_WEBID).map(({ id }) => id)).not.toContain(
      "delete",
    );
  expect(items.filter((item) => item.dataType?.id === "spreadsheets")).toHaveLength(3);
});

it("keeps a recipe outside Recipes' folder on Home's own page", async () => {
  const pod = createDemoPod({
    root: DEMO_ROOT,
    seed: [
      {
        path: "integrations/other/soup.ttl",
        body: `${PREFIXES}<#it> a schema:Recipe; schema:name "Soup"; dct:modified "2026-12-21T10:00:00Z".`,
        contentType: "text/turtle",
      },
    ],
  });
  const { items } = await discoverDomainItems("all", {
    storage: DEMO_ROOT,
    fetch: pod.fetch,
    typeIndex: [],
  });
  expect(recentWork(items, DEMO_ROOT).map(({ app }) => app)).toEqual(["home"]);
});

it("opens a board and a recipe themselves, not the front page of their app", async () => {
  const types = {
    "whiteboards/plan.ttl": "<https://jeswr.org/ns/drawing#Scene>",
    "recipes/soup.ttl": "schema:Recipe",
    "recipes/week.ttl": "<https://jeswr.org/ns/recipe#MealPlan>",
  };
  const pod = createDemoPod({
    root: DEMO_ROOT,
    seed: Object.entries(types).map(([path, type]) => ({
      path,
      body: `${PREFIXES}<#it> a ${type}; schema:name "One"; dct:modified "2026-12-21T10:00:00Z".`,
      contentType: "text/turtle",
    })),
  });
  const { items } = await discoverDomainItems("all", {
    storage: DEMO_ROOT,
    fetch: pod.fetch,
    typeIndex: ["whiteboards/", "recipes/"].map((path) => ({
      forClass: "https://schema.org/Recipe",
      container: DEMO_ROOT + path,
    })),
  });
  expect(new Set(recentWork(items, DEMO_ROOT).map(({ href }) => href))).toEqual(
    new Set([
      `/whiteboard?${new URLSearchParams({ board: `${DEMO_ROOT}whiteboards/plan.ttl` })}`,
      `/recipes?recipe=${encodeRef(`${DEMO_ROOT}recipes/soup.ttl`)}`,
      "/recipes?view=plan",
    ]),
  );
});
