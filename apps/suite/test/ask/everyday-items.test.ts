// AUTHORED-BY Claude Opus 5.6
/** Meal plans, the food diary, music and the owner's own profile, as Ask reads them. */
import { answerQuestion, type PodItem } from "@jeswr/pod-ask";
import { buildMeal, buildSymptom } from "@jeswr/solid-health-diary";
import { serializeMealPlan, serializeRecipe } from "@jeswr/solid-recipe";
import { NS } from "@jeswr/suite-vocab";
import { Parser, Store } from "n3";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { fillDemoSamples } from "../../src/apps/ask/lib/demo-samples";
import { type PodDocument, podItems } from "../../src/apps/ask/lib/items";
import { readPodItems } from "../../src/apps/ask/lib/pod-items";
import { PlaybackEvent, Playlist, Track } from "../../src/apps/music/lib/model";
import { DEMO_ROOT, DEMO_WEBID } from "../../src/lib/demo-pod/constants";
import { createDemoPod } from "../../src/lib/demo-pod/pod";
import { buildDemoStory } from "../../src/lib/demo-pod/story";
import type { PodSession } from "../../src/lib/session/pod-session";

const ROOT = "https://alice.pod.example/";
const ALICE = `${ROOT}profile/card#me`;
const now = new Date("2026-12-24T12:00:00Z");
const timeZone = "Europe/London";
const parsed = (path: string, turtle: string): PodDocument => ({
  url: `${ROOT}${path}`,
  dataset: new Store(new Parser({ baseIRI: `${ROOT}${path}` }).parse(turtle)),
});
const read = (documents: PodDocument[], profile?: Store) =>
  podItems(
    documents,
    { storageUrl: ROOT, webId: ALICE, name: "Alice Wilder", ...(profile ? { profile } : {}) },
    { now, timeZone },
  );
const facts = (item: PodItem | undefined) =>
  Object.fromEntries((item?.facts ?? []).map(({ label, value }) => [label, value]));

describe("the meal plan", () => {
  const recipe = async (name: string) =>
    parsed(
      `recipes/${name.toLowerCase()}.ttl`,
      await serializeRecipe(`${ROOT}recipes/${name.toLowerCase()}.ttl`, {
        name,
        ingredients: [],
        instructions: [],
      }),
    );
  const week = async (path: string) =>
    parsed(
      path,
      await serializeMealPlan(`${ROOT}${path}`, {
        name: "2026-12-21",
        thursday: `${ROOT}recipes/soup.ttl#it`,
        sunday: `${ROOT}recipes/gone.ttl#it`,
      }),
    );
  it("puts each recipe on its day, by its name", async () => {
    const items = await read([await recipe("Soup"), await week("meal-plans/week.ttl")]);
    const planned = items.filter((item) => facts(item).type === "planned meal");
    expect(planned.map(({ title, date, href }) => [title, date, href])).toEqual([
      ["Soup", "2026-12-24", "/recipes"],
      ["A recipe that isn't in your pod", "2026-12-27", "/recipes"],
    ]);
  });
  it("has breakfasts, lunches and every dish of a dinner", async () => {
    const soup = `${ROOT}recipes/soup.ttl#it`;
    const bread = `${ROOT}recipes/bread.ttl#it`;
    const turtle = await serializeMealPlan(`${ROOT}meal-plans/week.ttl`, {
      name: "2026-12-21",
      thursday: soup,
      thursdayAlso: [bread],
      thursdayLunch: [soup],
      saturdayBreakfast: [bread],
    });
    const items = await read([
      await recipe("Soup"),
      await recipe("Bread"),
      parsed("meal-plans/week.ttl", turtle),
    ]);
    const planned = items.filter((item) => facts(item).type === "planned meal");
    expect(planned.map(({ title, date, group }) => [title, date, group])).toEqual([
      ["Soup", "2026-12-24", "Lunch"],
      ["Soup", "2026-12-24", "Dinner"],
      ["Bread", "2026-12-24", "Dinner"],
      ["Bread", "2026-12-26", "Breakfast"],
    ]);
    expect(new Set(planned.map(({ url }) => url)).size).toBe(4);
  });
  it("takes no plan from a folder that Recipes doesn't use, or without a Monday", async () => {
    const elsewhere = await read([await week("drive/week.ttl")]);
    expect(elsewhere.filter((item) => facts(item).type)).toEqual([]);
    const strange = await serializeMealPlan(`${ROOT}meal-plans/x.ttl`, {
      name: "Some week",
      monday: `${ROOT}recipes/soup.ttl#it`,
    });
    expect(await read([parsed("meal-plans/x.ttl", strange)])).toEqual([]);
  });
});

