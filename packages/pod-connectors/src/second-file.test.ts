// AUTHORED-BY Claude Opus 5.6
/**
 * People add a second file: another year, another profile, another account. Nothing the first
 * one brought may go, and adding the first one again must not double it.
 */
import { DataFactory, Store } from "n3";
import { describe, expect, it, vi } from "vitest";
import { STRAVA_GPX } from "../test/activity-fixtures.js";
import {
  AMAZON_CSV,
  APPLE_XML,
  CHATGPT_JSON,
  GARMIN_CSV,
  GOODREADS_CSV,
  LETTERBOXD_DIARY,
  NETFLIX_CSV,
  POCKET_CSV,
  SPOTIFY_EXTENDED_JSON,
  STEAM_JSON,
  STORYGRAPH_CSV,
  STRAVA_CSV,
  TAKEOUT_ACTIVITY,
  TAKEOUT_VCF,
  TELEGRAM_CHAT_JSON,
  UBER_CSV,
  WHATSAPP_TXT,
  WHOOP_SLEEPS,
  zipOf,
} from "../test/export-samples.js";
import { type FileImportAdapter, runFileImport } from "./core/file-import.js";
import type { ReplacementLoss } from "./core/stored-records.js";
import {
  createStorageMemoryPod,
  type MemoryPod,
  memoryFile,
  sparseImport,
  streamedBytesFile,
  TEST_POD_ROOT,
  testPodWriter,
} from "./core/testing.js";
import {
  CLASSES,
  ExerciseAction,
  Message,
  OnlineAccount,
  TravelAction,
  WatchAction,
} from "./core/vocab.js";
import { fileAdapterById } from "./file-adapters.js";
import { stravaAdapter } from "./strava/adapter.js";
import { STRAVA_FIXTURES, type StravaActivity } from "./strava/fixtures.js";
import { chatName } from "./whatsapp/file-adapter.js";

const RDF_TYPE = DataFactory.namedNode("http://www.w3.org/1999/02/22-rdf-syntax-ns#type");

async function add(
  id: string,
  pod: MemoryPod,
  content: string | Uint8Array,
  name = "export",
  onReplace = vi.fn(async (_loss: ReplacementLoss) => "replace" as const),
) {
  await runFileImport({
    adapter: fileAdapterById(id) as FileImportAdapter,
    file:
      typeof content === "string"
        ? memoryFile(name, content)
        : streamedBytesFile(name, content, 4096),
    podWriter: testPodWriter(pod, id),
    onReplace,
  });
  return onReplace;
}
/** Every typed thing an adapter stored, apart from what describes the runs. */
function records(pod: MemoryPod, id: string): string[] {
  const root = `${TEST_POD_ROOT}integrations/${id}/`;
  const subjects = pod
    .urls()
    .filter((url) => url.startsWith(root) && !url.endsWith("_provenance.ttl"))
    .flatMap((url) => pod.dataset(url).getSubjects(RDF_TYPE, null, null))
    .map(({ value }) => value)
    .filter((value) => value.startsWith(root));
  return [...new Set(subjects)].sort();
}
const document = (pod: MemoryPod, id: string, slug: string) => {
  const url = `${TEST_POD_ROOT}integrations/${id}/${slug}`;
  return { url, dataset: pod.dataset(url) };
};

