// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// The guest list that people with an event's link can see, on the memory pod through the real
// pod-access code.
import { createRequire } from "node:module";
import { parseRdf } from "@jeswr/fetch-rdf";
import { readContainerMembers } from "@jeswr/ldp-container";
import { StorageError } from "@jeswr/storage-client";
import type { DataFactory } from "@rdfjs/types";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  LISTED_DATES,
  MAX_LISTED_A_DATE,
  publicName,
  serializeGuestList,
} from "../src/guest-list.js";
import {
  appendRsvp,
  createEventsRepository,
  dayDate,
  EVENT_STATUS,
  type EventData,
  type EventsRepositoryOptions,
  entities,
  GuestListError,
  guestListAvailable,
  type Invitation,
  type ListedGuest,
  listedGuests,
  MAX_LISTED,
  type Reply,
  RSVP_RESPONSE,
  type RsvpData,
  readGuestList,
  readReplies,
  sameGuests,
  showsGuestList,
  UnshareError,
} from "../src/index.js";
import { eventData, OWNER, open, ROOT, refuse } from "./harness.js";

vi.mock("@jeswr/storage-client", async (original) => ({
  ...(await original<typeof import("@jeswr/storage-client")>()),
  createPodClient: vi.fn(),
}));
vi.mock("@jeswr/ldp-container", () => ({ readContainerMembers: vi.fn() }));
vi.mock("@jeswr/pod-type-index", () => ({ createTypeIndex: vi.fn() }));
beforeEach(() => vi.clearAllMocks());

const factory: DataFactory = createRequire(import.meta.resolve("@jeswr/model-runtime"))(
  "n3",
).DataFactory;
const url = `${ROOT}events/supper/index.ttl`;
const list = `${ROOT}events/supper/guest-list.ttl`;
const replies = `${ROOT}events/supper/rsvps/`;
const link = (patch: Partial<EventData> = {}): EventData => ({ ...eventData(), ...patch });
async function start(model: "wac" | "acp" = "wac", options: Partial<EventsRepositoryOptions> = {}) {
  const pod = await open(model, { factory, ...options });
  if (model === "acp") {
    // As on a Community Solid Server, a document's access rules go with it. The WAC pod keeps
    // them, so that rules left behind are covered too.
    const remove = pod.storage.delete.bind(pod.storage);
    pod.storage.delete = async (at, options) => {
      await remove(at, options);
      const rules = await pod.storage.head(`${at}.acr`).catch(() => undefined);
      if (rules) await remove(rules.url, { ifMatch: rules.etag as string });
    };
  }
  return pod;
}
const drop = async (pod: Awaited<ReturnType<typeof start>>, at: string) =>
  pod.storage.delete(at, { ifMatch: (await pod.storage.head(at)).etag as string });
const PUBLIC = { public: ["read"] };
const MODELS = ["wac", "acp"] as const;
const { yes, no, maybe } = RSVP_RESPONSE;
const SINCE = new Date("2027-01-01T12:00:00Z");
const NOW = new Date("2027-01-02T12:00:00Z");
let serial = 0;
const reply = (patch: Partial<Reply> = {}): Reply => ({
  event: `${url}#it`,
  url: `${replies}${++serial}.ttl`,
  guestKey: `key-${serial}`,
  displayName: "Cleo",
  response: yes,
  additionalGuests: 0,
  repliedAt: new Date(+SINCE + 1000),
  ...patch,
});
const event = { url };
const missing = async (pod: Awaited<ReturnType<typeof start>>, at = list) =>
  pod.storage.head(at).then(
    () => false,
    (error: StorageError) => error.code === "not-found",
  );

