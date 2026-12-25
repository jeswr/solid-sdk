// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it, vi } from "vitest";
import {
  ImportError,
  MAX_FILE_BYTES,
  MAX_PASTED,
  newTripFor,
  readImport,
  readImportFile,
  readPasted,
} from "../src/apps/trips/lib/read-import";

vi.mock("../src/apps/calendar/state/time-zone", async (load) => ({
  ...(await load<object>()),
  localZone: () => "Europe/London",
}));
const today = "2026-12-23";
const markup = JSON.stringify({
  "@context": "http://schema.org",
  "@type": "FlightReservation",
  reservationNumber: "ABC123",
  reservationStatus: "http://schema.org/ReservationConfirmed",
  underName: { "@type": "Person", name: "Sam Example" },
  reservationFor: {
    "@type": "Flight",
    flightNumber: "123",
    airline: { "@type": "Airline", name: "Example Air", iataCode: "EX" },
    departureAirport: { "@type": "Airport", name: "Heathrow", iataCode: "LHR" },
    arrivalAirport: { "@type": "Airport", name: "Lisbon", iataCode: "LIS" },
    departureTime: "2027-01-08T09:30:00+00:00",
    arrivalTime: "2027-01-08T12:15:00+00:00",
  },
});
const html = `<html><body><script type="application/ld+json">${markup}</script><p>Thanks</p></body></html>`;
const event = (summary: string, more = "") =>
  `BEGIN:VEVENT\r\nUID:${summary}\r\nDTSTAMP:20261201T000000Z\r\nDTSTART:20270108T190000Z\r\nDTEND:20270108T210000Z\r\nSUMMARY:${summary}\r\n${more}END:VEVENT\r\n`;
const calendar = (...events: string[]) =>
  `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:x\r\n${events.join("")}END:VCALENDAR\r\n`;
const words =
  "Your hotel booking is confirmed.\nCheck in: 8 January 2027\nCheck out: 10 January 2027\nConfirmation number: HTL998";
const message = (type: string, body: string) =>
  `From: bookings@example.com\r\nSubject: Your booking\r\nMIME-Version: 1.0\r\nContent-Type: ${type}\r\n\r\n${body}`;
const flight = {
  kind: "FlightReservation",
  reservationNumber: "ABC123",
  fromCode: "LHR",
  toCode: "LIS",
  trust: "unverified",
};