describe("a second file from the same service", () => {
  it.each<[string, string | Uint8Array, string | Uint8Array]>([
    ["netflix", NETFLIX_CSV, 'Title,Date\n"Night Ferry",3/1/2026\n'],
    ["amazon-orders", AMAZON_CSV, AMAZON_CSV.replace("111-0000001", "222-0000002")],
    ["uber", UBER_CSV, UBER_CSV.replaceAll("2026-04-01", "2026-05-01")],
    ["goodreads", GOODREADS_CSV, GOODREADS_CSV.replace("101,", "102,")],
    ["storygraph", STORYGRAPH_CSV, STORYGRAPH_CSV.replace("Glass Orchard", "Salt Path")],
    ["apple-health", APPLE_XML, APPLE_XML.replaceAll("2026-06-01", "2026-06-08")],
    ["chatgpt", CHATGPT_JSON, CHATGPT_JSON.replace("synthetic-1", "synthetic-2")],
    ["steam", STEAM_JSON, STEAM_JSON.replace('"appid":1', '"appid":2')],
    ["telegram", TELEGRAM_CHAT_JSON, TELEGRAM_CHAT_JSON.replace('"id":1,', '"id":2,')],
    ["whatsapp", WHATSAPP_TXT, WHATSAPP_TXT.replaceAll("14/02/2026", "15/02/2026")],
    ["garmin", GARMIN_CSV, GARMIN_CSV.replace("2026-06-01", "2026-06-08")],
    ["garmin", GARMIN_CSV, GARMIN_CSV.replace("Running", "Cycling")],
    ["whoop", WHOOP_SLEEPS, WHOOP_SLEEPS.replaceAll("2026-06-0", "2026-06-1")],
    [
      "spotify",
      new TextEncoder().encode(SPOTIFY_EXTENDED_JSON),
      new TextEncoder().encode(SPOTIFY_EXTENDED_JSON.replace("2026-01-02T03", "2026-01-02T05")),
    ],
    ["activity-files", STRAVA_GPX, STRAVA_GPX.replaceAll("2026-", "2025-")],
    ["pocket", POCKET_CSV, POCKET_CSV.replaceAll("ferns", "moss")],
  ])("adds to what %s brought before", async (id, first, second) => {
    const pod = await createStorageMemoryPod();
    await add(id, pod, first);
    const before = records(pod, id);
    expect(before.length).toBeGreaterThan(0);
    const asked = await add(id, pod, second);
    const both = records(pod, id);
    expect(both).toEqual(expect.arrayContaining(before));
    expect(both.length).toBeGreaterThan(before.length);
    expect(asked).not.toHaveBeenCalled();
    await add(id, pod, first);
    expect(records(pod, id)).toEqual(both);
  });

  it("tells conversations without an id apart by what they hold, not by their place", async () => {
    const pod = await createStorageMemoryPod();
    const chat = (text: string, time?: number) => ({
      title: "New chat",
      create_time: time,
      mapping: { a: { message: { author: { role: "user" }, content: { parts: [text] } } } },
    });
    await add("chatgpt", pod, JSON.stringify([chat("Ferns?", 1_770_000_000), chat("Moss?")]));
    await add("chatgpt", pod, JSON.stringify([chat("Bread?"), chat("Moss?")]));
    expect(records(pod, "chatgpt")).toHaveLength(3);
  });
});

describe("WhatsApp chats", () => {
  const line = (time: string, sender: string, text: string) =>
    `[14/02/2026, ${time}] ${sender}: ${text}\n`;
  const Slug = "social/whatsapp-chat.ttl";
  const messages = (pod: MemoryPod) => {
    const { dataset } = document(pod, "whatsapp", Slug);
    return records(pod, "whatsapp").map((subject) => new Message(subject, dataset, DataFactory));
  };

  it("keeps both chats when a second one is added, with the names their files give", async () => {
    const pod = await createStorageMemoryPod();
    const same = line("09:00:00", "Me", "Happy new year");
    await add(
      "whatsapp",
      pod,
      same + line("09:01:00", "Alex", "You too"),
      "WhatsApp Chat with Alex.txt",
    );
    await add(
      "whatsapp",
      pod,
      same + line("09:02:00", "Sam", "Cheers"),
      "WhatsApp Chat with Sam.txt",
    );
    expect(
      messages(pod)
        .map(({ conversation }) => conversation)
        .sort(),
    ).toEqual(["Alex", "Alex", "Sam", "Sam"]);
  });

  it("recognises messages from a longer export of the same chat, and counts repeats", async () => {
    const pod = await createStorageMemoryPod();
    const twice = line("09:00:00", "Alex", "ok").repeat(2);
    await add("whatsapp", pod, twice);
    expect(messages(pod)).toHaveLength(2);
    await add("whatsapp", pod, line("08:00:00", "Sam", "earlier") + twice);
    expect(messages(pod)).toHaveLength(3);
    // Same place in the file, sender and time as a stored message, but another text.
    await add("whatsapp", pod, line("09:00:00", "Alex", "no"));
    await add("whatsapp", pod, line("09:00:00", "Alex", "no"));
    expect(
      messages(pod)
        .map(({ text }) => text)
        .sort(),
    ).toEqual(["earlier", "no", "ok", "ok"]);
  });

  it("matches stored messages that lack a sender, text or time, and passes over other things", async () => {
    const pod = await createStorageMemoryPod();
    const url = document(pod, "whatsapp", Slug).url;
    const dataset = new Store();
    new Message(`${url}#msg-bare`, dataset, DataFactory).mark();
    new ExerciseAction(`${url}#run`, dataset, DataFactory).mark();
    new Message(DataFactory.blankNode(), dataset, DataFactory).mark();
    await testPodWriter(pod, "whatsapp").write({
      ...{ slug: Slug, category: "social", forClass: CLASSES.Message, dataset },
    });
    await add("whatsapp", pod, "[99/99/2026, 09:00:00] Alex: hello\n");
    expect(messages(pod)).toHaveLength(3);
  });

  it.each([
    ["WhatsApp Chat with Alex.txt", "Alex"],
    ["WhatsApp Chat - Harbour walk.zip", "Harbour walk"],
    ["Downloads/WhatsApp Chat with Alex (2).txt", "Alex"],
    ["_chat.txt", undefined],
    ["notes.txt", undefined],
  ])("reads the chat name of %s", (name, chat) => {
    expect(chatName(name)).toBe(chat);
  });
});