/** A promise to be resolved from outside. */
function signal() {
  let resolve = () => {};
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe("what the list says", () => {
  it("uses only undated answers after the host stops repeating", () => {
    const all = reply({ guestKey: "all" });
    const later = { ...all, response: no, onDate: dayDate("2027-03-15"), repliedAt: NOW };
    const one = reply({ displayName: "Kai", onDate: dayDate("2027-03-13") });
    const once = { url, startDate: new Date("2027-03-13T10:00Z") };
    expect(listedGuests([all, later, one], once, SINCE, NOW)).toEqual([
      { name: "Cleo", response: yes },
    ]);
  });
  it("has names and answers, by answer and then by name", () => {
    expect(
      listedGuests(
        [
          reply({ displayName: "Zed", response: no }),
          reply({ displayName: "Tavi", response: maybe, comment: "Private", additionalGuests: 0 }),
          reply({ displayName: "Marlowe", additionalGuests: 3 }),
          reply({ displayName: undefined, agent: "https://dana.example/me" }),
          reply({ displayName: "Bo" }),
          reply({ displayName: "bo@example.org" }),
        ],
        event,
        SINCE,
        NOW,
      ),
    ).toEqual([
      { name: "Bo", response: yes },
      { name: "Marlowe", response: yes },
      { response: yes },
      { response: yes },
      { name: "Tavi", response: maybe },
      { name: "Zed", response: no },
    ]);
  });
  it("leaves out an answer from before the list was opened, until it is given again", () => {
    const before = reply({ guestKey: "one", repliedAt: SINCE });
    expect(listedGuests([before], event, SINCE, NOW)).toEqual([]);
    // The server's time counts, not the one the guest claims.
    const claimed = reply({ receivedAt: new Date(+SINCE - 1), repliedAt: NOW });
    expect(listedGuests([claimed], event, SINCE, NOW)).toEqual([]);
    const again = reply({ guestKey: "one", response: no });
    expect(listedGuests([before, again], event, SINCE, NOW)).toEqual([
      { name: "Cleo", response: no },
    ]);
  });
  it.each([
    ["  Cleo \n Moss\u202e ", "Cleo Moss"],
    ["cleo@example.org", undefined],
    ["https://cleo.example/card#me", undefined],
    ["www.cleo.example", undefined],
    ["", undefined],
    [undefined, undefined],
    ["x".repeat(300), "x".repeat(100)],
  ])("shows the name %j as %j", (name, shown) => {
    expect(publicName(name)).toBe(shown);
  });
  it("compares lists whatever their order", () => {
    const one: ListedGuest[] = [{ name: "A", response: yes }, { response: no }];
    expect(sameGuests(one, [...one].reverse())).toBe(true);
    expect(sameGuests(one, one.slice(1))).toBe(false);
  });
  it("writes nothing but the event, names, answers and when it was opened", async () => {
    const body = await serializeGuestList(
      url,
      { since: SINCE, guests: [{ name: "Cleo", response: yes }, { response: maybe }] },
      factory,
    );
    const quads = [...(await parseRdf(body, "text/turtle", { baseIRI: list }))];
    expect(new Set(quads.map(({ predicate }) => predicate.value))).toEqual(
      new Set([
        "http://purl.org/dc/terms/created",
        "http://www.w3.org/1999/02/22-rdf-syntax-ns#type",
        "https://schema.org/object",
        "https://schema.org/rsvpResponse",
        "https://schema.org/name",
      ]),
    );
    expect(quads).toHaveLength(8);
  });
});

describe("what the list of an event that repeats says", () => {
  const weekly = link({
    startDate: new Date("2026-12-31T19:00:00Z"),
    repeats: "FREQ=WEEKLY",
    timeZone: "Europe/London",
    skippedDates: [dayDate("2027-01-14")],
  });
  const next = ["2027-01-07", "2027-01-21", "2027-01-28", "2027-02-04"];
  const on = (replies: Reply[], patch: Partial<EventData> = {}, now = NOW) =>
    listedGuests(replies, { ...weekly, ...patch, url }, SINCE, now);
  it("has the answers for each of the next four dates", () => {
    const later = new Date(+SINCE + 2000);
    const guests = on([
      reply({ displayName: "Bo" }),
      // Comes to all but one.
      reply({ displayName: "Cleo", guestKey: "cleo" }),
      reply({
        displayName: "Cleo",
        guestKey: "cleo",
        response: no,
        onDate: dayDate("2027-01-21"),
        repliedAt: later,
      }),
      reply({ displayName: "Dana", response: maybe, onDate: dayDate("2027-02-04") }),
      // About dates that aren't listed: over, skipped, and further on.
      ...["2026-12-31", "2027-01-14", "2027-02-11"].map((day) =>
        reply({ displayName: "Zed", onDate: dayDate(day) }),
      ),
    ]);
    expect(guests).toEqual([
      { name: "Bo", response: yes, day: next[0] },
      { name: "Cleo", response: yes, day: next[0] },
      { name: "Bo", response: yes, day: next[1] },
      { name: "Cleo", response: no, day: next[1] },
      { name: "Bo", response: yes, day: next[2] },
      { name: "Cleo", response: yes, day: next[2] },
      { name: "Bo", response: yes, day: next[3] },
      { name: "Cleo", response: yes, day: next[3] },
      { name: "Dana", response: maybe, day: next[3] },
    ]);
  });
  it("leaves out answers from before it was opened, for each date", () => {
    const before = reply({ guestKey: "one", repliedAt: SINCE });
    const again = reply({ guestKey: "one", onDate: dayDate("2027-01-07") });
    expect(on([before, again])).toEqual([{ name: "Cleo", response: yes, day: "2027-01-07" }]);
  });
  it("shows the last date once every date is over, with nobody from another date", () => {
    const one = { repeats: "FREQ=WEEKLY;COUNT=1" };
    expect(on([reply()], one)).toEqual([{ name: "Cleo", response: yes, day: "2026-12-31" }]);
    expect(on([reply({ onDate: dayDate("2027-01-07") })], one)).toEqual([]);
    expect(on([reply()], { ...one, skippedDates: [dayDate("2026-12-31")] })).toEqual([]);
  });
  it("uses the last date that went ahead in the host's zone and the newest answer for it", () => {
    const last = "2027-01-08";
    expect(
      on(
        [
          reply({ guestKey: "a" }),
          reply({
            guestKey: "a",
            onDate: dayDate(last),
            repliedAt: new Date(+SINCE + 2000),
            response: no,
          }),
          reply({ guestKey: "b", onDate: dayDate("2027-01-15") }),
          reply({ guestKey: "c", receivedAt: SINCE }),
        ],
        {
          repeats: "FREQ=WEEKLY;COUNT=3",
          timeZone: "Pacific/Auckland",
          skippedDates: [dayDate("2027-01-15")],
        },
        new Date("2028-01-01"),
      ),
    ).toEqual([{ name: "Cleo", response: no, day: last }]);
  });
  it("is as for one that doesn't repeat when the rule isn't understood", () => {
    expect(on([reply()], { repeats: "FREQ=YEARLY" })).toEqual([{ name: "Cleo", response: yes }]);
  });
  it("has a bounded number of guests for each date", () => {
    const many = Array.from({ length: MAX_LISTED + 5 }, () => reply());
    expect(on(many)).toHaveLength(LISTED_DATES * MAX_LISTED_A_DATE);
    expect(on(many, { repeats: undefined })).toHaveLength(MAX_LISTED);
  });
  it("tells dates apart when comparing lists", () => {
    const guest: ListedGuest = { name: "A", response: yes };
    expect(sameGuests([guest], [{ ...guest, day: "2027-01-07" }])).toBe(false);
    expect(sameGuests([{ ...guest, day: "2027-01-14" }], [{ ...guest, day: "2027-01-07" }])).toBe(
      false,
    );
  });
  it("writes the day beside the answer and the name, and nothing else", async () => {
    const guests = on([reply({ comment: "Private", agent: "https://dana.example/me" })]);
    const body = await serializeGuestList(url, { since: SINCE, guests }, factory);
    const quads = [...(await parseRdf(body, "text/turtle", { baseIRI: list }))];
    expect(new Set(quads.map(({ predicate }) => predicate.value))).toEqual(
      new Set([
        "http://purl.org/dc/terms/created",
        "http://www.w3.org/1999/02/22-rdf-syntax-ns#type",
        "https://schema.org/object",
        "https://schema.org/rsvpResponse",
        "https://schema.org/name",
        "https://jeswr.org/ns/events#onDate",
      ]),
    );
    expect(quads).toHaveLength(1 + 4 * 5);
    expect(
      quads
        .filter(({ predicate }) => predicate.value.endsWith("onDate"))
        .map((q) => q.object.value),
    ).toEqual(next.map((day) => `${day}Z`));
  });
});

describe("reading it as a guest", () => {
  const read = (body: string, status = 200) =>
    readGuestList(
      async () => new Response(body, { status, headers: { "content-type": "text/turtle" } }),
      url,
      factory,
    );
  const Prefix = "@prefix s: <https://schema.org/>. @prefix dct: <http://purl.org/dc/terms/>.";
  const Created = `<> dct:created "2027-01-01T12:00:00Z"^^<http://www.w3.org/2001/XMLSchema#dateTime>.`;
  it("skips entries that are not answers to this event, and cleans the names", async () => {
    expect(
      await read(`${Prefix} ${Created}
        <#1> a s:RsvpAction; s:object <index.ttl#it>; s:rsvpResponse s:RsvpResponseYes; s:name "bo@example.org".
        <#2> a s:RsvpAction; s:object <other.ttl#it>; s:rsvpResponse s:RsvpResponseYes; s:name "Other".
        <#3> a s:RsvpAction; s:object <index.ttl#it>; s:rsvpResponse <https://x.example/>; s:name "Odd".
        <https://x.example/#4> a s:RsvpAction; s:object <index.ttl#it>; s:rsvpResponse s:RsvpResponseYes.
        [] a s:RsvpAction; s:object <index.ttl#it>; s:rsvpResponse s:RsvpResponseYes.
        <#5> a s:RsvpAction; s:object <index.ttl#it>; s:rsvpResponse s:RsvpResponseNo; s:name "Cleo".`),
    ).toEqual({ since: SINCE, guests: [{ response: yes }, { name: "Cleo", response: no }] });
  });
  it("takes a bounded number of guests", async () => {
    const guests = Array.from({ length: MAX_LISTED + 5 }, (_, index) => ({
      name: `Guest ${index}`,
      response: yes,
    }));
    const found = await read(await serializeGuestList(url, { since: SINCE, guests }, factory));
    expect(found?.guests).toHaveLength(MAX_LISTED);
  });
  it("reads back the longest list of an event that repeats", async () => {
    const guests = Array.from({ length: LISTED_DATES }, (_, date) =>
      Array.from({ length: MAX_LISTED_A_DATE }, (_, index) => ({
        // The longest a name can be, in bytes.
        name: `${index}`.padStart(3, "0") + "\u{1f389}".repeat(97),
        response: yes,
        day: `2027-01-0${date + 1}`,
      })),
    ).flat();
    const found = await read(await serializeGuestList(url, { since: SINCE, guests }, factory));
    expect(found?.guests).toEqual(guests);
  });
  it("takes a bounded number of guests for each date, and in all", async () => {
    const some = (length: number, day: string) =>
      Array.from({ length }, () => ({ response: yes, day }));
    const one = [...some(MAX_LISTED_A_DATE + 5, "2027-01-07"), ...some(2, "2027-01-14")];
    const found = await read(await serializeGuestList(url, { since: SINCE, guests: one }, factory));
    expect(found?.guests).toHaveLength(MAX_LISTED_A_DATE + 2);
    const days = Array.from({ length: 6 }, (_, date) =>
      some(MAX_LISTED_A_DATE, `2027-01-0${date + 1}`),
    ).flat();
    const all = await read(await serializeGuestList(url, { since: SINCE, guests: days }, factory));
    expect(all?.guests).toHaveLength(LISTED_DATES * MAX_LISTED_A_DATE);
  });
  it("takes a missing, private or unfinished list for none, and passes on other failures", async () => {
    for (const status of [401, 403, 404]) expect(await read("", status)).toBeUndefined();
    expect(await read(Prefix)).toBeUndefined();
    await expect(read("", 500)).rejects.toMatchObject({ status: 500 });
  });
});

describe.each(MODELS)("on %s", (model) => {
  it("is off unless asked for, and is open to read and nothing more", async () => {
    const pod = await start(model);
    const plain = await pod.repository.create(link(), [], "supper");
    expect(showsGuestList(plain)).toBe(false);
    expect(await missing(pod)).toBe(true);
    expect(await pod.repository.guestList(plain)).toBeUndefined();

    const shown = await pod.repository.showGuestList(plain);
    expect(showsGuestList(shown)).toBe(true);
    expect(guestListAvailable(shown)).toBe(false);
    expect(await pod.modes(list)).toEqual(PUBLIC);
    // Replies themselves stay as closed as they were.
    expect(await pod.modes(replies)).toEqual({ public: ["append"] });
    expect(await pod.repository.guestList(shown)).toMatchObject({ guests: [] });
  });
  it("shows who answered after it was turned on, and hiding it removes it", async () => {
    const pod = await start(model);
    const shown = await pod.repository.create(link({ guestListVisible: true }), [], "supper");
    const answer: RsvpData = {
      event: `${url}#it`,
      displayName: "Cleo",
      guestKey: "secret-key",
      response: yes,
      additionalGuests: 4,
      comment: "No nuts please",
      repliedAt: new Date(Date.now() + 5000),
    };
    await appendRsvp(pod.fetch, shown, answer, "one");
    const read = await readReplies(pod.fetch, url);
    const written = await pod.repository.updateGuestList(shown, ({ since }) =>
      listedGuests(read.replies, shown, since),
    );
    expect(written?.guests).toEqual([{ name: "Cleo", response: yes }]);
    expect((await readGuestList(pod.fetch, url, factory))?.guests).toEqual(written?.guests);
    const text = await (await pod.fetch(list)).text();
    for (const secret of ["nuts", "secret", "sha256", "4", "rsvps"])
      expect(text.replace(/"[^"]*"\^\^\S+/g, "")).not.toContain(secret);

    const hidden = await pod.repository.hideGuestList(shown);
    expect(hidden.guestListVisible).toBe(false);
    expect(await missing(pod)).toBe(true);
    expect(await readGuestList(pod.fetch, url, factory)).toBeUndefined();
    // Another tab that still shows the event can't bring it back.
    expect(
      await pod.repository.updateGuestList(shown, () => [{ name: "Cleo", response: yes }]),
    ).toBeUndefined();
    expect(await missing(pod)).toBe(true);
    // The event itself is still open to its guests.
    expect(await pod.modes(url)).toEqual(PUBLIC);
    // Opened again, it starts empty.
    const again = await pod.repository.showGuestList(hidden);
    expect((await pod.repository.guestList(again))?.guests).toEqual([]);
  });
  it("goes when sharing stops, and comes back empty with the next publication", async () => {
    const pod = await start(model);
    const shown = await pod.repository.create(link({ guestListVisible: true }), [], "supper");
    await pod.repository.updateGuestList(shown, () => [{ name: "Cleo", response: yes }]);
    const draft = await pod.repository.unshare(shown);
    expect(await missing(pod)).toBe(true);
    expect(await pod.repository.isShared(draft)).toBe(false);
    const again = await pod.repository.update(draft, { ...draft, publication: "published" });
    expect((await pod.repository.guestList(again))?.guests).toEqual([]);
    expect(await pod.modes(list)).toEqual(PUBLIC);
  });
  it("is deleted with its event", async () => {
    const pod = await start(model);
    const shown = await pod.repository.create(link({ guestListVisible: true }), [], "supper");
    const cancelled = await pod.repository.update(shown, {
      ...shown,
      eventStatus: EVENT_STATUS.cancelled,
    });
    expect(await missing(pod)).toBe(false);
    await pod.repository.remove(cancelled);
    expect(await missing(pod)).toBe(true);
    expect(await missing(pod, url)).toBe(true);
  });
  it("is withdrawn from a draft that still has one", async () => {
    const pod = await start(model);
    const shown = await pod.repository.create(link({ guestListVisible: true }), [], "supper");
    const body = await (await pod.fetch(list)).text();
    const draft = await pod.repository.unshare(shown);
    await pod.storage.create(`${ROOT}events/supper/`, body, {
      name: "guest-list.ttl",
      contentType: "text/turtle",
    });
    expect(await pod.repository.isShared(draft)).toBe(true);
    await pod.repository.unshare(draft);
    expect(await missing(pod)).toBe(true);
  });
});

it("is chosen for a draft too, and only for one that isn't out yet", async () => {
  const pod = await start();
  const draft = await pod.repository.create(link({ publication: "draft" }), [], "supper");
  const chosen = await pod.repository.update(draft, { ...draft, guestListVisible: true });
  expect(await missing(pod)).toBe(true);
  const published = await pod.repository.update(chosen, { ...chosen, publication: "published" });
  expect(await missing(pod)).toBe(false);
  await expect(
    pod.repository.update(published, { ...published, guestListVisible: false }),
  ).rejects.toThrow("Sharing settings are fixed");
});
it("needs a published link invitation, and a way to write it", async () => {
  const pod = await start();
  const draft = await pod.repository.create(link({ publication: "draft" }), [], "supper");
  await expect(pod.repository.showGuestList(draft)).rejects.toThrow("Only a published link");
  const named = await pod.repository.create(link({ visibility: "invitees" }), [], "named");
  await expect(pod.repository.showGuestList(named)).rejects.toThrow("Only a published link");
  await expect(pod.repository.hideGuestList(named)).rejects.toThrow("Only a link invitation's");
  const bare = await open("wac");
  const plain = await bare.repository.create(link({ guestListVisible: true }), [], "supper");
  expect(plain.guestListVisible).toBe(false);
  await expect(bare.repository.showGuestList(plain)).rejects.toThrow("RDF data factory");
  expect((await bare.repository.list())[0]?.guestListVisible).toBe(false);
});
it("dates the list by the server's clock when it gives one", async () => {
  const pod = await start();
  const event = await pod.repository.create(link(), [], "supper");
  const head = pod.storage.head.bind(pod.storage);
  pod.storage.head = async (at, ...rest) => ({
    ...(await head(at, ...rest)),
    lastModified: at === url ? NOW : null,
  });
  const shown = await pod.repository.showGuestList(event);
  expect((await pod.repository.guestList(shown))?.since).toEqual(NOW);
});
it("uses its own clock when the server gives no date, and no list without a version", async () => {
  const pod = await start();
  const event = await pod.repository.create(link(), [], "supper");
  const head = pod.storage.head.bind(pod.storage);
  pod.storage.head = async (at, ...rest) => ({ ...(await head(at, ...rest)), lastModified: null });
  const before = Date.now();
  const shown = await pod.repository.showGuestList(event);
  expect(+((await pod.repository.guestList(shown))?.since as Date)).toBeGreaterThanOrEqual(before);
  const readRdf = pod.storage.readRdf.bind(pod.storage);
  pod.storage.readRdf = async (at, ...rest) => ({ ...(await readRdf(at, ...rest)), etag: null });
  expect(await pod.repository.guestList(shown)).toBeUndefined();
});
describe("a list that is missing although the event says there is one", () => {
  const lost = async () => {
    const pod = await start();
    const shown = await pod.repository.create(link({ guestListVisible: true }), [], "supper");
    await drop(pod, list);
    // The event was last written long ago, and Cleo answered since.
    let written = new Date(Date.now() - 86_400_000);
    const head = pod.storage.head.bind(pod.storage);
    pod.storage.head = async (at, ...rest) => ({
      ...(await head(at, ...rest)),
      lastModified: at === url ? written : null,
    });
    const write = pod.storage.write.bind(pod.storage);
    pod.storage.write = async (at, ...rest) => {
      const result = await write(at, ...rest);
      if (at === url) written = new Date();
      return result;
    };
    const cleo = reply({ repliedAt: new Date(Date.now() - 3_600_000) });
    return { pod, shown, cleo };
  };
  const listing = (cleo: Reply, shown: Invitation) => (now: { since: Date }) =>
    listedGuests([cleo], shown, now.since);
  it.each([
    "showGuestList",
    "reshare",
  ] as const)("starts from now with %s, without those who answered before", async (again) => {
    const { pod, shown, cleo } = await lost();
    const saved = await pod.repository[again](shown);
    const written = await pod.repository.updateGuestList(saved, listing(cleo, saved));
    expect(written?.guests).toEqual([]);
    expect(await pod.modes(list)).toEqual(PUBLIC);
    // What is given back is what is stored, so it can be changed again.
    expect((await pod.repository.hideGuestList(saved)).guestListVisible).toBe(false);
  });
});
it("leaves the list alone when it already says the same", async () => {
  const pod = await start();
  const shown = await pod.repository.create(link({ guestListVisible: true }), [], "supper");
  const guests = [{ name: "Cleo", response: yes }];
  await pod.repository.updateGuestList(shown, () => guests);
  const { etag } = await pod.storage.head(list);
  expect(await pod.repository.showGuestList(shown)).toEqual(shown);
  expect(await pod.repository.updateGuestList(shown, () => guests)).toMatchObject({ guests });
  expect((await pod.storage.head(list)).etag).toBe(etag);
});

it("makes no list when the event can't say so again", async () => {
  const pod = await start();
  const shown = await pod.repository.create(link({ guestListVisible: true }), [], "supper");
  await drop(pod, list);
  const state = refuse(pod.storage, url);
  expect(await pod.repository.reshare(shown)).toEqual(shown);
  await expect(pod.repository.showGuestList(shown)).rejects.toMatchObject({ operation: "show" });
  expect(await missing(pod)).toBe(true);
  state.on = false;
  await pod.repository.showGuestList(shown);
  expect(await pod.modes(list)).toEqual(PUBLIC);
});

describe("when something fails", () => {
  const tab = (pod: Awaited<ReturnType<typeof start>>) =>
    createEventsRepository({ fetch: pod.fetch, storageRoot: ROOT, owner: OWNER, factory });
  const broken = async () => {
    const pod = await start();
    const event = await pod.repository.create(link(), [], "supper");
    return { pod, event };
  };
  it("nobody can read a list that couldn't be opened, and repeating it finishes the job", async () => {
    const { pod, event } = await broken();
    const state = refuse(pod.storage, `${list}.acl`);
    // The harness makes a new access document with PUT, which goes through create.
    const create = pod.storage.create.bind(pod.storage);
    pod.storage.create = async (at, body, options) => {
      if (state.on && options?.name === "guest-list.ttl.acl") throw new Error("offline");
      return create(at, body, options);
    };
    const failure = await pod.repository.showGuestList(event).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(GuestListError);
    expect(failure).toMatchObject({ operation: "show", message: expect.stringContaining("Try") });
    expect(await missing(pod)).toBe(true);
    state.on = false;
    const [stored] = await pod.repository.list();
    // Guests are told all the same, so the event says it.
    expect(stored?.guestListVisible).toBe(true);
    await pod.repository.showGuestList(stored as Invitation);
    expect(await pod.modes(list)).toEqual(PUBLIC);
  });
  it("the event is published all the same when its list couldn't be opened", async () => {
    const pod = await start();
    const create = pod.storage.create.bind(pod.storage);
    pod.storage.create = async (at, body, options) => {
      if (options?.name === "guest-list.ttl.acl") throw new Error("offline");
      return create(at, body, options);
    };
    const remove = pod.storage.delete.bind(pod.storage);
    pod.storage.delete = async () => {
      throw new Error("offline");
    };
    const event = await pod.repository.create(link({ guestListVisible: true }), [], "supper");
    pod.storage.delete = remove;
    pod.storage.create = create;
    expect(event).toMatchObject({ publication: "published", guestListVisible: true });
    // What was left of it was never opened to anyone.
    expect(await pod.repository.guestList(event)).toBeUndefined();
    await pod.repository.showGuestList(event);
    expect(await pod.modes(list)).toEqual(PUBLIC);
  });
  it("sharing again puts the list right, both ways", async () => {
    const { pod, event } = await broken();
    const first = await pod.repository.showGuestList(event);
    await drop(pod, list);
    const shown = await pod.repository.reshare(first);
    expect(await pod.modes(list)).toEqual(PUBLIC);
    // One that everybody was kept from keeps its start and its guests.
    await pod.repository.updateGuestList(shown, () => [{ name: "Cleo", response: yes }]);
    const before = await pod.repository.guestList(shown);
    await pod.access.revoke(list, { public: true });
    expect(await pod.repository.guestList(shown)).toBeUndefined();
    await pod.repository.reshare(shown);
    expect(await pod.repository.guestList(shown)).toEqual(before);
    // One that the event says nothing of goes.
    const body = await (await pod.fetch(list)).text();
    const hidden = await pod.repository.hideGuestList(shown);
    await pod.storage.create(`${ROOT}events/supper/`, body, {
      name: "guest-list.ttl",
      contentType: "text/turtle",
    });
    await pod.repository.reshare(hidden);
    expect(await missing(pod)).toBe(true);
  });
  it("a list that others could change is not used", async () => {
    const { pod, event } = await broken();
    const shown = await pod.repository.showGuestList(event);
    await pod.access.share(list, { agent: { public: true }, modes: ["append"] }, {});
    expect(await pod.repository.guestList(shown)).toBeUndefined();
    const share = pod.storage.writeRdf.bind(pod.storage);
    // Somebody adds the same again just as it is opened.
    pod.storage.writeRdf = async (at, ...rest) => {
      const result = await share(at, ...rest);
      if (at === `${list}.acl`) {
        pod.storage.writeRdf = share;
        await pod.access.share(list, { agent: { public: true }, modes: ["write"] }, {});
      }
      return result;
    };
    await expect(pod.repository.showGuestList(shown)).rejects.toMatchObject({ operation: "show" });
    expect(await missing(pod)).toBe(true);
  });
  it("a server that names the list otherwise shows none", async () => {
    const { pod, event } = await broken();
    const create = pod.storage.create.bind(pod.storage);
    pod.storage.create = (at, body, options) =>
      create(
        at,
        body,
        options?.name === "guest-list.ttl" ? { ...options, name: "other.ttl" } : options,
      );
    await expect(pod.repository.showGuestList(event)).rejects.toMatchObject({ operation: "show" });
    expect(await missing(pod, `${ROOT}events/supper/other.ttl`)).toBe(true);
  });
  it("hiding wins over showing in another tab", async () => {
    const { pod, event } = await broken();
    const create = pod.storage.create.bind(pod.storage);
    pod.storage.create = async (at, body, options) => {
      if (options?.name === "guest-list.ttl") {
        pod.storage.create = create;
        const [now] = await pod.repository.list();
        await pod.repository.hideGuestList(now as Invitation);
      }
      return create(at, body, options);
    };
    await expect(pod.repository.showGuestList(event)).rejects.toMatchObject({ operation: "show" });
    expect(await missing(pod)).toBe(true);
  });
  it("hiding wins over a list that is being brought up to date in another tab", async () => {
    const { pod, event } = await broken();
    const shown = await pod.repository.showGuestList(event);
    const other = tab(pod);
    const remove = pod.storage.delete.bind(pod.storage);
    let updates = 0;
    // The other tab writes between this one's look at the list and its deletion, twice.
    pod.storage.delete = async (at, options) => {
      if (at === list && updates < 2)
        await other.updateGuestList(shown, () => [{ name: `Guest ${++updates}`, response: yes }]);
      return remove(at, options);
    };
    const hidden = await pod.repository.hideGuestList(shown);
    expect(updates).toBe(2);
    expect(hidden.guestListVisible).toBe(false);
    expect(await missing(pod)).toBe(true);
    // Nor does one that starts later, from what it showed before.
    expect(await other.updateGuestList(shown, () => [{ response: yes }])).toBeUndefined();
    expect(await missing(pod)).toBe(true);
  });
  it("gives up on hiding a list that never stops changing, and says so", async () => {
    const { pod, event } = await broken();
    const shown = await pod.repository.showGuestList(event);
    const remove = vi.fn(async (at: string) => {
      throw new StorageError("precondition-failed", { url: at, method: "DELETE", status: 412 });
    });
    pod.storage.delete = remove;
    await expect(pod.repository.hideGuestList(shown)).rejects.toMatchObject({
      operation: "hide",
      removed: false,
    });
    expect(remove).toHaveBeenCalledTimes(5);
  });
  // Community Solid Server makes a document anew when a write that names a version finds it gone.
  // An answer that arrived while the list was being hidden brought the list back that way.
  const remaking = (pod: Awaited<ReturnType<typeof start>>, before: () => Promise<unknown>) => {
    const write = pod.storage.write.bind(pod.storage);
    pod.storage.write = async (at, body, options) => {
      if (at !== list) return write(at, body, options);
      await before();
      if (!(await missing(pod))) return write(at, body, options);
      return pod.storage.create(`${ROOT}events/supper/`, body, {
        name: "guest-list.ttl",
        contentType: "text/turtle",
      });
    };
  };
  it("an update from another tab doesn't bring back a list that was just hidden", async () => {
    const { pod, event } = await broken();
    const shown = await pod.repository.showGuestList(event);
    let hidden: Invitation | undefined;
    remaking(pod, async () => {
      hidden = await pod.repository.hideGuestList(shown);
    });
    expect(await tab(pod).updateGuestList(shown, () => [{ response: yes }])).toBeUndefined();
    expect(hidden?.guestListVisible).toBe(false);
    expect(await missing(pod)).toBe(true);
  });
  // The name of a deleted reply stayed public: the older write arrived after the newer look.
  it("an older update that is on its way can't outlast a later one", async () => {
    const { pod, event } = await broken();
    const shown = await pod.repository.showGuestList(event);
    const bo = { name: "Bo", response: yes };
    await pod.repository.updateGuestList(shown, () => [bo]);
    const [sent, arrive] = [signal(), signal()];
    const write = pod.storage.write.bind(pod.storage);
    pod.storage.write = async (...args) => {
      sent.resolve();
      await arrive.promise;
      return write(...args);
    };
    const older = pod.repository.updateGuestList(shown, () => [bo, { ...bo, name: "Mallory" }]);
    await sent.promise;
    const later = pod.repository.updateGuestList(shown, () => [bo]);
    await new Promise((resolve) => setTimeout(resolve, 20));
    arrive.resolve();
    await Promise.all([older, later]);
    expect((await pod.repository.guestList(shown))?.guests).toEqual([bo]);
  });
  it("hides the list although an update of it is never answered", async () => {
    const { pod, event } = await broken();
    const shown = await pod.repository.showGuestList(event);
    vi.spyOn(pod.storage, "readRdf").mockReturnValueOnce(new Promise(() => {}));
    void pod.repository.updateGuestList(shown, () => [{ response: yes }]);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const hidden = pod.repository.hideGuestList(shown);
      await vi.advanceTimersByTimeAsync(12_000);
      vi.useRealTimers();
      expect((await hidden).guestListVisible).toBe(false);
    } finally {
      vi.useRealTimers();
    }
    expect(await missing(pod)).toBe(true);
  });
  it("puts right what a very slow earlier update writes after a later one", async () => {
    const { pod, event } = await broken();
    const shown = await pod.repository.showGuestList(event);
    const write = pod.storage.write.bind(pod.storage);
    let land = () => {};
    vi.spyOn(pod.storage, "write").mockImplementationOnce(async (...args) => {
      await new Promise<void>((resolve) => {
        land = resolve;
      });
      return write(...args);
    });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const slow = pod.repository.updateGuestList(shown, () => [
        { name: "Mallory", response: yes },
      ]);
      const later = pod.repository.updateGuestList(shown, () => []);
      await vi.advanceTimersByTimeAsync(12_000);
      vi.useRealTimers();
      expect((await later)?.guests).toEqual([]);
      land();
      expect((await slow)?.guests).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
    await vi.waitFor(async () =>
      expect((await pod.repository.guestList(shown))?.guests).toEqual([]),
    );
  });
  it("a list made anew goes away with its event", async () => {
    const { pod, event } = await broken();
    const shown = await pod.repository.showGuestList(event);
    remaking(pod, async () => {
      await drop(pod, list);
      await drop(pod, url);
    });
    expect(await tab(pod).updateGuestList(shown, () => [{ response: yes }])).toBeUndefined();
    expect(await missing(pod)).toBe(true);
  });
  it("keeps the list on a server that calls every write a new document", async () => {
    const { pod, event } = await broken();
    const shown = await pod.repository.showGuestList(event);
    const write = pod.storage.write.bind(pod.storage);
    pod.storage.write = async (...args) => ({ ...(await write(...args)), created: true });
    const guests = [{ name: "Cleo", response: yes }];
    expect((await pod.repository.updateGuestList(shown, () => guests))?.guests).toEqual(guests);
    expect((await pod.repository.guestList(shown))?.guests).toEqual(guests);
  });
  it("starts anew, whatever hiding left behind", async () => {
    const { pod, event } = await broken();
    const shown = await pod.repository.showGuestList(event);
    await pod.repository.updateGuestList(shown, () => [{ name: "Cleo", response: yes }]);
    const left = await (await pod.fetch(list)).text();
    const hidden = await pod.repository.hideGuestList(shown);
    await pod.storage.create(`${ROOT}events/supper/`, left, {
      name: "guest-list.ttl",
      contentType: "text/turtle",
    });
    const state = refuse(pod.storage, list);
    const remove = pod.storage.delete.bind(pod.storage);
    pod.storage.delete = async (at, options) => {
      if (state.on && at === list) throw new Error("offline");
      return remove(at, options);
    };
    await expect(pod.repository.showGuestList(hidden)).rejects.toMatchObject({ operation: "show" });
    expect((await pod.repository.list())[0]?.guestListVisible).toBe(false);
    state.on = false;
    const again = await pod.repository.showGuestList(hidden);
    expect((await pod.repository.guestList(again))?.guests).toEqual([]);
  });
  it("hiding waits for a write from this tab that has already gone out", async () => {
    const { pod, event } = await broken();
    const shown = await pod.repository.showGuestList(event);
    let arrive = () => {};
    const sent = signal();
    remaking(pod, () => {
      sent.resolve();
      return new Promise<void>((resolve) => {
        arrive = resolve;
      });
    });
    const updated = pod.repository.updateGuestList(shown, () => [{ response: yes }]);
    await sent.promise;
    const remove = vi.spyOn(pod.storage, "delete");
    const hidden = pod.repository.hideGuestList(shown);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(remove).not.toHaveBeenCalled();
    arrive();
    await updated;
    expect((await hidden).guestListVisible).toBe(false);
    expect(await missing(pod)).toBe(true);
  });
  it.each(
    MODELS,
  )("checks for replies deleted in another tab before publishing changed names on %s", async (model) => {
    const pod = await start(model);
    const shown = await pod.repository.create(link({ guestListVisible: true }), [], "supper");
    const sent = await appendRsvp(pod.fetch, shown, {
      event: `${url}#it`,
      displayName: "Cleo",
      guestKey: "private",
      response: yes,
      additionalGuests: 0,
      repliedAt: new Date(),
    });
    const check = vi.fn((present?: ReadonlySet<string>) => {
      if (!present?.has(sent.url)) throw new Error("Cleo's reply is gone");
    });
    const update = () =>
      pod.repository.updateGuestList(shown, () => [{ name: "Cleo", response: yes }], check);
    await update();
    expect(check).toHaveBeenCalledWith(new Set([sent.url]));
    await update();
    expect(check).toHaveBeenCalledTimes(1);
    await pod.repository.removeReply(shown, sent.url);
    const clear = vi.fn();
    await pod.repository.updateGuestList(shown, () => [], clear);
    expect(clear).toHaveBeenCalledOnce();
    expect(clear).toHaveBeenCalledWith(new Set());
    await expect(update()).rejects.toThrow("Cleo's reply is gone");
    vi.mocked(readContainerMembers).mockResolvedValueOnce(null);
    await expect(update()).rejects.toThrow("Cleo's reply is gone");
    vi.mocked(readContainerMembers).mockRejectedValueOnce(new Error("offline"));
    await expect(update()).rejects.toThrow("offline");
    expect((await pod.repository.guestList(shown))?.guests).toEqual([]);
  });
  it("rechecks the caller's snapshot after serializing the list, just before the write", async () => {
    const { pod, event } = await broken();
    const shown = await pod.repository.showGuestList(event);
    const write = vi.spyOn(pod.storage, "write");
    let current = true;
    const updated = pod.repository.updateGuestList(
      shown,
      () => {
        queueMicrotask(() => {
          current = false;
        });
        return [{ name: "Cleo", response: yes }];
      },
      () => {
        if (!current) throw new Error("The replies changed");
      },
    );
    await expect(updated).rejects.toThrow("The replies changed");
    expect(write).not.toHaveBeenCalled();
    expect((await pod.repository.guestList(shown))?.guests).toEqual([]);
  });
  it("checks the invitation version after reading reply URLs, before the public write", async () => {
    const { pod, event } = await broken();
    const shown = await pod.repository.showGuestList(event);
    const other = tab(pod);
    vi.mocked(readContainerMembers).mockImplementationOnce(async () => {
      await other.update(shown, { ...shown, repeats: "FREQ=DAILY;COUNT=5", timeZone: "UTC" });
      return [];
    });
    const write = vi.spyOn(pod.storage, "write");
    await expect(
      pod.repository.updateGuestList(
        shown,
        () => [{ name: "Cleo", response: yes }],
        () => {},
      ),
    ).rejects.toMatchObject({ code: "precondition-failed", url });
    expect(write.mock.calls.filter(([at]) => at === list)).toEqual([]);
  });
  it("reports an update that can't be checked against the invitation afterwards", async () => {
    const { pod, event } = await broken();
    const shown = await pod.repository.showGuestList(event);
    const write = pod.storage.write.bind(pod.storage);
    pod.storage.write = async (at, body, options) => {
      const saved = await write(at, body, options);
      if (at === list)
        await pod.storage.delete(url, { ifMatch: (await pod.storage.head(url)).etag as string });
      return { ...saved, created: false };
    };
    await expect(
      pod.repository.updateGuestList(shown, () => [{ name: "Cleo", response: yes }]),
    ).rejects.toThrow("HTTP 404");
  });
  it.each([
    true,
    false,
  ])("reports a schedule change during the list PUT (created %s)", async (created) => {
    const { pod, event } = await broken();
    const shown = await pod.repository.showGuestList(event);
    const other = tab(pod);
    const write = pod.storage.write.bind(pod.storage);
    pod.storage.write = async (at, body, options) => {
      if (at !== list) return write(at, body, options);
      await other.update(shown, { ...shown, repeats: "FREQ=DAILY;COUNT=5", timeZone: "UTC" });
      return { ...(await write(at, body, options)), created };
    };
    await expect(
      pod.repository.updateGuestList(shown, () => [{ name: "Cleo", response: yes }]),
    ).rejects.toMatchObject({ code: "precondition-failed", url });
    expect(await missing(pod)).toBe(false);
  });
  it.each([
    { publication: "draft" },
    { guestListVisible: false },
  ] as const)("never refreshes an orphaned public list when the stored invitation says %j", async (patch) => {
    const { pod, event } = await broken();
    const shown = await pod.repository.showGuestList(event);
    await pod.storage.write(url, await entities.Event.serialize(url, { ...shown, ...patch }), {
      contentType: "text/turtle",
      ifMatch: shown.etag as string,
    });
    const current = await pod.repository.read(url);
    const write = vi.spyOn(pod.storage, "write");
    await expect(
      pod.repository.updateGuestList(current, () => [{ name: "Cleo", response: yes }]),
    ).resolves.toBeUndefined();
    expect(write).not.toHaveBeenCalled();
  });
  it("an update that was under way when hiding began writes nothing", async () => {
    const { pod, event } = await broken();
    const shown = await pod.repository.showGuestList(event);
    const write = vi.spyOn(pod.storage, "write");
    let hiding: Promise<Invitation> | undefined;
    const updated = await pod.repository.updateGuestList(shown, () => {
      hiding = pod.repository.hideGuestList(shown);
      return [{ name: "Cleo", response: yes }];
    });
    expect(updated).toBeUndefined();
    expect((await hiding)?.guestListVisible).toBe(false);
    expect(write.mock.calls.filter(([at]) => at === list)).toEqual([]);
    expect(await missing(pod)).toBe(true);
  });
  it("says so when hiding it can't be confirmed, and changes nothing else", async () => {
    const { pod, event } = await broken();
    const shown = await pod.repository.showGuestList(event);
    const remove = pod.storage.delete.bind(pod.storage);
    pod.storage.delete = async () => undefined;
    const failure = await pod.repository.hideGuestList(shown).catch((error: unknown) => error);
    expect(failure).toMatchObject({ name: "GuestListError", operation: "hide", removed: false });
    expect((failure as Error).message).toContain("may still see it");
    // Nor is the event called closed while its list is open.
    await expect(pod.repository.unshare(shown)).rejects.toBeInstanceOf(UnshareError);
    expect(await pod.modes(url)).toEqual({});
    pod.storage.delete = remove;
  });
  it("says that the list is gone when only the event couldn't be changed", async () => {
    const { pod, event } = await broken();
    const shown = await pod.repository.showGuestList(event);
    const state = refuse(pod.storage, url);
    const failure = await pod.repository.hideGuestList(shown).catch((error: unknown) => error);
    expect(failure).toMatchObject({ operation: "hide", removed: true });
    expect((failure as Error).message).toContain("is removed, but");
    expect(await missing(pod)).toBe(true);
    state.on = false;
    // Hiding one that is hidden already is safe.
    const hidden = await pod.repository.hideGuestList(shown);
    expect(await pod.repository.hideGuestList(hidden)).toEqual(hidden);
  });
  // On a real server "Hide from guests" failed whenever the page was just writing a new answer.
  it("hides a list that is being brought up to date at that moment", async () => {
    const { pod, event } = await broken();
    const shown = await pod.repository.showGuestList(event);
    const other = tab(pod);
    const remove = pod.storage.delete.bind(pod.storage);
    let writes = 0;
    pod.storage.delete = async (at, ...rest) => {
      if (at === list && writes++ < 2)
        await other.updateGuestList(shown, () => [{ name: `C${writes}`, response: yes }]);
      return remove(at, ...rest);
    };
    expect((await pod.repository.hideGuestList(shown)).guestListVisible).toBe(false);
    expect(await missing(pod)).toBe(true);
    // It doesn't go on for ever.
    const again = await pod.repository.showGuestList(
      (await pod.repository.list())[0] as Invitation,
    );
    writes = -9;
    await expect(pod.repository.hideGuestList(again)).rejects.toMatchObject({ operation: "hide" });
  });
  it("names what repeats it when the event says already that the list is hidden", async () => {
    const { pod, event } = await broken();
    const shown = await pod.repository.showGuestList(event);
    const body = await (await pod.fetch(list)).text();
    const hidden = await pod.repository.hideGuestList(shown);
    await pod.storage.create(`${ROOT}events/supper/`, body, {
      name: "guest-list.ttl",
      contentType: "text/turtle",
    });
    const remove = pod.storage.delete.bind(pod.storage);
    pod.storage.delete = async () => undefined;
    const failure = await pod.repository.reshare(hidden).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(GuestListError);
    expect((failure as Error).message).toContain("Choose Repair guest access");
    pod.storage.delete = remove;
    await pod.repository.reshare(hidden);
    expect(await missing(pod)).toBe(true);
  });
  it("deletes one reply, and nothing outside the replies", async () => {
    const { pod, event } = await broken();
    const file = `${ROOT}events/supper/rsvps/one.ttl`;
    await pod.storage.create(`${ROOT}events/supper/rsvps/`, "", {
      name: "one.ttl",
      contentType: "text/turtle",
    });
    for (const at of [event.url, `${ROOT}events/supper/rsvps/`, `${ROOT}events/other/rsvps/a.ttl`])
      await expect(pod.repository.removeReply(event, at)).rejects.toThrow();
    expect((await pod.fetch(event.url)).status).toBe(200);
    const remove = pod.storage.delete.bind(pod.storage);
    pod.storage.delete = async () => undefined;
    await expect(pod.repository.removeReply(event, file)).rejects.toThrow("Couldn't confirm");
    pod.storage.delete = remove;
    await pod.repository.removeReply(event, file);
    expect((await pod.fetch(file)).status).toBe(404);
    // Deleted elsewhere already.
    await pod.repository.removeReply(event, file);
  });
  it("removes one that another tab made while the event was being changed", async () => {
    const { pod, event } = await broken();
    const shown = await pod.repository.showGuestList(event);
    const body = await (await pod.fetch(list)).text();
    const write = pod.storage.write.bind(pod.storage);
    const remove = pod.storage.delete.bind(pod.storage);
    pod.storage.write = async (at, ...rest) => {
      const result = await write(at, ...rest);
      if (at === url) {
        await pod.storage.create(`${ROOT}events/supper/`, body, {
          name: "guest-list.ttl",
          contentType: "text/turtle",
        });
        pod.storage.delete = async () => {
          throw new Error("offline");
        };
      }
      return result;
    };
    await expect(pod.repository.hideGuestList(shown)).rejects.toMatchObject({
      operation: "hide",
      removed: false,
    });
    pod.storage.delete = remove;
    const [now] = await pod.repository.list();
    await pod.repository.hideGuestList(now as Invitation);
    expect(await missing(pod)).toBe(true);
  });
  it("passes on a list that can't be read", async () => {
    const { pod, event } = await broken();
    const shown = await pod.repository.showGuestList(event);
    pod.storage.readRdf = async (at) => {
      throw new StorageError("network", { url: at, method: "GET" });
    };
    await expect(pod.repository.guestList(shown)).rejects.toThrow();
  });
  it("finds the event where a server names it otherwise, beside its guest list", async () => {
    const { pod, event } = await broken();
    const shown = await pod.repository.showGuestList(event);
    const renamed = `${ROOT}events/supper/renamed.ttl`;
    await drop(pod, url);
    await pod.storage.create(
      `${ROOT}events/supper/`,
      await entities.Event.serialize(renamed, shown),
      { name: "renamed.ttl", contentType: "text/turtle" },
    );
    expect((await pod.repository.list()).map((row) => row.url)).toEqual([renamed]);
  });
  it("is not left open by a publication that failed", async () => {
    const { pod, event } = await broken();
    const shown = await pod.repository.showGuestList(event);
    refuse(pod.storage, `${url}.acl`);
    await expect(pod.repository.reshare(shown)).rejects.toMatchObject({ operation: "reshare" });
    expect(await missing(pod)).toBe(true);
  });
});
it("cuts a long name by character, so that the list isn't written again for the same name", () => {
  const name = `${"a".repeat(99)}\u{1f600}\u{1f600}`;
  expect(publicName(name)).toBe(`${"a".repeat(99)}\u{1f600}`);
});
