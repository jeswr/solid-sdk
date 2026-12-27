// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
import "./helpers/british-dates";
import { describe, expect, it } from "vitest";
import { directionsTo } from "../src/apps/calendar/state/directions";
import { readTitle } from "../src/apps/calendar/state/editing";
import { MAX_DESCRIPTION, MAX_NAME, suggestedText } from "../src/apps/calendar/state/new-event";
import { emailSource, eventFromMail, eventMail } from "../src/lib/calendar-mail";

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

describe("turning an email into an event", () => {
  const alice = "https://alice.example/#me";
  const page = "https://suite.example/mail/t/YWJj";
  const line = `From this email: ${page}`;
  it("keeps a clean subject, the sender and the text in the same tab for the same account", () => {
    const href = eventFromMail(
      alice,
      " Re: fwd: RE: Dinner",
      line,
      "How about Friday?",
      "bob@example.com",
    );
    expect(href).toMatch(/^\/calendar\/e\/new\?mail=/);
    expect(href).not.toMatch(/Dinner|example|Friday/);
    const key = new URL(href, "https://suite.example").searchParams.get("mail");
    expect(eventMail(key, "https://other.example/")).toBeUndefined();
    expect(eventMail("another", alice)).toBeUndefined();
    expect(eventMail(key, alice)).toEqual({
      name: "Dinner",
      description: line,
      message: "How about Friday?",
      guest: "bob@example.com",
    });
    const next = eventFromMail(alice, "Forward planning", line, "x".repeat(30000));
    const draft = eventMail(next.split("=")[1] ?? "", alice);
    expect(draft?.name).toBe("Forward planning");
    expect(draft?.message.length).toBeLessThanOrEqual(MAX_DESCRIPTION - line.length - 2);
    expect(draft?.guest).toBe("");
    expect(eventMail(key, alice)).toBeUndefined();
  });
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