describe("Letterboxd", () => {
  const Reviews = `Date,Name,Year,Letterboxd URI,Rating,Rewatch,Review,Tags,Watched Date
2026-03-02,Paper Lanterns,2024,https://boxd.it/aaaa,4,,Lovely,,2026-03-01
2026-04-02,Night Ferry,2023,,3,,Slow,,2026-04-01
`;
  const Later = LETTERBOXD_DIARY.replace("aaaa", "bbbb").replaceAll("2026-03", "2026-05");
  const Watchlist = "Date,Name,Year,Letterboxd URI\n2026-01-01,Salt Path,2025,https://boxd.it/c\n";
  const viewings = (pod: MemoryPod, kind: string) => {
    const { dataset } = document(pod, "letterboxd", `media/letterboxd/${kind}.ttl`);
    return records(pod, "letterboxd")
      .map((subject) => new WatchAction(subject, dataset, DataFactory))
      .filter(({ types }) => types.has(CLASSES.WatchAction));
  };

  it("adds a later diary and keeps the review an earlier export attached", async () => {
    const pod = await createStorageMemoryPod();
    await add("letterboxd", pod, zipOf({ "diary.csv": LETTERBOXD_DIARY, "reviews.csv": Reviews }));
    await add("letterboxd", pod, Later, "diary.csv");
    await add("letterboxd", pod, LETTERBOXD_DIARY + Later.split("\n")[1], "diary.csv");
    expect(
      viewings(pod, "diary")
        .map(({ reviewBody }) => reviewBody)
        .sort(),
    ).toEqual(["Lovely", undefined]);
  });

  it("keeps one record of a review however it arrives", async () => {
    const pod = await createStorageMemoryPod();
    await add("letterboxd", pod, Reviews, "reviews.csv");
    expect(viewings(pod, "reviews")).toHaveLength(2);
    const zip = zipOf({ "diary.csv": LETTERBOXD_DIARY, "reviews.csv": Reviews });
    const asked = await add("letterboxd", pod, zip);
    await add("letterboxd", pod, Reviews, "reviews.csv");
    await add("letterboxd", pod, zip);
    expect(asked).not.toHaveBeenCalled();
    expect(
      viewings(pod, "reviews")
        .map(({ name }) => name)
        .sort(),
    ).toEqual(["Night Ferry", "Paper Lanterns"]);
  });

  it("knows its earlier reviews beside a node of someone else's", async () => {
    const pod = await createStorageMemoryPod();
    await add("letterboxd", pod, Reviews, "reviews.csv");
    const { url } = document(pod, "letterboxd", "media/letterboxd/reviews.ttl");
    const body = `${pod.get(url)}\n[] <https://schema.org/name> "Mine" .\n`;
    await pod.fetch(url, { method: "PUT", headers: { "content-type": "text/turtle" }, body });
    await add("letterboxd", pod, Reviews, "reviews.csv");
    expect(viewings(pod, "reviews")).toHaveLength(2);
    expect(pod.get(url)).toContain('"Mine"');
  });

  it("asks before a new watchlist drops films from the old one", async () => {
    const pod = await createStorageMemoryPod();
    await add("letterboxd", pod, Watchlist, "watchlist.csv");
    const next = Watchlist.replace("Salt Path", "Night Ferry");
    const asked = await add("letterboxd", pod, next, "watchlist.csv");
    expect(asked).toHaveBeenCalledOnce();
    expect(asked.mock.calls[0]?.[0]).toMatchObject({ items: 1, stored: 1, names: ["Salt Path"] });
  });
});

