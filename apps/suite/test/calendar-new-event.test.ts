// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
import "./helpers/british-dates";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { directionsTo } from "../src/apps/calendar/state/directions";
import { readTitle } from "../src/apps/calendar/state/editing";
import {
  MAX_DESCRIPTION,
  MAX_NAME,
  suggestedGuests,
  suggestedText,
} from "../src/apps/calendar/state/new-event";
import { emailSource, withoutEmail } from "../src/lib/calendar-mail";
import { PUBLIC_SUITE_URL } from "../src/lib/urls";

const now = new Date("2026-10-18T09:00:00Z");
const zone = "Europe/London";

describe("the text an address suggests for a new event", () => {
  const read = (text: Record<string, string>) => suggestedText(new URLSearchParams(text));
  it("is empty without any", () => {
    expect(read({})).toEqual({ name: "" });
    expect(read({ name: "  ", description: " \n " })).toEqual({ name: "" });
  });
  it("is plain text: one line for the name, and the lines of the description", () => {
    expect(
      read({
        name: " Choir\r\n<b>practice</b>\u202e\u0000 ",
        description: "One\r\nTwo\rThree\u0007\n",
      }),
    ).toEqual({ name: "Choir <b>practice</b>", description: "One\nTwo\nThree" });
  });
  it("is cut to a bounded size, never within a character", () => {
    const { name, description } = read({
      name: "\u{1f3b5}".repeat(3 * MAX_NAME),
      description: "d".repeat(3 * MAX_DESCRIPTION),
    });
    expect(name).toBe("\u{1f3b5}".repeat(MAX_NAME));
    expect(description).toBe("d".repeat(MAX_DESCRIPTION));
  });
});

describe("an event made from an email", () => {
  const page = "https://suite.example/mail/t/YWJj";
  const line = `From this email: ${page}`;
  it("only gives a short name to a link to this suite's own mail", () => {
    const source = (description: string) => emailSource(description, "https://suite.example");
    expect(source(line)).toEqual({ text: "", link: page, source: line });
    expect(source(`How about Friday?\n\n${line}`)).toEqual({
      text: "How about Friday?",
      link: page,
      source: line,
    });
    for (const bad of [
      "Just text",
      `${line}/other`,
      `${line}?extra`,
      line.replace("suite", "outside"),
      line.replace("/t/", "/compose/"),
      `${line} and more`,
      "From this email: not a link",
    ])
      expect(source(bad)).toBeUndefined();
    expect(emailSource(undefined, "https://suite.example")).toBeUndefined();
  });
  it("opens an email here when the installed app named the public website", () => {
    const link = `Open the email: ${PUBLIC_SUITE_URL}/mail/t/YWJj`;
    expect(emailSource(`At noon?\n\n${link}`, "https://localhost")).toEqual({
      text: "At noon?",
      link: "https://localhost/mail/t/YWJj",
      source: link,
    });
  });
  it("leaves the email out of what guests get, and nothing else", () => {
    vi.stubGlobal("window", { location: { origin: "https://suite.example" } });
    onTestFinished(() => void vi.unstubAllGlobals());
    const mine = { name: "Lunch", description: `At noon?\n\n${line}` };
    expect(withoutEmail(mine)).toEqual({ name: "Lunch", description: undefined });
    // A note typed under Mail's line used to send the whole email to the guests.
    expect(withoutEmail({ ...mine, description: `At noon?\n\n${line}\nBring a coat` })).toEqual({
      name: "Lunch",
      description: undefined,
    });
    const plain = { name: "Lunch", description: "Bring a coat" };
    expect(withoutEmail(plain)).toBe(plain);
  });
});

describe("a title that says when the event is", () => {
  const slot = {
    name: "",
    start: "2026-10-20",
    end: "2026-10-21",
    inCalendar: "https://a.example/work.ttl#it",
  };
  it("gives the name, the time and the place", () => {
    expect(readTitle("Dentist tomorrow 11am at High Street", slot, now, zone)).toMatchObject({
      name: "Dentist",
      start: new Date("2026-10-19T10:00Z"),
      end: new Date("2026-10-19T11:00Z"),
      location: "High Street",
      inCalendar: slot.inCalendar,
    });
    // A time alone is on the day chosen.
    expect(readTitle("Dentist 11am", slot, now, zone)?.start).toEqual(
      new Date("2026-10-20T10:00Z"),
    );
  });
  it("is only a title when it names no time, or one that can't be read", () => {
    for (const title of ["", "Dentist", "Review the 2027 plan", "Lunch 3-2pm", "tomorrow"])
      expect(readTitle(title, slot, now, zone)).toBeUndefined();
  });
  it("keeps the place and the repeat already in the form", () => {
    const recurrence = { frequency: "DAILY" as const };
    const filled = { ...slot, location: "Room 2", recurrence };
    expect(readTitle("Lunch tomorrow 1pm at Cafe Rio", filled, now, zone)).toMatchObject({
      name: "Lunch at Cafe Rio",
      location: "Room 2",
      recurrence,
    });
    expect(readTitle("Lunch tomorrow 1pm", filled, now, zone)?.name).toBe("Lunch");
    expect(readTitle("Lunch every Monday 1pm", filled, now, zone)).toBeUndefined();
    expect(readTitle("Lunch every Monday 1pm", slot, now, zone)?.recurrence?.frequency).toBe(
      "WEEKLY",
    );
  });
});

