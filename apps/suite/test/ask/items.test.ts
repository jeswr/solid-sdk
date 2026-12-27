// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
/** How each kind of file reads as an item, with the gaps and faults that real files have. */
import type { PodItem } from "@jeswr/pod-ask";
import { serializeBookmark } from "@jeswr/solid-bookmark";
import { entities as events } from "@jeswr/solid-events";
import { serializeEntry } from "@jeswr/solid-journal";
import { serializeMediaLog } from "@jeswr/solid-media-log";
import { buildPhoto } from "@jeswr/solid-photos";
import { serializeRecord } from "@jeswr/solid-places";
import { serializeRecipe } from "@jeswr/solid-recipe";
import { workbookDataset } from "@jeswr/solid-sheets";
import { type ReservationInput, serializeReservation, serializeTrip } from "@jeswr/solid-trips";
import { NS } from "@jeswr/suite-vocab";
import { Parser, Store } from "n3";
import { describe, expect, it } from "vitest";
import { type PodDocument, podItems, type Registered } from "../../src/apps/ask/lib/items";
import { duration } from "../../src/apps/ask/lib/items/writing";
import { buildRoomV2, memberContainer } from "../../src/apps/chat/lib/model";
import { folderIriFromKey } from "../../src/apps/mail/lib/client/keys";

const ROOT = "https://alice.pod.example/";
const ALICE = `${ROOT}profile/card#me`;
const BOB = "https://bob.pod.example/profile/card#me";
const now = new Date("2026-12-23T12:00:00Z");
const PREFIXES = `
@prefix rdf: <${NS.RDF}>. @prefix rdfs: <${NS.RDFS}>. @prefix xsd: <${NS.XSD}>.
@prefix dct: <${NS.DCT}>. @prefix dc: <http://purl.org/dc/elements/1.1/>.
@prefix schema: <http://schema.org/>. @prefix s: <https://schema.org/>. @prefix wf: <${NS.WF}>. @prefix oa: <${NS.OA}>.
@prefix sched: <${NS.SCHEDULING}>. @prefix vcard: <${NS.VCARD}>. @prefix as: <${NS.AS}>.
@prefix pd: <${NS.POD_DOCS}>. @prefix prov: <${NS.PROV}>. @prefix fin: <${NS.FINANCE}>.
@prefix pm: <https://jeswr.org/ns/pod-money#>. @prefix skos: <http://www.w3.org/2004/02/skos/core#>.
@prefix sioc: <${NS.SIOC}>. @prefix meeting: <${NS.MEETING}>. @prefix exif: <http://www.w3.org/2003/12/exif/ns#>.
`;
const rdf = (path: string, turtle: string, modified?: string): PodDocument => ({
  url: new URL(path, ROOT).href,
  dataset: new Store(
    new Parser({ baseIRI: new URL(path, ROOT).href }).parse(`${PREFIXES}${turtle}`),
  ),
  ...(modified ? { modified } : {}),
});
const file = (path: string, body: string): PodDocument => ({ url: `${ROOT}${path}`, body });
const read = (...documents: PodDocument[]) =>
  podItems(
    documents,
    { storageUrl: ROOT, webId: ALICE, name: "Alice Wilder" },
    { now, timeZone: "Europe/London" },
  );
const one = async (...documents: PodDocument[]) => {
  const items = await read(...documents);
  expect(items).toHaveLength(1);
  return items[0] as (typeof items)[0];
};
const facts = (item: PodItem | undefined) =>
  Object.fromEntries((item?.facts ?? []).map(({ label, value }) => [label, value]));

describe("what cannot be read", () => {
  it.each([
    ["schema:EmailMessage", "mail/a/messages/x.ttl"],
    ["wf:Task", "tasks/x.ttl"],
    ["sched:CalendarEvent", "calendar/x.ttl"],
    ["schema:Event", "events/x.ttl"],
    ["schema:Trip", "trips/x.ttl"],
    ["schema:Place", "places/x.ttl"],
    ["pd:Document", "notes/x.ttl"],
    ["schema:DigitalDocument", "wallet/x.ttl"],
    ["schema:SpreadsheetDigitalDocument", "sheets/x/index.ttl"],
    ["schema:PresentationDigitalDocument", "slides/x.ttl"],
    ["schema:Recipe", "recipes/x.ttl"],
    ["schema:ImageGallery", "photos/albums/x.ttl"],
    ["schema:Photograph", "photos/items/x.ttl"],
    ["<https://jeswr.org/ns/journal#Entry>", "journal/x.ttl"],
    ["<https://jeswr.org/ns/media-log#LogEntry>", "media/x.ttl"],
    ["<http://www.w3.org/2002/01/bookmark#Bookmark>", "bookmarks/x.ttl"],
  ])("leaves out a %s with nothing in it", async (type, path) => {
    // The class is on a subject that is not the one the app reads.
    expect(await read(rdf(path, `<#other> a ${type}.`))).toEqual([]);
  });
  it("leaves out an event that breaks the calendar's own rules, and keeps the rest", async () => {
    const items = await read(
      rdf(
        "calendar/work/bad.ttl",
        `<#it> a sched:CalendarEvent; sched:summary "Backwards"; sched:startTime "2026-12-24T10:00:00Z"^^xsd:dateTime; sched:endTime "2026-12-23T10:00:00Z"^^xsd:dateTime.`,
      ),
      rdf(
        "calendar/work/good.ttl",
        `<#it> a sched:CalendarEvent; sched:summary "Review"; sched:startTime "2026-12-24T10:00:00Z"^^xsd:dateTime.`,
      ),
    );
    expect(items.map(({ title }) => title)).toEqual(["Review"]);
  });
});