describe("the food diary", () => {
  const meal = (name: string, at: string, ...foods: string[]): PodDocument => {
    const url = `${ROOT}health/diary/2026-12/${name}.ttl`;
    return {
      url,
      dataset: buildMeal(url, {
        startTime: new Date(at),
        items: foods.map((food) => ({ name: food, sourceConfidence: "manual" as const })),
      }),
    };
  };
  it("is one item for each meal, called by its hour where the owner is", async () => {
    const items = await read([
      meal("a", "2026-12-24T08:00:00Z", "Porridge", "Banana"),
      meal("b", "2026-12-24T12:10:00Z", "Soup"),
      meal("c", "2026-12-23T18:30:00Z", "Pasta"),
      meal("d", "2026-12-23T23:30:00Z", "Toast"),
    ]);
    expect(items.map(({ title, group, href }) => [title, group, href])).toEqual([
      ["Porridge, Banana", "Breakfast", "/health/diary?date=2026-12-24"],
      ["Soup", "Lunch", "/health/diary?date=2026-12-24"],
      ["Pasta", "Dinner", "/health/diary?date=2026-12-23"],
      ["Toast", "Snack", "/health/diary?date=2026-12-23"],
    ]);
    const { text } = answerQuestion("What did I have for lunch today?", items, { now, timeZone });
    expect(text).toContain("soup");
    expect(text).not.toContain("porridge");
  });
  it("says how bad a symptom was only when that was written down", async () => {
    const url = (name: string) => `${ROOT}health/diary/2026-12/${name}.ttl`;
    const onset = new Date("2026-12-20T09:00:00Z");
    const items = await read([
      {
        url: url("s"),
        dataset: buildSymptom(url("s"), {
          onset,
          symptomType: "headache",
          severity: 4,
          note: "Too much screen.",
        }),
      },
      { url: url("t"), dataset: buildSymptom(url("t"), { onset, symptomType: "fatigue" }) },
      { url: url("u"), dataset: new Store() },
    ]);
    expect(items.map((item) => [item.title, item.text, facts(item)])).toEqual([
      ["Headache", "Too much screen.", { type: "symptom", severity: "4 out of 10" }],
      ["Fatigue", undefined, { type: "symptom" }],
    ]);
  });
});