it("gives a second Steam account its own record", async () => {
  const pod = await createStorageMemoryPod();
  const account = (steamid: string | undefined, personaname: string) =>
    JSON.stringify({ steamid, personaname, games: [] });
  await add("steam", pod, account("1", "Alex"));
  await add("steam", pod, account("2", "Sam"));
  await add("steam", pod, account("2", "Sammy"));
  await add("steam", pod, account("1", "Lex"));
  const { dataset } = document(pod, "steam", "social/steam-account.ttl");
  const names = records(pod, "steam").map(
    (subject) => new OnlineAccount(subject, dataset, DataFactory).accountName,
  );
  expect(names.sort()).toEqual(["Lex", "Sammy"]);
});

describe("a Strava activity whose type changed", () => {
  const counts = (pod: MemoryPod) => {
    const workouts = document(pod, "strava", "fitness/activities.ttl");
    const rides = document(pod, "strava", "travel/rides.ttl");
    const holds = (
      at: typeof rides,
      kind: typeof ExerciseAction | typeof TravelAction,
      type: string,
    ) => new kind(`${at.url}#activity-9001`, at.dataset, DataFactory).types.has(type);
    return [
      holds(workouts, ExerciseAction, CLASSES.ExerciseAction),
      holds(rides, TravelAction, CLASSES.TravelAction),
    ];
  };
  const [header, run] = STRAVA_CSV.split("\n") as [string, string];
  const only = `${header}\n${run}\n`;

  it("moves with it when a new file is added", async () => {
    const pod = await createStorageMemoryPod();
    await add("strava", pod, STRAVA_CSV);
    expect(counts(pod)).toEqual([true, false]);
    const asked = await add("strava", pod, only.replace(",Run,", ",Ride,"));
    expect(counts(pod)).toEqual([false, true]);
    await add("strava", pod, only);
    expect(counts(pod)).toEqual([true, false]);
    expect(records(pod, "strava")).toHaveLength(2);
    expect(asked).not.toHaveBeenCalled();
  });

  it.each([undefined, "1"])("moves with it on a live sync (cursor %s)", async (cursor) => {
    const pod = await createStorageMemoryPod();
    await add("strava", pod, STRAVA_CSV);
    const ride: StravaActivity = {
      id: 9001,
      sport_type: "Ride",
      start_date: "2026-06-01T06:30:00Z",
    };
    const [template] = STRAVA_FIXTURES;
    await sparseImport(
      stravaAdapter,
      [
        { ...(template as (typeof STRAVA_FIXTURES)[number]), json: [ride] },
        { ...(template as (typeof STRAVA_FIXTURES)[number]), json: [] },
      ],
      { pod, cursor },
    );
    expect(counts(pod)).toEqual([false, true]);
  });
});

it("keeps everything from an earlier Google Takeout when a later one holds less", async () => {
  const pod = await createStorageMemoryPod();
  const takeout = (activity: string, contacts: string) =>
    zipOf({
      "Takeout/My Activity/YouTube/MyActivity.json": activity,
      "Takeout/Contacts/All Contacts/All Contacts.vcf": contacts,
    });
  const keep = vi.fn(async () => "keep" as const) as never;
  const second = TAKEOUT_VCF.replaceAll("Alex", "Sam").replaceAll("alex", "sam");
  await add("google-takeout", pod, takeout(TAKEOUT_ACTIVITY, TAKEOUT_VCF + second), "t.zip", keep);
  const before = records(pod, "google-takeout");
  const later = TAKEOUT_ACTIVITY.replaceAll("fern", "rose").replace("2026-05", "2026-06");
  await add("google-takeout", pod, takeout(later, second), "t.zip", keep);
  const after = records(pod, "google-takeout");
  expect(after).toEqual(expect.arrayContaining(before));
  expect(after.length).toBe(before.length + 1);
});
