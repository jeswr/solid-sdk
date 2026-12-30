// AUTHORED-BY GPT-6.3 Astra
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  checkedHostingRecord,
  entities,
  type HostingActionData,
  RSVP_RESPONSE,
  type SharedAnswerData,
} from "../src/index.js";
import { event, rsvp } from "./fixtures.js";

const url = "https://party.example/events/walk/";
const doc = `${url}index.ttl`;
const day = new Date("2027-02-08");
const helper = "https://helper.example/profile#me";

async function unchanged<T>(
  entity: {
    parseDocument(url: string, body: string): Promise<T | undefined>;
    serialize(url: string, data: T): Promise<string>;
  },
  file: string,
  path: string,
  details: Partial<T>,
) {
  const original = readFileSync(new URL(`fixtures/${file}-0.2.0.ttl`, import.meta.url), "utf8");
  const parsed = await entity.parseDocument(url + path, original);
  if (!parsed) throw new Error(`Could not read ${file}`);
  expect(parsed).toMatchObject(details);
  expect(await entity.serialize(url + path, parsed)).toBe(original);
}

describe("Event invitations 0.3.0", () => {
  it("preserves the exact 0.2.0 invitation, named guest and dated reply bytes", async () => {
    await unchanged(entities.Event, "event", "index.ttl", {
      name: "Garden walk",
      repeats: "FREQ=WEEKLY;COUNT=8",
      skippedDates: [new Date("2026-04-29")],
    });
    await unchanged(entities.Invitee, "invitee", "invitees/guest-one.ttl", {
      webId: rsvp.agent,
      event: `${doc}#it`,
    });
    await unchanged(entities.Rsvp, "reply", "rsvps/one.ttl", {
      comment: "Check the train",
      response: RSVP_RESPONSE.maybe,
      onDate: new Date("2026-05-06"),
    });
  });
  it("keeps one organiser, multiple active co-hosts, version and signed-off notice", async () => {
    const data = {
      ...event,
      visibility: "invitees" as const,
      coHosts: [helper, "https://second.example/#me"],
      teamVersion: "roster-1",
      hostUpdate: "Bring a blanket.",
      updateAuthor: helper,
    };
    expect(
      await entities.Event.parseDocument(doc, await entities.Event.serialize(doc, data)),
    ).toEqual(data);
  });
  it("keeps consent and the name chosen for this team separate from private fields", async () => {
    const data = {
      ...rsvp,
      displayName: "Private",
      sharedName: "Shared",
      sharedWithTeam: "roster-1",
    };
    expect(
      await entities.Rsvp.parseDocument(doc, await entities.Rsvp.serialize(doc, data)),
    ).toEqual(data);
  });
  it("round trips the action fields, including the five duties, dates and exact WebIDs", async () => {
    const data: HostingActionData = {
      actor: helper,
      recipient: event.organizer,
      event: `${doc}#it`,
      name: event.name,
      startDate: event.startDate,
      endDate: new Date(+event.startDate + 3600000),
      created: event.created,
      modified: event.modified,
      assignmentId: "one",
      requestId: "two",
      baseVersion: "three",
      stage: "offered",
      operation: "edit",
      allowedActions: ["cancel", "edit", "guest", "notice", "skip"],
      detailField: "location",
      actionText: "The park",
      suggestedGuest: rsvp.agent,
      actionDay: day,
    };
    const a = entities.HostingAction;
    expect(await a.parseDocument(doc, await a.serialize(doc, data))).toEqual(data);
    expect(a.parse(doc, a.build(doc, {}))).toEqual({});
    expect(checkedHostingRecord(a, doc, data)).toEqual(data);
    expect(
      checkedHostingRecord(a, doc, { allowedActions: ["1", "2", "3", "4", "5", "6"] }),
    ).toBeUndefined();
  });
  it("limits a shared row to name, answer and day using the existing RSVP codes", async () => {
    const data: SharedAnswerData = { name: "Guest", response: RSVP_RESPONSE.no, answerDay: day };
    const a = entities.SharedAnswer;
    expect(await a.parseDocument(doc, await a.serialize(doc, data))).toEqual(data);
    expect(a.parse(doc, a.build(doc, {}))).toEqual({});
    expect(checkedHostingRecord(a, doc, data)).toEqual(data);
    expect(
      checkedHostingRecord(a, doc, { response: "not-a-code" as SharedAnswerData["response"] }),
    ).toBeUndefined();
  });
});