describe("music", () => {
  const library = new Store();
  const url = `${ROOT}music/tracks/catalog.ttl`;
  const tide = new Track(`${url}#tide`, library).stampType();
  tide.title = "Low Tide";
  tide.genre = "Folk";
  const lists = new Store();
  const listUrl = `${ROOT}music/playlists/ghent.ttl`;
  const list = new Playlist(`${listUrl}#it`, lists).stampType();
  list.title = "Ghent";
  list.setTracks([`${url}#tide`, `${url}#unknown`]);
  const history = new Store();
  const historyUrl = `${ROOT}music/history/2026-12.ttl`;
  for (const [id, track, day] of [
    ["1", `${url}#tide`, "2026-12-20"],
    ["2", `${url}#tide`, "2026-12-02"],
    ["3", `${url}#deleted`, "2026-12-03"],
  ] as const) {
    const play = new PlaybackEvent(`${historyUrl}#${id}`, history).stampType();
    play.trackIri = track;
    play.startTime = new Date(`${day}T10:00:00Z`);
  }
  it("has each song once, with its plays, and leaves out one that has no name", async () => {
    const items = await read([
      { url, dataset: library, modified: "2026-12-01T00:00:00Z" },
      { url: listUrl, dataset: lists },
      { url: historyUrl, dataset: history },
    ]);
    expect(items).toHaveLength(2);
    const [song, playlist] = items as [PodItem, PodItem];
    expect(song).toMatchObject({
      title: "Low Tide",
      kind: "media",
      app: "music",
      plays: ["2026-12-02T10:00:00.000Z", "2026-12-20T10:00:00.000Z"],
      modified: "2026-12-01T00:00:00Z",
    });
    expect(facts(song)).toEqual({ type: "song", genre: "Folk" });
    expect(playlist).toMatchObject({ title: "Ghent", text: "Low Tide" });
    expect(playlist.href).toMatch(/^\/music\/p\//);
    expect(facts(playlist)).toEqual({ type: "playlist", songs: "2" });
  });
  it("names a song that was only ever played somewhere else", async () => {
    const played = parsed(
      "integrations/spotify/music/recently-played.ttl",
      `@prefix s: <${NS.SCHEMA}>.
       <#p> a s:ListenAction; s:object <https://open.spotify.com/track/1>;
         s:startTime "2026-12-20T10:00:00Z"^^<${NS.XSD}dateTime>.
       <https://open.spotify.com/track/1> s:name "Harbour Lights"; s:byArtist [ s:name "The Quays" ].`,
    );
    const items = await read([played]);
    expect(items.map((item) => [item.title, facts(item).by, item.plays?.length])).toEqual([
      ["Harbour Lights", "The Quays", 1],
    ]);
  });
});

describe("the owner's profile", () => {
  const profile = (turtle: string) =>
    new Store(
      new Parser({ baseIRI: `${ROOT}profile/card` }).parse(
        `@prefix v: <${NS.VCARD}>. @prefix foaf: <${NS.FOAF}>. ${turtle}`,
      ),
    );
  it("says what it says of the owner, and nothing of anybody else", async () => {
    const [me, ...others] = await read(
      [],
      profile(`<#me> v:hasEmail <mailto:alice@example.org>, [ v:value <mailto:work@example.org> ];
        v:hasTelephone <tel:+441632960001>; v:bday "1990-05-17"; v:role "Designer";
        v:organization-name "Northbank"; foaf:homepage <https://alice.example/>;
        v:hasAddress [ v:street-address "1 Quay Street"; v:locality "Merewick" ].
        <#bob> v:hasEmail <mailto:bob@example.org>.`),
    );
    expect(others).toEqual([]);
    expect(me?.title).toBe("Alice Wilder");
    const emails = me?.facts?.filter(({ label }) => label === "email").map(({ value }) => value);
    expect(emails?.sort()).toEqual(["alice@example.org", "work@example.org"]);
    expect(facts(me)).toMatchObject({
      type: "profile",
      phone: "+441632960001",
      address: "1 Quay Street, Merewick",
      birthday: "1990-05-17",
      organisation: "Northbank",
      role: "Designer",
      website: "https://alice.example/",
      webid: ALICE,
    });
  });
  it("leaves out only the part that is written in a strange way", async () => {
    const [me] = await read(
      [],
      profile(`<#me> v:title "Baker"; foaf:homepage "not a link"; v:hasEmail <javascript:x>.`),
    );
    expect(facts(me)).toEqual({ type: "profile", role: "Baker", webid: ALICE });
    expect(await read([], profile(`<#me> foaf:name "Alice".`))).toEqual([]);
  });
});

describe("the demo pod", () => {
  let items: readonly PodItem[];
  beforeAll(async () => {
    vi.useFakeTimers({ now, toFake: ["Date"] });
    const pod = createDemoPod({
      root: DEMO_ROOT,
      snapshot: await buildDemoStory(now.getTime()),
    });
    const session = {
      mode: "demo",
      webId: DEMO_WEBID,
      displayName: "Alice Wilder",
      storageUrl: DEMO_ROOT,
      fetch: pod.fetch,
    } as unknown as PodSession;
    await fillDemoSamples(session);
    ({ items } = await readPodItems(session, {
      signal: new AbortController().signal,
      now,
      timeZone,
    }));
    vi.useRealTimers();
  }, 120_000);
  it.each([
    ["What's for dinner tonight?", "Red lentil dal"],
    ["What's on the meal plan this week?", "“Blueberry oat pancakes” for breakfast on Saturday"],
    ["What's for lunch today?", "Roasted tomato"],
    ["What did I eat yesterday?", "dinner: "],
    ["What have I been listening to?", "Most recently you played “"],
    ["Who do I listen to most?", "Sol Anara most"],
    ["What's on my Ghent weekend playlist?", "“Paper Moon”"],
    ["When did I last have a headache?", "4 out of 10"],
    ["What's my email address?", "alice.wilder@example.org"],
    ["What is my job?", "Designer"],
    ["Where do I work?", "Northbank Studio"],
    ["How much have I got left to spend on food?", "left for groceries"],
    ["Which recipes use lentils?", "Red lentil dal"],
  ])("answers %s", (question, part) => {
    const answer = answerQuestion(question, items, { now, timeZone, owner: "Alice Wilder" });
    expect(answer.text).toContain(part);
    expect(answer.unchecked).toBeUndefined();
  });
});
