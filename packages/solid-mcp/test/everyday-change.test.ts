// AUTHORED-BY Claude Opus 5.6
/** Changing and removing everyday items through the protocol. */
import { DocumentDoc, documentSubject, parseDocument } from "@jeswr/solid-docs";
import { expandEvent, parseEvent } from "@jeswr/solid-scheduling/events";
import { DataFactory, Parser, Store } from "n3";
import { describe, expect, it } from "vitest";
import { connect, everydayPod, register, seed, url } from "./everyday-pod.js";

const LONDON = { timeZone: "Europe/London" };
const FRIEND = "https://pod.example/bob/profile/card#me";

async function calendarPod() {
  const pod = await everydayPod();
  await seed.calendar(pod, "personal", "Personal");
  await seed.calendar(pod, "work", "Work");
  await seed.event(pod, "personal", "dentist", {
    name: "Dentist",
    start: new Date("2027-01-05T15:30:00Z"),
    end: new Date("2027-01-05T16:00:00Z"),
    timeZone: "Europe/London",
    location: "12 High Street",
    uid: "dentist-uid",
  });
  await seed.event(pod, "personal", "yoga", {
    name: "Yoga",
    start: new Date("2027-03-09T18:00:00Z"),
    end: new Date("2027-03-09T19:00:00Z"),
    timeZone: "Europe/London",
    uid: "yoga-uid",
    recurrence: { frequency: "WEEKLY", byDay: ["TU"] },
  });
  const assistant = await connect(pod.port, LONDON);
  const list = async (from: string, to = from) =>
    (await assistant.call("calendar_list", { from, to })).events as {
      id: string;
      title: string;
      start: string;
      when: string;
      calendar: string;
    }[];
  return { pod, list, ...assistant };
}
const store = async (pod: Awaited<ReturnType<typeof everydayPod>>, path: string) =>
  new Store(new Parser({ baseIRI: url(path) }).parse(await pod.text(path)));

