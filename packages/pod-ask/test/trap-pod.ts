// AUTHORED-BY Claude Opus 5.6
/** The invented pod of pod.ts with things in it that are easy to mix up. */
import type { PodItem } from "../src/index.js";
import { make, pod } from "./pod.js";

const daily = Array.from({ length: 10 }, (_, week) => {
  const day = new Date(Date.UTC(2026, 11, 16 + week * 7, 9, 30));
  return {
    start: day.toISOString(),
    end: new Date(day.getTime() + 15 * 60_000).toISOString(),
  };
});

export const trapPod: readonly PodItem[] = [
  ...pod,
  make("contact", "April Reed", {
    also: { email: "april.reed@example.org", phone: "+12025550140", birthday: "1996-02-29" },
  }),
  make("contact", "Ann Marsh", { also: { email: "ann.marsh@example.org" } }),
  make("contact", "Bram Kerst", { also: { email: "bram.kerst@example.org" } }),
  make("email", "Proofs are ready", {
    from: "Bram Kerst",
    date: "2026-12-21T10:00:00Z",
    text: "The proofs are ready to look at.",
  }),
  make("email", "Invoice for the poster", {
    from: "Bram Kerst",
    date: "2026-12-23T08:00:00Z",
    text: "Here is the invoice for printing.",
    also: { status: "unread" },
  }),
  make("email", "Re: Proofs are ready", {
    from: "Alice Moreau",
    people: ["Bram Kerst"],
    date: "2026-12-22T10:00:00Z",
    text: "They look lovely, please print them.",
  }),
  make("email", "Half a thought", { also: { status: "draft" }, text: "About the hedge" }),
  make("chat", "April Reed", {
    group: "April Reed",
    from: "April Reed",
    people: ["April Reed"],
    date: "2026-12-19T10:00:00Z",
    text: "I can bring the tent on Sunday.",
  }),
  make("event", "Holiday", { start: "2027-02-15", end: "2027-02-19" }),
  make("event", "Stand-up", {
    start: "2026-12-16T09:30:00Z",
    end: "2026-12-16T09:45:00Z",
    occurrences: daily,
    repeats: { from: "2026-09-24", to: "2027-02-24" },
  }),
  make("booking", "Night train to Inverness", {
    start: "2027-03-05T23:30:00Z",
    end: "2027-03-06T05:30:00Z",
    also: { type: "train", from: "London Euston", to: "Inverness" },
  }),
  make("task", "Book the hotel", { done: true, date: "2025-11-02T10:00:00Z" }),
  make("task", "Book the hotel", { done: false, due: "2027-01-05" }),
  make("task", "Print the open day poster", { done: false, due: "2026-12-28", group: "Open day" }),
  make("task", "Hang the open day bunting", { done: false, due: "2027-01-01", group: "Open day" }),
  make("task", "Renew travel insurance", {
    done: false,
    due: "2027-01-04",
    text: "The day it runs out is the day we leave.",
  }),
  make("task", "Tidy the photo folder", { done: false, also: { priority: "low" } }),
  make("task", "Test the sync service", {
    done: true,
    date: "2026-12-21T10:00:00Z",
    also: { "assigned to": "Bob Meadow", priority: "high" },
  }),
];