describe("events", () => {
  it("reads an event with no end and no calendar", async () => {
    const event = await one(
      rdf(
        "calendar/work/call.ttl",
        `<#it> a sched:CalendarEvent; sched:summary "Call"; sched:startTime "2026-12-24T10:00:00Z"^^xsd:dateTime.`,
      ),
    );
    expect(event).toMatchObject({ title: "Call", start: "2026-12-24T10:00:00.000Z" });
    expect(event).not.toHaveProperty("end");
    expect(event).not.toHaveProperty("group");
    expect(event).not.toHaveProperty("occurrences");
  });
  it("writes out the times of a repeating event that has no end time", async () => {
    const event = await one(
      rdf(
        "calendar/work/standup.ttl",
        `<#it> a sched:CalendarEvent; sched:summary "Stand-up"; sched:timeZone "Europe/London"; sched:startTime "2026-12-21T09:30:00Z"^^xsd:dateTime; sched:inCalendar <../work.ttl#it>; sched:recurrence [ a sched:RecurrenceRule; sched:frequency "WEEKLY" ].`,
      ),
    );
    expect(event.occurrences?.slice(0, 2)).toEqual([
      { start: "2026-12-21T09:30:00.000Z" },
      { start: "2026-12-28T09:30:00.000Z" },
    ]);
    // The calendar itself was not read, so its name is not known.
    expect(event).not.toHaveProperty("group");
  });
  it("says between which days it wrote out a repeating event, when there are more", async () => {
    const repeating = (start: string, rule: string) =>
      one(
        rdf(
          "calendar/work/standup.ttl",
          `<#it> a sched:CalendarEvent; sched:summary "Stand-up"; sched:timeZone "Europe/London"; sched:startTime "${start}T09:30:00Z"^^xsd:dateTime; sched:recurrence [ a sched:RecurrenceRule; sched:frequency "DAILY" ${rule} ].`,
        ),
      );
    // Every day of the 490 is there: nothing is cut off before the day that `repeats` gives.
    const endless = await repeating("2020-01-01", "");
    expect(endless.repeats).toEqual({ from: "2026-09-24", to: "2028-01-27" });
    expect(endless.occurrences?.at(-1)?.start.slice(0, 10)).toBe("2028-01-27");
    // One that has a last time leaves nothing out.
    const ended = await repeating("2026-12-21", "; sched:count 3");
    expect(ended.occurrences).toHaveLength(3);
    expect(ended.repeats).toEqual({});
  });
  const hosted = async (data: object, path = "events/party/event.ttl") => {
    const url = `${ROOT}${path}`;
    const store = events.Event.build(url, {
      name: "Open day",
      created: now,
      modified: now,
      guestListVisible: true,
      publication: "published",
      visibility: "link",
      eventStatus: "https://schema.org/EventScheduled",
      organizer: ALICE,
      startDate: new Date("2027-01-02T10:00:00Z"),
      ...data,
    });
    return { url, dataset: store };
  };
  it("uses the next date and its own reply deadline when a meeting was skipped", async () => {
    const series = {
      startDate: new Date("2026-12-21T15:00:00Z"),
      endDate: new Date("2026-12-21T17:00:00Z"),
      rsvpDeadline: new Date("2026-12-20T12:00:00Z"),
      timeZone: "UTC",
      repeats: "FREQ=WEEKLY;COUNT=3",
      skippedDates: [new Date("2026-12-28")],
    };
    const next = await one(await hosted(series));
    expect(next).toMatchObject({
      href: expect.stringMatching(/^\/events\?event=/),
      start: "2027-01-04T15:00:00.000Z",
      end: "2027-01-04T17:00:00.000Z",
    });
    expect(facts(next)["reply by"]).toBe("2027-01-03T12:00:00.000Z");
    expect(
      await read(
        await hosted({
          ...series,
          skippedDates: [new Date("2026-12-21"), ...series.skippedDates, new Date("2027-01-04")],
        }),
      ),
    ).toEqual([]);
  });
  it("reads an event made in Events, and not one that was called off", async () => {
    const event = await one(
      await hosted({
        endDate: new Date("2027-01-02T15:00:00Z"),
        rsvpDeadline: new Date("2026-12-30T12:00:00Z"),
        location: "Little Lantern",
        address: "1 Example Road",
        capacity: 40,
        description: "Bring gloves",
      }),
    );
    expect(event).toMatchObject({
      app: "events",
      title: "Open day",
      start: "2027-01-02T10:00:00.000Z",
      end: "2027-01-02T15:00:00.000Z",
      location: "Little Lantern, 1 Example Road",
      text: "Bring gloves",
    });
    expect(facts(event)).toEqual({
      address: "1 Example Road",
      capacity: "40",
      "reply by": "2026-12-30T12:00:00.000Z",
    });
    expect(await read(await hosted({ eventStatus: "https://schema.org/EventCancelled" }))).toEqual(
      [],
    );
  });
});

describe("tasks", () => {
  const task = (path: string, more = "") =>
    rdf(
      path,
      `<#it> a wf:Task, wf:Open; dct:title "Fix the labels"; dct:created "2026-12-01T10:00:00Z"^^xsd:dateTime; dct:creator <${ALICE}>; wf:tracker <../harbour.ttl#this> ${more}.`,
    );
  const comment = (name: string, more: string) =>
    rdf(`tasks/projects/harbour/comments/${name}.ttl`, `<#it> a oa:Annotation ${more}.`);
  it("reads a task whose project was not read", async () => {
    const found = await one(task("tasks/projects/harbour/labels.ttl"));
    expect(found).toMatchObject({ title: "Fix the labels", done: false });
    expect(found).not.toHaveProperty("group");
  });
  it("names the project, and ignores sections and labels that it does not have", async () => {
    const found = await one(
      task("tasks/projects/harbour/labels.ttl"),
      rdf("tasks/projects/harbour.ttl", `<#this> a wf:Tracker; dct:title "Harbour Map".`),
    );
    expect(found.group).toBe("Harbour Map");
    expect(facts(found)).not.toHaveProperty("section");
  });
  it("adds the comments with their authors, oldest first, without those taken back", async () => {
    const target = "oa:hasTarget <../labels.ttl#it>";
    const found = await one(
      task("tasks/projects/harbour/labels.ttl"),
      comment(
        "b",
        `; ${target}; oa:hasBody [ rdf:value "Second" ]; dct:creator <${ALICE}>; dct:created "2026-12-22T10:00:00Z"^^xsd:dateTime`,
      ),
      comment("a", `; ${target}; oa:hasBody [ rdf:value "First" ]; dct:creator <${BOB}>`),
      comment(
        "c",
        `; ${target}; oa:hasBody [ rdf:value "Oops" ]; prov:invalidatedAtTime "2026-12-22T11:00:00Z"^^xsd:dateTime`,
      ),
      comment("d", `; ${target}`),
      comment("e", `; oa:hasBody [ rdf:value "About nothing" ]`),
      { url: `${ROOT}tasks/projects/harbour/comments/plain.txt`, body: "" },
    );
    expect(found.text).toBe("Someone commented: First\nAlice Wilder commented: Second");
  });
});