describe("reading a confirmation", () => {
  it("reads the markup of an email's source, a saved page and the markup by itself", async () => {
    for (const source of [html, markup, message("text/html; charset=utf-8", html)]) {
      const { bookings, guess, skipped } = await readImport(source, today);
      expect(bookings).toHaveLength(1);
      expect(bookings[0]).toMatchObject(flight);
      expect(guess).toBeUndefined();
      expect(skipped).toBe(0);
    }
  });
  it("reads each calendar event it can, and counts the others", async () => {
    const broken = "BEGIN:VEVENT\r\nSUMMARY:No date\r\nEND:VEVENT\r\n";
    const { bookings, skipped } = await readImport(calendar(event("Dinner"), broken), today);
    expect(bookings).toHaveLength(1);
    expect(bookings[0]).toMatchObject({ title: "Dinner", trust: "unverified" });
    expect(skipped).toBe(1);
  });
  it("stops at a hundred events", async () => {
    const many = Array.from({ length: 102 }, (_, at) => event(`Event ${at}`));
    const { bookings, skipped } = await readImport(calendar(...many), today);
    expect([bookings.length, skipped]).toEqual([100, 2]);
  });
  it("reads a calendar file attached to a message", async () => {
    const part = (headers: string, body: string) => `--x\r\n${headers}\r\n\r\n${body}\r\n`;
    const source = message(
      'multipart/mixed; boundary="x"',
      part("Content-Type: text/plain", "See attached.") +
        part(
          'Content-Type: application/pdf; name="a.pdf"\r\nContent-Disposition: attachment; filename="a.pdf"',
          "nothing",
        ) +
        part(
          'Content-Type: text/calendar; name="b.ics"\r\nContent-Disposition: attachment; filename="b.ics"',
          calendar(),
        ) +
        part(
          'Content-Type: application/octet-stream; name="c.ics"\r\nContent-Disposition: attachment; filename="c.ics"',
          calendar(event("Concert")),
        ) +
        "--x--\r\n",
    );
    expect((await readImport(source, today)).bookings[0]).toMatchObject({ title: "Concert" });
  });
  it("falls back to the words, for the person to check", async () => {
    const page = `<html><body>${words
      .split("\n")
      .map((line) => `<p>${line}</p>`)
      .join("")}</body></html>`;
    for (const source of [
      words,
      page,
      message("text/plain", words),
      message("text/html", page),
      `[Reference] ${words}`,
    ]) {
      const { bookings, guess } = await readImport(source, today);
      expect(bookings).toEqual([]);
      expect(guess).toMatchObject({ kind: "LodgingReservation", trust: "unverified" });
      expect(guess?.start).toContain("2027-01-08");
    }
  });
  it("finds nothing in nothing, or in words about something else", async () => {
    expect(await readImport("  ", today)).toEqual({ bookings: [], skipped: 0 });
    for (const source of ["Hello there", message("text/html", "<p>Hello there</p>")])
      expect((await readImport(source, today)).guess).toBeUndefined();
  });
  it("skips the markup of a page too long to be worth the wait", async () => {
    const long = `${html}<p>${"x".repeat(1024 * 1024)}</p>`;
    expect((await readImport(long, today)).bookings).toEqual([]);
  });
  it.each([
    ["pasted", (text: string) => text],
    ["in a message", (text: string) => message("text/plain", text)],
    ["in a message made as a page", (text: string) => message("text/html", `<pre>${text}</pre>`)],
  ])("reads the way out and the way back from words %s", async (_, wrap) => {
    const read = await readImport(
      wrap(
        "Flight EX204 LHR to LIS on 8 January 2027, departs 09:30\nReturn EX205 LIS to LHR on 10 January 2027, departs 13:00",
      ),
      today,
    );
    expect(read.guess).toBeUndefined();
    expect(read.guessed).toBe(true);
    expect(read.bookings).toMatchObject([
      { number: "EX204", start: "2027-01-08T09:30:00", trust: "unverified" },
      { number: "EX205", start: "2027-01-10T13:00:00", trust: "unverified" },
    ]);
  });
  it("reads a message its parser refuses as words", async () => {
    vi.resetModules();
    vi.doMock("@jeswr/pod-connectors/mail/parse", () => ({
      parseMail: async () => {
        throw new Error("too large");
      },
    }));
    const { readImport: read } = await import("../src/apps/trips/lib/read-import");
    expect((await read(message("text/plain", words), today)).guess).toMatchObject({
      kind: "LodgingReservation",
    });
    vi.doUnmock("@jeswr/pod-connectors/mail/parse");
  });
});

