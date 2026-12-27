// AUTHORED-BY Claude Opus 5.6
import { serialize } from "@jeswr/rdf-serialize";
import { buildDeck, newDeck, newSlide, serializeDeck } from "@jeswr/solid-slides";
import { SetFrom, TermAs, TermFrom, TermWrapper } from "@rdfjs/wrapper";
import { DataFactory } from "n3";
import { assert, expect, it, vi } from "vitest";
import { connectSlides } from "../../src/apps/slides/lib/data/connect";
import {
  DeckVersions,
  keepingVersions,
  VERSION_INTERVAL_MS,
} from "../../src/apps/slides/lib/data/versions";
import { SlidesStore } from "../../src/apps/slides/state/slides-store";
import { createDemoPod } from "../../src/lib/demo-pod/pod";
import { buildDemoSeed, DEMO_ROOT, DEMO_WEBID } from "../../src/lib/demo-pod/seed";
import type { PodSession } from "../../src/lib/session/pod-session";

const setup = async () => {
  const pod = createDemoPod({
    root: DEMO_ROOT,
    seed: await buildDemoSeed(Date.now(), { calendar: false }),
  });
  const state = { time: Date.UTC(2026, 11, 24, 9), refuse: false, unreadable: false };
  const http: typeof fetch = async (input, init) =>
    state.refuse && String(input).includes("/.versions/")
      ? new Response(null, { status: 507 })
      : state.unreadable
        ? new Response(null, { status: 503 })
        : pod.fetch(input, init);
  const session: PodSession = {
    mode: "demo",
    fetch: http,
    webId: DEMO_WEBID,
    storageUrl: DEMO_ROOT,
    displayName: "Demo",
    subscribe: pod.subscribe,
    reset: async () => {},
  };
  const opened = await connectSlides(session);
  await opened.initialise();
  const versions = new DeckVersions(session, opened.container, () => state.time);
  return { opened, versions, state, repository: keepingVersions(opened, versions), pod };
};
const named = (name: string) => ({ ...newDeck(), name });

it("restores the earlier grouping, entrances and additional slide properties from version history", async () => {
  const { opened, versions, repository, pod } = await setup();
  const original = {
    ...named("Garden"),
    slides: [
      {
        ...newSlide("opening"),
        pointByPoint: true,
        body: "Plant\n\nWater",
        objects: ["seed", "water"].map((id, index) => ({
          id,
          x: index * 200,
          y: 50,
          width: 150,
          height: 80,
          group: "garden",
          text: id,
          entrance: "fade",
          entranceClick: 3,
        })),
      },
    ],
  };
  const file = await opened.create(original);
  const dataset = buildDeck(file.url, original);
  const node = new TermWrapper(`${file.url}#slide-opening`, dataset, DataFactory);
  SetFrom.subjectPredicate(
    node,
    "http://purl.org/dc/terms/subject",
    TermAs.term,
    TermFrom.itself,
  ).add(DataFactory.literal("Spring planting", "en"));
  const write = async (etag: string, body: string) => {
    const response = await pod.fetch(file.url, {
      method: "PUT",
      headers: { "content-type": "text/turtle", "if-match": etag },
      body,
    });
    expect(response.ok).toBe(true);
  };
  await write(file.etag, await serialize([...dataset]));
  await versions.keep(file.url, { now: true });
  // A previous release could save just the fields it understood.
  const earlier = await opened.read(file.url);
  await write(
    earlier.etag,
    await serializeDeck(file.url, { ...original, slides: [newSlide("opening")] }),
  );
  const [entry] = await versions.list(file.url);
  assert.isDefined(entry);
  const historic = await versions.open(file.url, entry);
  const current = await opened.read(file.url);
  const store = new SlidesStore(repository, [current], vi.fn());
  try {
    await versions.keep(file.url, { now: true });
    expect(store.restoreVersion(file.url, current.deck, historic)).toBe(true);
    await store.flush();
    const restored = await opened.read(file.url);
    expect(restored.deck.slides).toMatchObject(original.slides);
    expect(await (await pod.fetch(file.url)).text()).toContain("Spring planting");
    expect(await versions.list(file.url)).toHaveLength(2);
  } finally {
    store.dispose();
  }
});