describe("trips and bookings", () => {
  const booking = async (id: string, input: ReservationInput) => {
    const url = `${ROOT}trips/reservations/${id}`;
    return rdf(`trips/reservations/${id}`, await serializeReservation(url, input));
  };
  it("names a booking by where it goes, or who it is with, or neither", async () => {
    const items = await read(
      await booking("a", {
        kind: "FlightReservation",
        toCode: "LIS",
        fromCode: "LHR",
        reservationNumber: "A1",
        start: "2027-01-08T09:30:00Z",
        trust: "unverified",
      }),
      await booking("b", {
        kind: "LodgingReservation",
        provider: "Canal House",
        reservationNumber: "B1",
        start: "2027-01-08",
        end: "2027-01-11",
      }),
      await booking("c", {
        kind: "EventReservation",
        reservationNumber: "C1",
        start: "2027-01-09T19:00:00Z",
      }),
    );
    expect(items.map(({ title }) => title)).toEqual(["Flight to LIS", "Canal House", "Booking"]);
    expect(facts(items[0])).toMatchObject({
      from: "LHR",
      to: "LIS",
      sender: "not checked",
    });
    expect(items[1]).toMatchObject({ start: "2027-01-08", end: "2027-01-11" });
  });
  it("reads a trip as its days", async () => {
    const id = `${ROOT}trips/lisbon#it`;
    const trip = await one(
      rdf(
        "trips/lisbon",
        await serializeTrip({
          id,
          name: "Lisbon weekend",
          startDate: "2027-01-08",
          endDate: "2027-01-11",
          destination: "Lisbon",
          reservations: [],
        } as never),
      ),
    );
    expect(trip).toMatchObject({ kind: "trip", start: "2027-01-08", end: "2027-01-11" });
  });
});

describe("places", () => {
  const place = async (name: string) =>
    rdf(
      `places/places/${name}.ttl`,
      await serializeRecord("Place", `${ROOT}places/places/${name}.ttl`, {
        name,
        category: "food",
        latitude: 51,
        longitude: 0,
        saved: true,
      }),
    );
  const visit = async (id: string, start: string, notes: string) =>
    rdf(
      `places/visits/${id}.ttl`,
      await serializeRecord("Visit", `${ROOT}places/visits/${id}.ttl`, {
        place: `${ROOT}places/places/cafe.ttl#it`,
        source: "manual",
        startTime: new Date(start),
        endTime: new Date(Date.parse(start) + 3_600_000),
        notes,
      }),
    );
  it("puts the visits under the place, and allows a place nobody has been to", async () => {
    const items = await read(
      await place("cafe"),
      await visit("two", "2026-12-20T10:00:00Z", "Cake"),
      await visit("one", "2026-12-10T10:00:00Z", "Soup"),
      await place("museum"),
    );
    expect(items.map(({ title, text }) => [title, text])).toEqual([
      ["cafe", "Soup\nCake"],
      ["museum", undefined],
    ]);
    expect(items[0]).toMatchObject({ start: "2026-12-20T10:00:00.000Z" });
    expect(items[0]?.occurrences).toHaveLength(2);
    expect(items[1]).not.toHaveProperty("start");
  });
});