describe("directions to an event's place", () => {
  it("asks each service for the way to the words", () => {
    const to = "1%20High%20St%2C%20Ghent%20%26%20more";
    expect(directionsTo("1 High St\n Ghent & more ")).toEqual([
      { name: "Google Maps", href: `https://www.google.com/maps/dir/?api=1&destination=${to}` },
      { name: "Apple Maps", href: `https://maps.apple.com/?daddr=${to}` },
      { name: "OpenStreetMap", href: `https://www.openstreetmap.org/directions?to=${to}` },
    ]);
  });
  it("has none for a meeting address or an empty place, and sends a bounded text", () => {
    expect(directionsTo("Online: https://meet.example/x")).toEqual([]);
    expect(directionsTo(" \n ")).toEqual([]);
    const [first] = directionsTo(`${"a".repeat(299)}\u{1f3b5}\u{1f3b5}`);
    expect(new URL(first?.href ?? "").searchParams.get("destination")).toBe(
      `${"a".repeat(299)}\u{1f3b5}`,
    );
    expect(directionsTo("\ud800")[0]?.href).toContain("%EF%BF%BD");
  });
});

// AUTHORED-BY GPT-6.3 Astra
describe("suggestions for a calendar event from Mail", () => {
  const owner = "https://me.example/profile#me";
  const sam = "https://sam.example/profile#me";
  const parse = (...rows: string[]) => {
    const query = new URLSearchParams();
    for (const row of rows) query.append("people", row);
    return suggestedGuests(query, owner);
  };
  it("takes the title and lines of text as written, alongside Mail's existing fields", () => {
    expect(
      suggestedText(
        new URLSearchParams({ title: "  Meet\ntomorrow at 4  ", text: "Welcome,\r\nSam." }),
      ),
    ).toEqual({ name: "Meet tomorrow at 4", description: "Welcome,\nSam." });
    expect(
      suggestedText(
        new URLSearchParams({
          name: "Subject",
          title: "Other",
          description: "Existing\ntext",
          text: "Other",
        }),
      ),
    ).toEqual({ name: "Subject", description: "Existing\ntext" });
  });
  it("accepts addresses and account IDs, once each, leaving out the organiser", () => {
    expect(parse()).toEqual({ people: [], emails: [], omitted: false });
    expect(
      parse(
        sam,
        "Noel Hart <noel+test@example.org>,Lee@example.org",
        owner,
        sam,
        "mailto:LEE@example.org",
      ),
    ).toEqual({
      people: [{ webId: sam }],
      emails: ["noel+test@example.org", "Lee@example.org"],
      omitted: false,
    });
    expect(
      suggestedGuests(
        new URLSearchParams({ guest: sam, guests: "a@example.org;b@example.org" }),
        owner,
      ),
    ).toEqual({
      people: [{ webId: sam }],
      emails: ["a@example.org", "b@example.org"],
      omitted: false,
    });
  });
  it("keeps account IDs in preference to email links when both are handed over", () => {
    const list = JSON.stringify([
      { webId: sam, email: "sam@example.org", name: "Sam" },
      { address: "lee@example.org" },
      { email: "noel@example.org" },
      "g@example.org",
    ]);
    expect(parse(list)).toEqual({
      people: [{ webId: sam }],
      emails: ["lee@example.org", "noel@example.org", "g@example.org"],
      omitted: false,
    });
  });
  it("discards malformed and unsafe suggestions and says when some were left out", () => {
    for (const value of [
      "[bad",
      "[null,42,{}]",
      "bad",
      "file://me",
      "https://name:secret@example.org/",
      "https://me.example/private.ics?token=secret",
      "http://[bad",
      "https://sam.example/a b",
      "https://sam.example/\\other",
      `https://sam.example/${"z".repeat(2048)}`,
    ])
      expect(parse(value, sam)).toEqual({ people: [{ webId: sam }], emails: [], omitted: true });
    expect(parse("", ";")).toEqual({ people: [], emails: [], omitted: false });
    const many = Array.from({ length: 60 }, (_, i) => `sam${i}@example.org`);
    expect(parse(...many)).toEqual({ people: [], emails: many.slice(0, 50), omitted: true });
    expect(parse(sam, "a".repeat(20_000))).toEqual({
      people: [{ webId: sam }],
      emails: [],
      omitted: true,
    });
  });
});