it("keeps what a save replaces, about every ten minutes, newest first", async () => {
  const { opened, versions, repository, state } = await setup();
  let item = await opened.create(named("First"));
  for (const name of ["Second", "Third"]) item = await repository.save(item, named(name));
  // Only the presentation as it was before this visit, not every keystroke since.
  let list = await versions.list(item.url);
  expect(list).toHaveLength(1);
  expect((await versions.open(item.url, list[0] as (typeof list)[0])).name).toBe("First");
  state.time += VERSION_INTERVAL_MS;
  item = await repository.save(item, named("Fourth"));
  list = await versions.list(item.url);
  const names = await Promise.all(list.map(async (v) => (await versions.open(item.url, v)).name));
  expect(names).toEqual(["Third", "First"]);
  expect((await opened.read(item.url)).deck.name).toBe("Fourth");
});

it("lists the versions apart from the presentations", async () => {
  const { opened, repository } = await setup();
  const item = await opened.create(named("One"));
  await repository.save(item, named("Two"));
  const { decks, broken } = await opened.list();
  expect(decks.map(({ deck }) => deck.name)).toContain("Two");
  expect(decks.map(({ deck }) => deck.name)).not.toContain("One");
  expect(broken).toEqual([]);
});

it("doesn't keep the blank start of a new presentation, or anything as the page goes away", async () => {
  const { opened, versions, repository, state } = await setup();
  const fresh = await repository.create(named(""));
  await repository.save(fresh, named("Written"));
  expect(await versions.list(fresh.url)).toEqual([]);
  const item = await opened.create(named("Old"));
  state.time += VERSION_INTERVAL_MS;
  versions.leaving = true;
  const saved = await repository.save(item, named("New"), true);
  expect(await versions.list(item.url)).toEqual([]);
  // A tab that is only hidden lives on: its first save used to lose the state before the visit.
  versions.leaving = false;
  await repository.save(saved, named("Newer"), true);
  const [version] = await versions.list(item.url);
  expect((await versions.open(item.url, version as never)).name).toBe("New");
});

it("saves the work even when a version can't be kept, and tries again next time", async () => {
  const { opened, versions, repository, state } = await setup();
  let item = await opened.create(named("Before"));
  state.refuse = true;
  item = await repository.save(item, named("After"));
  await expect(versions.keep(item.url, { now: true })).rejects.toThrow();
  state.refuse = false;
  expect(await versions.list(item.url)).toEqual([]);
  item = await repository.save(item, named("Later"));
  expect(await versions.list(item.url)).toHaveLength(1);
});

it("keeps the present state on request, however recent the last version", async () => {
  const { opened, versions } = await setup();
  const item = await opened.create(named("Now"));
  await versions.keep(item.url);
  await versions.keep(item.url);
  await versions.keep(item.url, { now: true });
  expect(await versions.list(item.url)).toHaveLength(2);
});

it("leaves presentations outside the collection alone", async () => {
  const { opened, versions } = await setup();
  for (const url of [`${DEMO_ROOT}drive/talk.ttl`, `${opened.container}folder/talk.ttl`]) {
    expect(versions.covers(url)).toBe(false);
    await expect(versions.keep(url, { now: true })).resolves.toBeUndefined();
  }
});

it("refuses a version that isn't a presentation", async () => {
  const { opened, versions } = await setup();
  const item = await opened.create(named("Fine"));
  await versions.keep(item.url, { now: true });
  const [version] = await versions.list(item.url);
  await expect(
    versions.open(`${opened.container}other.ttl`, {
      ...version,
      url: `${DEMO_ROOT}settings/privateTypeIndex.ttl`,
    } as never),
  ).rejects.toThrow("This version can't be opened");
});

it("doesn't stop a save when what it replaces can't be read, but says so when asked for a version", async () => {
  const { opened, versions, state } = await setup();
  const item = await opened.create(named("Kept"));
  state.unreadable = true;
  await expect(versions.keep(item.url)).resolves.toBeUndefined();
  await expect(versions.keep(item.url, { now: true })).rejects.toThrow();
  state.unreadable = false;
  await versions.keep(item.url);
  const [version] = await versions.list(item.url);
  // A store that didn't record what the copy is: every presentation is Turtle.
  const { contentType: _, ...bare } = version as NonNullable<typeof version>;
  expect((await versions.open(item.url, bare)).name).toBe("Kept");
});