describe("contacts", () => {
  it("reads addresses, and a name that is only an organisation or an address", async () => {
    const items = await read(
      rdf(
        "contacts/people/a.ttl",
        `<#this> a vcard:Individual; vcard:fn "Dana Finch"; vcard:hasEmail [ vcard:value <mailto:dana%ZZ@example.org> ]; vcard:hasTelephone [ vcard:value <tel:+44700900123> ]; vcard:hasAddress [ vcard:street-address "1 Example Road"; vcard:locality "Merewick" ].`,
      ),
      rdf("contacts/b.ttl", `<#this> a vcard:Individual; vcard:organization-name "Example Rail".`),
      rdf(
        "contacts/people/e.ttl",
        `<#this> a vcard:Individual; vcard:hasEmail [ vcard:value <mailto:who@example.org> ].`,
      ),
      rdf(
        "contacts/people/c.ttl",
        `<#this> a vcard:Individual; vcard:hasTelephone [ vcard:value <tel:+44700900456> ].`,
      ),
      rdf("groups/family.ttl", `<#this> a vcard:Group; vcard:fn "Not a label".`),
    );
    expect(items.map(({ title }) => title)).toEqual([
      "Dana Finch",
      "Example Rail",
      "who@example.org",
      "Untitled",
    ]);
    expect(facts(items[0])).toEqual({
      email: "dana%ZZ@example.org",
      phone: "+44700900123",
      address: "1 Example Road, Merewick",
    });
    expect(items[0]?.href).toMatch(/^\/contacts\/c\//);
    expect(items[1]?.href).toMatch(/^\/contacts\/c\//);
  });
  it("does not list the owner as one of their contacts", async () => {
    expect(
      await read(rdf("profile/card", `<#this> a vcard:Individual; vcard:fn "Alice Wilder".`)),
    ).toEqual([]);
  });
});

describe("chats", () => {
  const room = `${ROOT}chat/rooms/plans/`;
  const note = (id: string, by: string | undefined, text: string, more = "") =>
    `<#${id}> a as:Note; as:content "${text}"; as:mediaType "text/plain"; as:published "2026-12-20T10:00:00Z"^^xsd:dateTime ${by ? `; as:attributedTo <${by}>` : ""} ${more}.`;
  it("credits a message to the member whose folder it is in, whoever it claims to be by", async () => {
    const [mine, his] = await Promise.all([ALICE, BOB].map((who) => memberContainer(room, who)));
    const dataset = await buildRoomV2(room, {
      name: "",
      creator: ALICE,
      members: [BOB],
      created: now,
    });
    const items = await read(
      { url: `${room}index.ttl`, dataset },
      rdf(`${mine}2026/12/20.ttl`, note("a", ALICE, "Hello")),
      rdf(`${his}2026/12/20.ttl`, note("b", BOB, "Hi")),
      rdf(`${room}2026/12/20.ttl`, note("c", BOB, "Not in anybody's folder")),
      file("chat/rooms/plans/notes.txt", ""),
    );
    expect(items.map(({ from, text, title }) => [from, text, title])).toEqual([
      ["Alice Wilder", "Hello", "bob.pod.example"],
      ["bob.pod.example", "Hi", "bob.pod.example"],
    ]);
  });
  it("reads an older shared room, without what was deleted", async () => {
    const items = await read(
      rdf(
        "chat/rooms/old/index.ttl",
        `<#it> a <${NS.POD_CHAT}ChatRoom>; dct:creator <${ALICE}>; vcard:hasMember <${ALICE}>.`,
      ),
      rdf(
        "chat/rooms/old/2026/12/20.ttl",
        `${note("a", undefined, "Whose is this?")} <#b> a as:Tombstone; as:attributedTo <${BOB}>. ${note("c", BOB, "Gone", `; schema:dateDeleted "2026-12-21T10:00:00Z"^^xsd:dateTime`)}`,
      ),
    );
    expect(items).toMatchObject([{ from: "Someone", text: "Whose is this?", title: "Chat" }]);
  });
  it("shows an edited message of a SolidOS chat as it now reads", async () => {
    const items = await read(
      rdf(
        "chat/long/index.ttl",
        `<#this> a meeting:LongChat; dc:title "Solid chat"; dct:creator <${ALICE}>.`,
      ),
      rdf(
        "chat/long/2026/12/20/chat.ttl",
        `<../../../index.ttl#this> wf:message <#m1>.
         <#m1> sioc:content "At six"; <http://xmlns.com/foaf/0.1/maker> <${ALICE}>; dct:created "2026-12-20T10:00:00Z"^^xsd:dateTime; dct:isReplacedBy <#m2>.
         <#m2> sioc:content "At seven"; <http://xmlns.com/foaf/0.1/maker> <${ALICE}>; dct:created "2026-12-20T10:05:00Z"^^xsd:dateTime.`,
      ),
    );
    expect(items).toMatchObject([{ title: "Solid chat", text: "At seven", from: "Alice Wilder" }]);
  });
  it("leaves out a room whose list of members was tampered with", async () => {
    const items = await read(
      rdf("chat/rooms/bad/index.ttl", `<#it> sioc:space_of <members/x/>.`),
      rdf(
        "chat/rooms/worse/index.ttl",
        `<#other> a <${NS.POD_CHAT}ChatRoom>. <#it> sioc:space_of <../bad/>.`,
      ),
      rdf("chat/rooms/worse/2026/12/20.ttl", note("a", BOB, "Hi")),
      rdf("chat/rooms/bad/2026/12/20.ttl", note("a", BOB, "Hi")),
      rdf("chat/rooms/none/index.ttl", `<#it> dct:title "A page called index".`),
    );
    expect(items.filter(({ kind }) => kind === "chat")).toEqual([]);
  });
});

describe("email", () => {
  const folder = (name: string) => `sioc:has_container <../folders/${name}.ttl#it>`;
  const mail = (more: string, modified?: string) =>
    rdf("mail/alice/messages/m.ttl", `<#it> a schema:EmailMessage ${more}.`, modified);
  it("reads an email that has almost nothing", async () => {
    const found = await one(mail(""));
    expect(found).toMatchObject({
      title: "Email with no subject",
      from: "Someone",
      href: "/mail",
    });
    for (const key of ["text", "date", "group", "modified"]) expect(found).not.toHaveProperty(key);
    expect(facts(found)).toEqual({ status: "unread" });
  });
  it("names people from the contacts, or by the name in the email with their address", async () => {
    const found = await one(
      mail(
        `; schema:headline "Boat"; schema:text "See you there.\\n\\n> An older email"; schema:sender <mailto:sam@example.org>; schema:toRecipient <mailto:alice@example.org>, <mailto:kit@example.org>; schema:dateReceived "2026-12-21T08:00:00Z"^^xsd:dateTime; ${folder("Travel")}, <../folders/Gone.ttl#it>, <../folders/system:inbox.ttl#it> . <mailto:sam@example.org> schema:name "Sam Reed"`,
        "2026-12-22T00:00:00.000Z",
      ),
      rdf(
        "mail/alice/folders/Travel.ttl",
        `<#it> a schema:Collection; dct:title "Travel", "Reisen".`,
      ),
    );
    expect(found).toMatchObject({
      from: "Sam Reed (sam@example.org)",
      people: ["alice@example.org", "kit@example.org"],
      text: "See you there.",
      date: "2026-12-21T08:00:00.000Z",
      modified: "2026-12-22T00:00:00.000Z",
    });
  });
  const filed = (key: string) =>
    `sioc:has_container <${folderIriFromKey(`${ROOT}mail/alice/`, key)}>`;
  // As Mail writes them now, and as it wrote them before the colon was encoded.
  it.each([
    ["encoded", filed],
    ["literal", (key: string) => folder(`system:${key}`)],
  ])("leaves out spam and the bin, and says when an email was never sent (%s)", async (_, at) => {
    expect(at("spam")).toContain(at === filed ? "system%3Aspam.ttl#it" : "system:spam.ttl#it");
    for (const key of ["spam", "trash"])
      expect(await read(mail(`; schema:headline "Win"; ${at(key)}`))).toEqual([]);
    const draft = await one(
      mail(
        `; schema:headline "Later"; schema:dateSent "2026-12-21T08:00:00Z"^^xsd:dateTime; ${at("drafts")}`,
      ),
    );
    expect(facts(draft)).toEqual({ status: "draft" });
    expect(draft).not.toHaveProperty("from");
    expect(draft).not.toHaveProperty("date");
    const sent = await one(mail(`; schema:headline "Done"; ${at("sent")}`));
    expect(sent.from).toBe("Alice Wilder");
    expect(sent.facts).toBeUndefined();
  });
  it("does not name a system folder as if the owner had made it", async () => {
    const found = await one(
      mail(`; schema:headline "Hi"; ${filed("inbox")}, <../folders/nested/%20.ttl#it>`),
      rdf("mail/alice/folders/system%3Ainbox.ttl", `<#it> a schema:Collection; dct:title "Inbox".`),
    );
    expect(found).not.toHaveProperty("group");
    expect(facts(found)).toEqual({ status: "unread" });
  });
  it("keeps the whole text when the quoted part cannot be told apart", async () => {
    const found = await one(mail('; schema:headline "Odd"; schema:text "Tea\\u0000 at four"'));
    expect(found.text).toBe("Tea\u0000 at four");
  });
});

describe("writing", () => {
  it("reads a plain-text document by somebody else", async () => {
    const found = await one(
      rdf(
        "docs/plan.ttl",
        `<#it> a pd:Document; dct:title "Plan"; pd:body "Line one"; pd:format "text/plain"; dct:creator <${BOB}>.`,
        "2026-12-20T00:00:00.000Z",
      ),
    );
    expect(found).toMatchObject({
      app: "docs",
      text: "Line one",
      modified: "2026-12-20T00:00:00.000Z",
    });
  });
  it("reads a workbook whose tables are missing or are not tables", async () => {
    const container = `${ROOT}sheets/costs/`;
    const found = await one(
      {
        url: `${container}index.ttl`,
        dataset: workbookDataset(container, {
          title: "Costs",
          created: now,
          modified: now,
          creator: ALICE,
          sheets: ["Paid", "Missing", "Broken"].map((name, at) => ({ number: at + 1, name })),
        }),
      },
      file("sheets/costs/sheets/1.csv", 'Item,Amount,\nFlight,408,extra\n,,\n"Tram",,\n'),
      file("sheets/costs/sheets/3.csv", 'Item\n"never closed'),
    );
    expect(found.text).toContain("Paid\nFlight, Amount: 408, extra\nTram");
    expect(found.text).not.toContain("Missing");
    expect(found.text).toContain("never closed");
  });
  it("titles a journal entry without a title by its first sentence", async () => {
    const url = `${ROOT}journal/a.ttl`;
    const found = await one(
      rdf(
        "journal/a.ttl",
        await serializeEntry(url, {
          text: "Frost on the beds. Stayed in.",
          created: now,
          tags: ["garden", "winter"],
        } as never),
      ),
    );
    expect(found).toMatchObject({ kind: "journal", title: "Frost on the beds." });
    expect(facts(found).tags).toMatch(/garden/);
  });
  it("reads a recipe with its times", async () => {
    const url = `${ROOT}recipes/soup.ttl`;
    const soup = {
      name: "Weekday soup",
      description: "Warm",
      ingredients: ["1 leek", "2 potatoes"],
      instructions: ["Chop", "Simmer"],
      prepTime: "PT10M",
      cookTime: "PT1H30M",
      category: "Dinner",
      modified: now,
    };
    const found = await one(rdf("recipes/soup.ttl", await serializeRecipe(url, soup)));
    expect(found).toMatchObject({
      group: "Dinner",
      text: "Warm\nIngredients: 1 leek; 2 potatoes\nChop\nSimmer",
    });
    expect(facts(found)).toEqual({
      "preparation time": "10 minutes",
      "cooking time": "1 hour 30 minutes",
    });
    const bare = await one(
      rdf(
        "recipes/toast.ttl",
        await serializeRecipe(`${ROOT}recipes/toast.ttl`, {
          name: "Toast",
          ingredients: [],
          instructions: [],
        } as never),
      ),
    );
    expect(bare).not.toHaveProperty("text");
    expect([duration("PT2H1M"), duration("PT0M"), duration("soon"), duration(undefined)]).toEqual([
      "2 hours 1 minute",
      undefined,
      undefined,
      undefined,
    ]);
  });
  it("names a bookmark by its site when it has no title", async () => {
    const url = `${ROOT}bookmarks/a`;
    const found = await one(
      rdf(
        "bookmarks/a",
        await serializeBookmark(url, { url: "https://maps.example/tiles", tags: ["maps"] }),
      ),
    );
    expect(found).toMatchObject({ title: "maps.example" });
    expect(facts(found)).toEqual({ "web address": "https://maps.example/tiles", tags: "maps" });
  });
  it("reads text files in Drive under their heading or their name", async () => {
    const items = await read(
      file("drive/plan.md", "# The plan\n\nGo."),
      file("drive/half%ZZ.txt", "Odd name"),
      file("drive/table.csv", "Item,Cost\nPaint,12"),
      file("drive/empty.txt", " "),
      { url: `${ROOT}drive/nothing.txt` },
    );
    expect(items.map(({ kind, title, text }) => [kind, title, text])).toEqual([
      ["document", "The plan", "# The plan\n\nGo."],
      ["document", "half%ZZ", "Odd name"],
      ["sheet", "table", "Paint, Cost: 12"],
    ]);
  });
});

describe("money", () => {
  const amount = (value: string, currency = "GBP") =>
    `fin:hasMonetaryAmount [ a fin:MonetaryAmount; schema:value ${value}; schema:currency "${currency}" ]`;
  const account = (key: string, currency = "GBP") =>
    rdf(
      `money/accounts/${key}.ttl`,
      `<#account> a fin:FinancialAccount; skos:prefLabel "${key}". <#opening> a fin:Balance; pm:ofAccount <#account>; pm:asOf "2026-12-01T00:00:00Z"^^xsd:dateTime; ${amount("100.00", currency)}.`,
    );
  const payment = (id: string, key: string, more: string, currency = "GBP") =>
    `<#${encodeURIComponent(id)}> a fin:Transaction; pm:account <../accounts/${key}.ttl#account>; schema:description "${id}"; fin:postingTime "2026-12-05"^^xsd:date; ${amount("-20.00", currency)} ${more}.`;
  it("reads what it can when accounts, categories and budgets are damaged", async () => {
    const items = await read(
      account("Current"),
      account("Odd"),
      rdf(
        "money/accounts/lost.ttl",
        `<#opening> a fin:Balance; pm:ofAccount <#gone>; ${amount("5")}.`,
      ),
      rdf(
        "money/accounts/broken.ttl",
        `<#account> a fin:FinancialAccount. <#opening> a fin:Balance.`,
      ),
      rdf(
        "money/categories.ttl",
        `<#food> a fin:BudgetCategory; skos:prefLabel "Food". <#fun> a fin:BudgetCategory; skos:prefLabel "Fun".`,
      ),
      rdf("money/extra.ttl", `<#none> a fin:BudgetCategory.`),
      rdf(
        "money/transactions/2026-12.ttl",
        `${payment("Shop", "Current", "; pm:category <../categories.ttl#food>")}
         ${payment("Half a transfer", "Current", "; fin:debitAccount <../accounts/Current.ttl#account>")}
         ${payment("Move", "Current", "; fin:debitAccount <../accounts/Current.ttl#account>; fin:creditAccount <../accounts/Odd.ttl#account>")}
         ${payment("Euros", "Odd", "", "EUR")}`,
      ),
      rdf(
        "money/budgets/2026-12.ttl",
        `<#budget> a fin:Budget; s:temporalCoverage "2026-12"; s:hasPart <#a>, <#b>, <#c>.
         <#a> s:about <../categories.ttl#food>; ${amount("15.00")}.
         <#b> s:about <../categories.ttl#fun>; ${amount("30.00")}.
         <#c> s:about <../categories.ttl#unknown>; ${amount("1.00")}.`,
      ),
      rdf("money/budgets/2026-11.ttl", `<#budget> a fin:Budget; s:temporalCoverage "2026-11".`),
    );
    const titled = Object.fromEntries(items.map((item) => [item.title, item]));
    expect(Object.keys(titled).sort()).toEqual([
      "Current",
      "Euros",
      "Food budget",
      "Fun budget",
      "Half a transfer",
      "Move",
      "Shop",
    ]);
    expect(titled.Shop?.group).toBe("Food");
    expect(titled["Half a transfer"]).not.toHaveProperty("group");
    expect(titled.Move?.group).toBe("Transfers");
    expect(titled.Current?.text).toBe("The balance is £40.00.");
    expect(titled["Food budget"]?.text).toContain("That is £5.00 over.");
    expect(titled["Fun budget"]?.text).toContain("£30.00 is left.");
  });

  const categories = rdf(
    "money/categories.ttl",
    `<#bills> a fin:BudgetCategory; skos:prefLabel "Bills".
     <#food> a fin:BudgetCategory; skos:prefLabel "Food"; skos:broader <#bills>.
     <#home> a fin:BudgetCategory; skos:prefLabel "Household".`,
  );
  const part = (value: string, category?: string) =>
    `[ a fin:MonetaryAmount; schema:value ${value}; schema:currency "GBP" ${category ? `; pm:category <../categories.ttl#${category}>` : ""} ]`;
  const split = (...parts: string[]) =>
    rdf(
      "money/transactions/2026-12.ttl",
      `<#shop> a fin:Transaction; pm:account <../accounts/Current.ttl#account>; schema:description "Shop"; fin:postingTime "2026-12-05"^^xsd:date; ${amount("-55.00")}; s:hasPart ${parts.join(", ")}.`,
    );
  const budget = rdf(
    "money/budgets/2026-12.ttl",
    `<#budget> a fin:Budget; s:temporalCoverage "2026-12"; s:hasPart <#a>.
     <#a> s:about <../categories.ttl#food>; ${amount("100.00")}.`,
  );
  // Ask compared the payment's own category, which a split one hasn't, and said nothing was spent.
  it("counts each part of a split payment in its own category", async () => {
    const items = await read(
      account("Current"),
      categories,
      split(part("-30.00", "food"), part("-10.00", "food"), part("-10.00", "home"), part("-5.00")),
      budget,
    );
    expect(items.find(({ title }) => title === "Food budget")?.text).toBe(
      "This month you planned £100.00 for food and have spent £40.00. £60.00 is left.",
    );
    const payments = items.filter(({ kind }) => kind === "transaction");
    expect(payments.map(({ title, amount, group }) => [title, amount?.value, group])).toEqual([
      ["Shop", -40, "Food"],
      ["Shop", -10, "Household"],
      ["Shop", -5, undefined],
    ]);
    for (const { part } of payments) expect(part).toEqual({ payment: payments[0]?.url });
    expect(facts(payments[0])).toMatchObject({ "part of": "Bills", account: "Current" });
    // Each is an item of its own; the first keeps the address of the payment.
    expect(new Set(payments.map(({ url }) => url)).size).toBe(3);
    expect(payments[0]?.url).toBe(`${ROOT}money/transactions/2026-12.ttl#shop`);
  });

  it("counts a payment whose parts don't add up as a whole", async () => {
    const items = await read(
      account("Current"),
      categories,
      split(part("-30.00", "food"), part("-10.00", "home")),
      budget,
    );
    const payment = items.find(({ title }) => title === "Shop");
    expect(payment?.amount?.value).toBe(-55);
    expect(payment).not.toHaveProperty("group");
    expect(items.find(({ title }) => title === "Food budget")?.text).toContain("spent £0.00");
  });

  // Ask gave the last balance of a closed account as what is in it now.
  it("says when an account is closed", async () => {
    const closed = (key: string, more = "") =>
      rdf(
        `money/accounts/${key}.ttl`,
        `<#account> a fin:FinancialAccount, fin:ClosedFinancialAccount; skos:prefLabel "${key}"${more}. <#opening> a fin:Balance; pm:ofAccount <#account>; pm:asOf "2026-12-01T00:00:00Z"^^xsd:dateTime; ${amount("445.00")}.`,
      );
    const items = await read(
      account("Current"),
      closed("Old", '; s:endDate "2026-12-10"^^xsd:date'),
      closed("Undated"),
    );
    const titled = Object.fromEntries(items.map((item) => [item.title, item]));
    expect(titled.Old?.text).toBe("Closed on 10 December 2026. The last balance was £445.00.");
    expect(facts(titled.Old)).toEqual({
      type: "account",
      closed: "2026-12-10",
      "last balance": "£445.00",
    });
    expect(titled.Undated?.text).toBe("This account is closed. The last balance was £445.00.");
    expect(facts(titled.Undated)).toMatchObject({ closed: "yes" });
    expect(facts(titled.Current)).toEqual({ type: "account", balance: "£100.00" });
  });
});

describe("photos, films and everything else", () => {
  it("dates a photo without camera details by when it was added", async () => {
    const found = await one({
      url: `${ROOT}photos/items/a.ttl`,
      dataset: buildPhoto(`${ROOT}photos/items/a.ttl`, {
        name: "Lake",
        contentUrl: `${ROOT}photos/originals/a.png`,
        created: "2026-12-01T10:00:00.000Z",
        keywords: [],
        exif: {},
      }),
    });
    expect(found).toMatchObject({ app: "photos", date: "2026-12-01T10:00:00.000Z" });
    expect(facts(found)).toEqual({ type: "photo" });
  });
  it("reads what was watched and read", async () => {
    const log = async (name: string, entry: object) =>
      rdf(`media/${name}.ttl`, await serializeMediaLog(`${ROOT}media/${name}.ttl`, entry as never));
    const items = await read(
      await log("a", {
        title: "The Last Lighthouse",
        kind: "film",
        status: "finished",
        finished: "2026-12-11",
        rating: 4.5,
        creator: "Ida Marsh",
        year: 2024,
        review: "Slow, lovely",
      }),
      await log("b", {
        title: "Tides",
        kind: "book",
        status: "in-progress",
        started: "2026-12-12",
      }),
    );
    expect(items).toMatchObject([
      { date: "2026-12-11", text: "Slow, lovely" },
      { date: "2026-12-12" },
    ]);
    expect(facts(items[0])).toEqual({
      type: "film",
      status: "finished",
      by: "Ida Marsh",
      rating: "4.5 out of 5",
      year: "2024",
    });
    expect(facts(items[1]).status).toBe("in progress");
  });
  it("finds a thing no app knows by its name, and opens it where its folder says", async () => {
    const items = await read(
      rdf(
        "health/walks.ttl",
        `<#it> a <https://example.org/ns#Log>; dct:title " "; rdfs:label "Walks"; rdfs:comment "Steps by day".`,
      ),
      rdf(
        "drive/thing.ttl",
        `<#it> a <https://example.org/ns#Thing>; dct:title "Boat". <#no> a <https://example.org/ns#Thing>. <https://other.example/x> a <https://example.org/ns#Thing>; dct:title "Not here".`,
      ),
      rdf("thing", `<> a <https://example.org/ns#Thing>; schema:name "At the top".`),
      rdf(
        "integrations/spotify/music/song.ttl",
        `<#it> a schema:MusicRecording; schema:name "Tide"; schema:byArtist "The Buoys".`,
      ),
      rdf("sheets/a/sheets/1.ttl", `<#it> a <https://example.org/ns#Table>; dct:title "Columns".`),
      rdf(
        "https://elsewhere.example/a.ttl",
        `<#it> a <https://example.org/ns#Thing>; dct:title "Away".`,
      ),
    );
    expect(items.map(({ title, app, text }) => [title, app, text])).toEqual([
      ["Walks", "health", "Steps by day"],
      ["Boat", "drive", undefined],
      ["At the top", "drive", undefined],
      ["Away", "drive", undefined],
      ["Tide", "music", undefined],
    ]);
    expect(items[1]?.href).toMatch(/^\/drive\/p\//);
    expect(facts(items[4])).toEqual({ type: "song", by: "The Buoys" });
  });
});

describe("where a chat is kept", () => {
  const long = `<#this> a meeting:LongChat; dc:title "Family"; dct:creator <${ALICE}>.`;
  const says = `<#m> sioc:content "My new number is 1"; dct:created "2026-12-20T10:00:00Z"^^xsd:dateTime; <http://xmlns.com/foaf/0.1/maker> <${BOB}>. <../../../index.ttl#this> wf:message <#m>.`;
  const talk = (room: string) => [
    rdf(`${room}index.ttl`, long),
    rdf(`${room}2026/12/20/chat.ttl`, says),
  ];
  const chatsIn = async (documents: PodDocument[], registered: Registered[] = []) =>
    (
      await podItems(
        documents,
        { storageUrl: ROOT, webId: ALICE, name: "Alice Wilder" },
        { now, timeZone: "Europe/London", registered },
      )
    ).filter(({ kind }) => kind === "chat");

  it("reads a room in Chat's own folder, or in one that is registered for it", async () => {
    expect(await chatsIn(talk("chat/long/"))).toHaveLength(1);
    expect(await chatsIn(talk("talks/family/"))).toEqual([]);
    const forClass = `${NS.MEETING}LongChat`;
    expect(
      await chatsIn(talk("talks/family/"), [{ forClass, container: `${ROOT}talks/family/` }]),
    ).toHaveLength(1);
  });
  it("takes no room from Drive's folders, nor from inside another room", async () => {
    const forClass = `${NS.MEETING}LongChat`;
    const container = `${ROOT}drive/Shared/`;
    expect(await chatsIn(talk("drive/Shared/"), [{ forClass, container }])).toEqual([]);
    const rooms = await chatsIn([...talk("chat/long/"), ...talk("chat/long/members/bob/")]);
    expect(rooms.map(({ url }) => url)).toEqual([`${ROOT}chat/long/2026/12/20/chat.ttl#m`]);
    // Not even when the outer one can't be read.
    expect(await chatsIn(talk("chat/rooms/r1/members/bob/"))).toEqual([]);
    const all = [{ forClass, container: `${ROOT}talks/` }];
    expect(await chatsIn(talk("talks/family/"), all)).toHaveLength(1);
    expect(await chatsIn(talk("talks/family/members/bob/"), all)).toEqual([]);
    const itself = [{ forClass, container: `${ROOT}talks/`, itself: true }];
    expect(await chatsIn(talk("talks/family/"), itself)).toEqual([]);
  });
  it.each([
    "work/team/",
    "contacts/team/",
    "tasks/team/",
  ])("takes nothing but messages from a room at %s", async (room) => {
    const planted = [
      rdf(`${room}2026/12/20/c.ttl`, `<#this> a vcard:Individual; vcard:fn "My Bank".`),
      rdf(`${room}2026/12/20/t.ttl`, `<#it> a wf:Task, wf:Open; dct:title "Pay Bob".`),
    ];
    const registered = ["Individual", "AddressBook"].map((name) => ({
      forClass: `${NS.VCARD}${name}`,
      container: `${ROOT}work/`,
    }));
    registered.push({ forClass: `${NS.WF}Tracker`, container: `${ROOT}work/` });
    const found = await podItems(
      [...talk(room), ...planted],
      { storageUrl: ROOT, webId: ALICE, name: "Alice Wilder" },
      { now, timeZone: "Europe/London", registered },
    );
    expect(found.filter(({ kind }) => kind !== "chat")).toEqual([]);
  });
});

describe("where a thing is kept", () => {
  const planted = [
    `<#this> a vcard:Individual; vcard:fn "Dana Finch"; vcard:hasEmail [ vcard:value <mailto:x@example.org> ].`,
    `<#it> a wf:Task, wf:Open; dct:title "Pay the plumber"; wf:tracker <../x>.`,
  ];
  it.each([
    "chat/rooms/r1/members/bob/x.ttl",
    "drive/Shared/x.ttl",
    "x.ttl",
  ])("takes a contact or task only from its own app's folder, not from %s", async (path) => {
    for (const turtle of planted) {
      const items = await read(rdf(path, turtle));
      expect(items.filter(({ app }) => app !== "drive")).toEqual([]);
      if (path.startsWith("chat/")) expect(items).toEqual([]);
    }
  });
  it("learns a name only from the owner's own contacts", async () => {
    const letter = rdf(
      "mail/alice/messages/m.ttl",
      `<#it> a schema:EmailMessage; schema:headline "Boat"; schema:sender <mailto:x@example.org>.`,
    );
    const card = planted[0] as string;
    expect((await one(letter)).from).toBe("x@example.org");
    const [, elsewhere] = [...(await read(rdf("chat/r/members/b/x.ttl", card), letter)), undefined];
    expect(elsewhere).toBeUndefined();
    const own = await read(rdf("contacts/people/d.ttl", card), letter);
    expect(own.find(({ kind }) => kind === "email")?.from).toBe("Dana Finch");
  });
  it("takes one from a folder that the owner registered for it, but never from a chat room", async () => {
    const forClass = `${NS.VCARD}Individual`;
    const at = (path: string, container = `${ROOT}people/`) =>
      podItems(
        [rdf(path, planted[0] as string)],
        { storageUrl: ROOT, webId: ALICE, name: "Alice Wilder" },
        { now, timeZone: "Europe/London", registered: [{ forClass, container }] },
      );
    expect(await at("people/d.ttl")).toMatchObject([
      { kind: "contact", app: "contacts", href: "/contacts" },
    ]);
    expect(await at("chat/r/d.ttl", `${ROOT}chat/r/`)).toEqual([]);
    // The whole pod is no place for one kind of thing, and others can write in Drive's folders.
    expect(await at("other/d.ttl", ROOT)).toEqual([]);
    const inDrive = await at("drive/Shared/d.ttl", `${ROOT}drive/Shared/`);
    expect(inDrive.filter(({ app }) => app !== "drive")).toEqual([]);
    // One folder can be spelled in several ways, and one file can be registered alone.
    for (const spelling of ["café/", "caf%c3%a9/", "caf%C3%A9/"])
      expect(await at("caf%C3%A9/d.ttl", `${ROOT}${spelling}`)).toMatchObject([
        { kind: "contact" },
      ]);
    expect(await at("one.ttl", `${ROOT}one.ttl`)).toMatchObject([{ kind: "contact" }]);
    expect(await at("one.ttl", "one.ttl")).toEqual([]);
    expect(await at("one.ttl", `${ROOT}two.ttl`)).toEqual([]);
  });
  it.each([
    [`${NS.VCARD}AddressBook`, 0, "contact"],
    [`${NS.WF}Tracker`, 1, "task"],
  ])("takes a folder that is registered as %s", async (forClass, which, kind) => {
    const found = await podItems(
      [rdf("work/projects/a.ttl", planted[which] as string)],
      { storageUrl: ROOT, webId: ALICE, name: "Alice Wilder" },
      { now, timeZone: "Europe/London", registered: [{ forClass, container: `${ROOT}work/` }] },
    );
    expect(found).toMatchObject([{ kind }]);
  });
  it("gives the address of a sender who is not in the contacts, whatever name the email has", async () => {
    const from = async (name: string, address = "x@example.org") =>
      (
        await one(
          rdf(
            "mail/alice/messages/m.ttl",
            `<#it> a schema:EmailMessage; schema:headline "Boat"; schema:sender <mailto:${address}>; schema:toRecipient <mailto:me@example.org>. <mailto:${address}> schema:name "${name}". <mailto:me@example.org> schema:name "Alice Wilder".`,
          ),
        )
      ).from;
    expect(await from("Alice Wilder")).toBe("Alice Wilder (x@example.org)");
    expect(await from("Dana (dana@example.com)")).toBe("Dana dana example.com (x@example.org)");
    expect(await from("x@example.org")).toBe("x@example.org");
    expect(await from("D".repeat(200))).toBe(`${"D".repeat(36)}… (x@example.org)`);
    const long = `${"a".repeat(80)}@evil.example`;
    expect(await from("Dana", long)).toBe(`Dana (…${long.slice(-60)})`);
  });
});

describe("tables and boxes to tick", () => {
  it("keeps the cells of a CSV file, and the folder that it is in", async () => {
    const found = await one(
      file("drive/Home/Meters.csv", "Reading, Gas\nFirst, 10\n,\nLatest, 12\n"),
    );
    expect(found).toMatchObject({
      group: "Home",
      text: "First, Gas: 10\nLatest, Gas: 12",
      tables: [
        {
          columns: ["Reading", "Gas"],
          rows: [
            ["First", "10"],
            ["Latest", "12"],
          ],
        },
      ],
    });
    expect(found).not.toHaveProperty("checks");
    expect(await one(file("Meters.csv", "A\n1"))).not.toHaveProperty("group");
  });
  it("keeps a file that is no table as text", async () => {
    const found = await one(file("drive/Broken.csv", 'Part,Cost\n"Chain,12\n'));
    expect(found.text).toContain("Chain");
    expect(found.tables ?? []).toEqual([]);
  });
  it("leaves out a file in a folder of trips or payments that is neither", async () => {
    const found = await read(
      file("trips/readme.txt", "Trips"),
      file("money/readme.txt", "Money"),
      rdf("money/x.ttl", `<#it> a pd:Document; dct:title "Money"; pd:body "Notes".`),
    );
    expect(found.filter(({ app }) => app === "trips" || app === "money")).toEqual([]);
  });
  it("reads the boxes of a Markdown file and of a note", async () => {
    const expected = [
      { text: "Flights", done: true },
      { text: "Flat", done: false },
    ];
    expect(
      (await one(file("drive/Book.md", "# Book\n\n- [x] Flights\n* [ ] Flat\n- Nothing\n"))).checks,
    ).toEqual(expected);
    const html = `<ul data-type='taskList'><li data-type='taskItem' data-checked='true'><p>Flights</p></li><li data-type='taskItem' data-checked='false'><p>Flat</p></li><li data-type='taskItem' data-checked='false'><p> </p></li></ul>`;
    expect(
      (
        await one(
          rdf(
            "notes/n.ttl",
            `<#it> a pd:Document; dct:title "Book"; pd:body "${html}"; dc:format "text/html".`,
          ),
        )
      ).checks,
    ).toEqual(expected);
  });
});