describe("a confirmation made to freeze the page", () => {
  const mega = (text: string) => text.repeat(Math.ceil(1_000_000 / text.length));
  // Reading used to take 16 seconds for the calendar, minutes for the tags and 5 seconds for the
  // word, on the page's own thread. All now take well under a second; the bound leaves room for a
  // slow, busy machine.
  it.each([
    ["events that never end", calendar(mega("BEGIN:VEVENT\r\n"))],
    ["events with nothing in them", calendar(mega("BEGIN:VEVENT\r\nEND:VEVENT\r\n"))],
    ["tags that never close", mega("<a")],
    ["tags that never close in a message", message("text/html", mega("<a "))],
    ["one long word", `flight ${mega("A")}`],
    ["one long word in a message", message("text/plain", `flight ${mega("A")}`)],
    ["one long word on a page", `<p>flight ${mega("A")}</p>`],
    ["one long word in an event", calendar(event("x", `DESCRIPTION:flight ${mega("A")}\r\n`))],
    [
      "many events with long descriptions",
      calendar(
        ...Array.from({ length: 100 }, (_, at) =>
          event(`${at}`, `DESCRIPTION:hotel ${"A-".repeat(5000)}\r\n`),
        ),
      ),
    ],
  ])("reads %s in time", async (_, source) => {
    const before = performance.now();
    await readImport(source, today);
    expect(performance.now() - before).toBeLessThan(4000);
  });
  it("still finds an event after one that never ended, and ignores a stray end", async () => {
    const { bookings, skipped } = await readImport(
      calendar("END:VEVENT\r\n", event("Dinner"), "BEGIN:VEVENT\r\n", event("Concert")),
      today,
    );
    expect(bookings.map((item) => item.title)).toEqual(["Dinner"]);
    expect(skipped).toBe(1);
  });
  it("reads a < or > in plain words as words", async () => {
    for (const source of [`${words}\n2 <b`, `${words}\n5 > 3 <b`])
      expect((await readImport(source, today)).guess).toMatchObject({
        reservationNumber: "HTL998",
      });
  });
});

describe("reading what was pasted", () => {
  it("prefers the markup that came with it, and otherwise reads the words", async () => {
    expect((await readPasted("Thanks", html, today)).bookings[0]).toMatchObject(flight);
    for (const rich of ["", "<p>Thanks</p>", `${html}${" ".repeat(MAX_PASTED)}`])
      expect((await readPasted(words, rich, today)).guess).toMatchObject({
        reservationNumber: "HTL998",
      });
  });
  it("refuses more than a confirmation could be, and says what to do", async () => {
    const reading = readPasted("x".repeat(MAX_PASTED + 1), "", today);
    await expect(reading).rejects.toBeInstanceOf(ImportError);
    await expect(reading).rejects.toThrow("Paste only the part with your booking");
  });
});

describe("reading a file", () => {
  it("reads text, and says what to use instead of anything else", async () => {
    expect((await readImportFile(new Blob([html]), today)).bookings[0]).toMatchObject(flight);
    for (const start of ["%PDF-1.7", "PK\u0003\u0004", "a\u0000b"])
      await expect(readImportFile(new Blob([start]), today)).rejects.toThrow(
        /can't read this kind of file/,
      );
    const large = { size: MAX_FILE_BYTES + 1 } as Blob;
    await expect(readImportFile(large, today)).rejects.toBeInstanceOf(ImportError);
  });
});

describe("a trip for imported bookings", () => {
  it("spans every booking and is named after the place", () => {
    const [name, bookings] = [
      "Trip to Lisbon",
      [
        {
          kind: "FlightReservation" as const,
          to: "Lisbon",
          toCode: "LIS",
          start: "2027-01-08T09:30:00Z",
          end: "2027-01-08T12:15:00Z",
        },
        { kind: "LodgingReservation" as const, start: "2027-01-08", end: "2027-01-11" },
      ],
    ];
    expect(newTripFor(bookings, today)).toMatchObject({
      name,
      startDate: "2027-01-08",
      endDate: "2027-01-11",
    });
    const apart = [
      { kind: "EventReservation" as const, title: "A", start: "1990-01-01" },
      { kind: "EventReservation" as const, title: "B", start: "2027-01-08" },
    ];
    expect(newTripFor(apart, today)).toMatchObject({
      startDate: "1990-01-01",
      endDate: "2027-01-08",
    });
  });
  it("starts today when the bookings have no dates", () => {
    expect(newTripFor([{ kind: "EventReservation", title: "Concert" }], today)).toEqual({
      name: "Concert",
      startDate: today,
      endDate: today,
      destination: undefined,
    });
    expect(newTripFor([], today).name).toBe("New trip");
  });
});