describe("calendar_update", () => {
  it("moves an event to another day, keeping its time, length, place and unknown data", async () => {
    const { pod, list, call } = await calendarPod();
    const id = "calendar/personal/dentist.ttl";
    await pod.put(
      id,
      `${await pod.text(id)}\n<${url(id)}#it> <https://other.example/ns#ref> "keep me".`,
    );
    const { updated, previously } = await call("calendar_update", { id, date: "2027-01-07" });
    expect(previously).toBe("Tue 5 Jan 2027, 15:30 to 16:00");
    expect(updated).toMatchObject({ id, when: "Thu 7 Jan 2027, 15:30 to 16:00" });
    expect(await list("2027-01-05")).toEqual([]);
    expect(await list("2027-01-07")).toMatchObject([{ title: "Dentist" }]);
    expect(await pod.text(id)).toContain("keep me");
    expect(parseEvent(url(id), await store(pod, id))).toMatchObject({
      location: "12 High Street",
      uid: "dentist-uid",
    });
  });

  it("keeps the clock time when the clocks change between the days", async () => {
    const { call } = await calendarPod();
    const { updated } = await call("calendar_update", {
      id: "calendar/personal/dentist.ttl",
      date: "2027-06-01",
    });
    expect(updated.start).toBe("2027-06-01T15:30:00+01:00");
  });

  it("changes one occurrence of a repeating event and leaves the others", async () => {
    const { pod, list, call } = await calendarPod();
    const [before] = await list("2027-03-16");
    const { updated, hint } = await call("calendar_update", {
      id: before?.id,
      occurrence: before?.start,
      which: "this",
      date: "2027-03-17",
      startTime: "19:30",
    });
    expect(updated).toMatchObject({ when: "Wed 17 Mar 2027, 19:30 to 20:30" });
    expect(updated.repeats).toBeUndefined();
    expect(hint).toMatch(/Only this one/);
    expect((await list("2027-03-08", "2027-03-31")).map((event) => event.when)).toEqual([
      "Tue 9 Mar 2027, 18:00 to 19:00",
      "Wed 17 Mar 2027, 19:30 to 20:30",
      "Tue 23 Mar 2027, 18:00 to 19:00",
      "Tue 30 Mar 2027, 18:00 to 19:00",
    ]);
    const copy = parseEvent(url(updated.id), await store(pod, updated.id));
    expect(copy?.uid).toBeTruthy();
    expect(copy?.uid).not.toBe("yoga-uid");
  });

  it("moves this and later ones to another weekday", async () => {
    const { list, call } = await calendarPod();
    const [before] = await list("2027-03-23");
    await call("calendar_update", {
      id: before?.id,
      occurrence: before?.start,
      which: "following",
      date: "2027-03-25",
    });
    expect((await list("2027-03-08", "2027-04-09")).map((event) => event.when)).toEqual([
      "Tue 9 Mar 2027, 18:00 to 19:00",
      "Tue 16 Mar 2027, 18:00 to 19:00",
      "Thu 25 Mar 2027, 18:00 to 19:00",
      "Thu 1 Apr 2027, 18:00 to 19:00",
      "Thu 8 Apr 2027, 18:00 to 19:00",
    ]);
  });

  it("changes every one of a series across a clock change", async () => {
    const { list, call } = await calendarPod();
    const [before] = await list("2027-03-30");
    const { updated } = await call("calendar_update", {
      id: before?.id,
      occurrence: before?.start,
      which: "all",
      startTime: "17:15",
    });
    expect(updated).toMatchObject({ id: before?.id, when: "Tue 30 Mar 2027, 17:15 to 18:15" });
    expect((await list("2027-03-09"))[0]?.when).toBe("Tue 9 Mar 2027, 17:15 to 18:15");
  });

  it("asks which one of a repeating event is meant, and says when it really happens", async () => {
    const { pod, refuse } = await calendarPod();
    const id = "calendar/personal/yoga.ttl";
    const before = await pod.text(id);
    expect(await refuse("calendar_update", { id, date: "2027-03-11" })).toMatch(
      /every week on Tue.*occurrence.*which.*Ask the person/,
    );
    expect(
      await refuse("calendar_update", { id, occurrence: "2027-03-10", which: "this", title: "x" }),
    ).toMatch(/does not happen then.*Tue 9 Mar 2027.*Tue 16 Mar 2027/);
    expect(await pod.text(id)).toBe(before);
  });

  it("moves an event to another calendar and keeps what it does not know", async () => {
    const { pod, list, call } = await calendarPod();
    const id = "calendar/personal/dentist.ttl";
    await pod.put(
      id,
      `${await pod.text(id)}\n<${url(id)}#it> <https://other.example/ns#ref> "keep me".`,
    );
    const { updated } = await call("calendar_update", { id, calendar: "work" });
    expect(updated.calendar).toBe("Work");
    expect(updated.id).toMatch(/^calendar\/work\//);
    expect(pod.paths()).not.toContain(id);
    expect(await pod.text(updated.id)).toContain("keep me");
    expect(await list("2027-01-05")).toMatchObject([{ title: "Dentist", calendar: "Work" }]);
  });

  it("needs consent for new words, or a move, into a shared calendar, but not for a new time", async () => {
    const { pod, call, refuse } = await calendarPod();
    await pod.share("calendar/work/", FRIEND);
    const id = "calendar/personal/dentist.ttl";
    expect(await refuse("calendar_update", { id, calendar: "Work" })).toMatch(/Other people/);
    expect(pod.paths()).toContain(id);
    const { updated } = await call("calendar_update", { id, calendar: "Work", allowShared: true });
    expect(await refuse("calendar_update", { id: updated.id, notes: "Root canal" })).toMatch(
      /Other people/,
    );
    await call("calendar_update", { id: updated.id, startTime: "10:00" });
  });

  it("splits a series in a shared calendar without asking again when no words are new", async () => {
    const { pod, list, call } = await calendarPod();
    await pod.share("calendar/personal/", FRIEND);
    const [before] = await list("2027-03-16");
    const one = { id: before?.id, occurrence: before?.start, which: "this" };
    await call("calendar_update", { ...one, startTime: "20:00" });
    expect(await list("2027-03-16")).toMatchObject([{ when: "Tue 16 Mar 2027, 20:00 to 21:00" }]);
  });
});

it("refuses an input it does not have, rather than leave part of the request undone", async () => {
  const { list, refuse } = await calendarPod();
  const id = "calendar/personal/dentist.ttl";
  expect(await refuse("calendar_update", { id, title: "Checkup", allDay: true })).toMatch(
    /Unrecognized key.*allDay/,
  );
  expect(await list("2027-01-05")).toMatchObject([{ title: "Dentist" }]);
});

describe("item_remove", () => {
  it("cancels one occurrence, the rest of a series, or the whole event", async () => {
    const { pod, list, call } = await calendarPod();
    const id = "calendar/personal/yoga.ttl";
    const base = { type: "event", id, title: "Yoga" };
    await call("item_remove", { ...base, occurrence: "2027-03-16", which: "this" });
    expect((await list("2027-03-08", "2027-03-24")).map((event) => event.start)).toEqual([
      "2027-03-09T18:00:00+00:00",
      "2027-03-23T18:00:00+00:00",
    ]);
    await call("item_remove", { ...base, occurrence: "2027-04-06", which: "following" });
    expect(await list("2027-04-01", "2027-04-30")).toEqual([]);
    const [last] = await list("2027-03-30");
    expect(last).toMatchObject({ repeats: "every week on Tue until Mon 5 Apr 2027" });
    const all = await call("item_remove", { ...base, occurrence: "2027-03-30", which: "all" });
    expect(all).toMatchObject({ inTrash: false });
    expect(all.hint).toMatch(/calendar_add/);
    expect(pod.paths()).not.toContain(id);
  });

  it("removes nothing when the title is another one's", async () => {
    const { pod, refuse } = await calendarPod();
    expect(
      await refuse("item_remove", {
        type: "event",
        id: "calendar/personal/dentist.ttl",
        title: "Yoga",
      }),
    ).toMatch(/Nothing was removed: that id is "Dentist"/);
    expect(pod.paths()).toContain("calendar/personal/dentist.ttl");
  });

  it("puts a note in the Trash the Notes app reads, with its history", async () => {
    const pod = await everydayPod();
    await seed.note(pod, "notes/packing.ttl", "Packing", "<p>Socks</p>");
    const { call } = await connect(pod.port);
    const result = await call("item_remove", {
      type: "note",
      id: "notes/packing.ttl",
      title: "packing",
    });
    expect(result).toMatchObject({ removed: "Packing", inTrash: true });
    expect(pod.paths()).not.toContain("notes/packing.ttl");
    const path = "notes/.trash/packing.ttl";
    const note = parseDocument(url(path), await store(pod, path));
    expect(note).toMatchObject({ title: "Packing", body: "<p>Socks</p>" });
    expect(note?.revisions[0]?.id).toBe(`${url(path)}#rev-0`);
    expect((await call("notes_search", { query: "socks" })).results).toEqual([]);
  });

  it("puts a contact in the Trash and takes them out of the list", async () => {
    const pod = await everydayPod();
    await seed.book(pod, { carol: { name: "Carol Smith" }, dan: { name: "Dan" } });
    const { call } = await connect(pod.port);
    await call("item_remove", {
      type: "contact",
      id: "contacts/people/carol.ttl",
      title: "Carol Smith",
    });
    expect(pod.paths().filter((path) => path.startsWith("contacts/.trash/"))).toHaveLength(1);
    expect(pod.paths()).not.toContain("contacts/people/carol.ttl");
    expect(await pod.text("contacts/people.ttl")).not.toContain("carol");
    expect((await call("contacts_find", { query: "dan" })).contacts).toHaveLength(1);
  });

  it("removes a link and a task, returning what they said", async () => {
    const pod = await everydayPod();
    await seed.bookmark(pod, "one", { url: "https://a.example/", title: "A", notes: "why" });
    await seed.list(pod, "home", "Home");
    await seed.task(pod, "home", "milk", { title: "Milk" });
    const { call } = await connect(pod.port);
    const link = await call("item_remove", { type: "link", id: "bookmarks/one.ttl", title: "A" });
    expect(link.details).toMatchObject({ url: "https://a.example/", notes: "why" });
    const task = { type: "task", id: "tasks/projects/home/milk.ttl", title: "Milk" };
    await call("item_remove", task);
    expect(pod.paths().filter((path) => /milk|bookmarks\/one/.test(path))).toEqual([]);
  });
});

describe("notes_update", () => {
  const List =
    '<h2>Trip</h2><p>Take the <strong>red</strong> bag &amp; coat</p><p><img src="https://pod.example/alice/notes/media/a.png"></p><ul data-type="taskList"><li data-type="taskItem" data-checked="false"><label><input type="checkbox"><span></span></label><div><p>Socks</p></div></li><li data-type="taskItem" data-checked="true"><label><input type="checkbox" checked="checked"><span></span></label><div><p>Passport</p></div></li></ul><p></p>';
  async function notePod() {
    const pod = await everydayPod();
    await seed.note(pod, "notes/trip.ttl", "Trip", List);
    const assistant = await connect(pod.port);
    const body = async () =>
      parseDocument(url("notes/trip.ttl"), await store(pod, "notes/trip.ttl"));
    return { pod, body, id: "notes/trip.ttl", ...assistant };
  }

  it("adds an item to the checklist the note ends with, and keeps the picture", async () => {
    const { call, body, id } = await notePod();
    const { text } = await call("notes_update", { id, append: "- [ ] Charger" });
    expect(text).toBe("Trip\nTake the red bag & coat\n- [ ] Socks\n- [x] Passport\n- [ ] Charger");
    const note = await body();
    expect(note?.body.match(/<ul/g)).toHaveLength(1);
    expect(note?.body).toContain("<img");
    expect(note?.revisions[0]?.body).toBe(List);
  });

  it("says so when plain words end up below a checklist", async () => {
    const { call, id } = await notePod();
    const { text, hint } = await call("notes_update", { id, append: "Charger" });
    expect(text).toMatch(/- \[x\] Passport\nCharger$/);
    expect(hint).toMatch(/plain text below the checklist.*"- \[ \] …"/);
    expect((await call("notes_update", { id, append: "Hat" })).hint).toBeUndefined();
  });

  it("ticks, unticks, changes and removes lines", async () => {
    const { call, body, id } = await notePod();
    const { text } = await call("notes_update", {
      id,
      find: "red bag & coat",
      replace: "blue bag <b>",
      tick: ["socks"],
      untick: ["- [x] Passport"],
    });
    expect(text).toBe("Trip\nTake the blue bag <b>\n- [x] Socks\n- [ ] Passport");
    expect((await body())?.body).toContain(
      'data-checked="true"><label><input type="checkbox" checked="checked">',
    );
    const after = await call("notes_update", { id, find: "- [x] Socks", replace: "" });
    expect(after.text).toBe("Trip\nTake the blue bag <b>\n- [ ] Passport");
    expect((await body())?.body.match(/<li/g)).toHaveLength(1);
    // One earlier version for the whole session, from before the first change.
    expect((await body())?.revisions.map((each) => each.label)).toEqual([
      "Before a change by an assistant",
      undefined,
    ]);
  });

  it("refuses words that are missing or occur twice, changing nothing", async () => {
    const { call, refuse, id, pod } = await notePod();
    await call("notes_update", { id, append: "Socks are in the drawer" });
    const before = await pod.text(id);
    expect(await refuse("notes_update", { id, find: "Sock", replace: "Hat" })).toMatch(/2 times/);
    expect(await refuse("notes_update", { id, find: "gloves", replace: "x" })).toMatch(
      /does not contain "gloves"/,
    );
    expect(await pod.text(id)).toBe(before);
  });

  it("changes title and labels", async () => {
    const { call, id, pod } = await notePod();
    await call("notes_update", { id, addLabels: ["Travel", "2027"] });
    const { updated } = await call("notes_update", {
      id,
      title: "Trip to Rome",
      removeLabels: ["travel"],
    });
    expect(updated).toMatchObject({ title: "Trip to Rome", labels: ["2027"] });
    expect(
      new DocumentDoc(documentSubject(url(id)), await store(pod, id), DataFactory).types.size,
    ).toBeGreaterThan(0);
  });
});

describe("contacts_add and contacts_update", () => {
  it("creates the address book for the first contact, then finds, changes and lists them", async () => {
    const pod = await everydayPod();
    const { call, refuse } = await connect(pod.port);
    const { added, hint } = await call("contacts_add", {
      name: "Carol Smith",
      phones: ["+44 (0)7700 900-123"],
      emails: ["carol@example.org"],
      birthday: "1980-02-29",
      address: { street: "1 High St", city: "Leeds" },
    });
    expect(hint).toMatch(/address book/);
    expect(added).toMatchObject({ phones: ["+4407700900123"], addresses: ["1 High St, Leeds"] });
    expect(await refuse("contacts_add", { name: "carol  smith" })).toMatch(
      /already in the contacts.*contacts_update.*anotherPerson/,
    );
    expect(await refuse("contacts_add", { name: "C", emails: ["CAROL@example.org"] })).toMatch(
      /same number or email/,
    );
    const { updated } = await call("contacts_update", {
      id: added.id,
      name: "Carol Jones",
      phones: ["+4407700900123", "020 7946 0000"],
      organization: "Acme",
    });
    expect(updated.phones).toEqual(["+4407700900123", "02079460000"]);
    expect((await call("contacts_find", { query: "jones" })).contacts).toMatchObject([
      { name: "Carol Jones", organization: "Acme", emails: ["carol@example.org"] },
    ]);
    expect((await call("contacts_find", { query: "smith" })).contacts).toEqual([]);
  });
});

describe("bookmarks_update", () => {
  it("re-tags and archives without touching the other tags", async () => {
    const pod = await everydayPod();
    await seed.bookmark(pod, "one", { url: "https://a.example/", title: "A", tags: ["x", "y"] });
    const { call } = await connect(pod.port);
    const { updated } = await call("bookmarks_update", {
      id: "bookmarks/one.ttl",
      addTags: ["Recipes"],
      removeTags: ["X"],
      archived: true,
    });
    expect(updated.tags).toEqual(["Recipes", "y"]);
    expect(updated.archived).toBe(true);
  });
});

it("still expands what it wrote", async () => {
  const { pod } = await calendarPod();
  const id = "calendar/personal/yoga.ttl";
  const event = parseEvent(url(id), await store(pod, id));
  expect(expandEvent(event as never, new Date("2027-03-01"), new Date("2027-04-01"))).toHaveLength(
    4,
  );
});

describe("a calendar imported from Google", () => {
  const Path =
    "integrations/google-takeout/google-calendar/Family_abc123@group.calendar.google.com.ics.ttl";
  async function importPod() {
    const { pod, ...rest } = await calendarPod();
    const S = "https://schema.org/";
    const C = "https://jeswr.org/ns/sectors/scheduling#";
    const at = "http://www.w3.org/2001/XMLSchema#dateTime";
    await pod.put(
      Path,
      `@prefix s: <${S}>. @prefix c: <${C}>.
<#a> a s:Event; s:name "Parents evening"; s:startDate "2027-01-05T18:00:00Z"^^<${at}>; s:endDate "2027-01-05T18:00:00Z"^^<${at}>.
<#b> a s:Event; s:startDate "2027-01-05T09:00:00Z"^^<${at}>; s:endDate "2027-01-05T10:00:00Z"^^<${at}>;
  c:recurrence [ c:frequency "WEEKLY"; s:scheduleTimezone "Europe/London"; s:exceptDate "2027-01-12T09:00:00"^^<${at}> ].
<#c> a s:Event; s:name "Broken"; s:startDate "soon".`,
    );
    await register(pod, [
      { forClass: `${S}Event`, container: url("integrations/google-takeout/google-calendar/") },
      { forClass: `${S}Event`, container: url("elsewhere/") },
    ]);
    return { pod, ...rest };
  }

  it("is listed beside the person's own, in the day's overview too", async () => {
    const { call } = await importPod();
    const day = await call("calendar_list", { from: "2027-01-05", to: "2027-01-19" });
    expect(day.events.map((event: { title: string }) => event.title)).toEqual([
      "(no title)",
      "Dentist",
      "Parents evening",
      "(no title)",
    ]);
    expect(day.events[2]).toMatchObject({ calendar: "Family", imported: true });
    expect(day.hint).toMatch(/1 item could not be read/);
    expect((await call("day_overview", { date: "2027-01-05" })).events).toHaveLength(3);
    const family = { from: "2027-01-05", calendar: "family" };
    expect((await call("calendar_list", family)).events).toHaveLength(2);
  });

  it("is never changed", async () => {
    const { pod, call, refuse } = await importPod();
    const before = await pod.text(Path);
    const [event] = (await call("calendar_list", { from: "2027-01-05", query: "parents" })).events;
    expect(await refuse("calendar_update", { id: event.id, title: "x" })).toMatch(/imported/);
    const removal = { type: "event", id: event.id, title: event.title };
    expect(await refuse("item_remove", removal)).toMatch(/imported.*change it there/);
    expect(await pod.text(Path)).toBe(before);
  });
});
