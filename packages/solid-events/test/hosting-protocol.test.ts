// AUTHORED-BY GPT-6.3 Astra
import { parseRdf } from "@jeswr/fetch-rdf";
import { describe, expect, it, vi } from "vitest";
import { getHostingFile, putHostingFile } from "../src/hosting-documents.js";
import {
  changeForReview,
  type Duty,
  hostedDetails,
  hostingId,
  requestFrom,
  requestRecord,
  validateHostedEvent,
  validateOffer,
  validHostingWebId,
} from "../src/hosting-protocol.js";
import { EVENT_STATUS, entities, type HostingActionData } from "../src/model.js";
import { event } from "./fixtures.js";

const id = "a".repeat(32);
const guest = "https://guest.example/profile#it";
const helper = "https://friend.example/card#me";
const now = new Date("2027-01-01");
const url = `https://host.example/hosted/events/${id}/index.ttl`;
const request = new URL(`hosting/${id}/request.ttl`, url).href;
const duties: Duty[] = ["cancel", "edit", "guest", "notice", "skip"];
const team = {
  ...event,
  visibility: "invitees" as const,
  teamVersion: hostingId(),
  coHosts: [helper],
  address: "Oak road",
  onlineUrl: "https://meeting.example/",
};
const turn = {
  actor: helper,
  recipient: team.organizer,
  event: entities.Event.subject(url),
  assignmentId: id,
  requestId: hostingId(),
  baseVersion: hostingId(),
};
const edit = { operation: "edit", detailField: "name", actionText: "Cookout" } as const;
const action = { ...turn, ...edit };
const file = (body: string, etag = '"one"', media = "text/turtle") =>
  new Response(body, { headers: { "content-type": media, etag } });
const build = (values: HostingActionData) => entities.HostingAction.build(request, values);

describe("closed co-host request", () => {
  it("requires exactly this assignment, both WebIDs including fragments and the event", () => {
    expect(requestFrom(request, build(action), turn)).toEqual(action);
    for (const change of [
      { actor: helper.replace("#me", "#they") },
      { recipient: guest },
      { event: url },
      { assignmentId: hostingId() },
      { baseVersion: undefined },
      { requestId: "../escape" },
    ])
      expect(() => requestFrom(request, build({ ...action, ...change }), turn)).toThrow();
    expect(requestFrom(request, entities.HostingAction.build(request, action), turn)).toEqual(
      action,
    );
  });
  it("rejects a request asserting public access, a link, another actor, extra fields or a second subject", async () => {
    for (const extra of [
      { stage: "approved" },
      { operation: "publish" },
      { actor: guest },
      { allowedActions: ["edit"] },
      { suggestedGuest: guest },
      { detailField: "onlineUrl" },
      { detailField: "organizer" },
      { operation: "cancel" },
      { actionDay: now },
    ])
      expect(() => requestFrom(request, build({ ...action, ...extra }), turn)).toThrow();
    const ttl = await entities.HostingAction.serialize(request, action);
    for (const body of [
      await entities.Event.serialize(request, { ...event, visibility: "link" }),
      await entities.Event.serialize(`${request}/other`, event),
      await entities.HostingAction.serialize(request, { actor: guest }),
      await entities.Invitee.serialize(request, { webId: guest, event: url, invitedAt: now }),
    ]) {
      const bad = await parseRdf(ttl + body, "text/turtle", { baseIRI: request });
      expect(() => requestFrom(request, bad, turn)).toThrow();
    }
  });
  it("refuses more than 16 KiB even when most bytes are comments, missing validators, media changes and redirects", async () => {
    const ttl = await entities.HostingAction.serialize(request, action);
    for (const response of [
      file(`${ttl}#${"A".repeat(16384)}`),
      file(ttl, 'W/"weak"'),
      file(ttl, ""),
      file(ttl, '"x"', "text/html"),
      new Response(null, { status: 302 }),
      Object.defineProperty(file(ttl), "url", { value: url }),
    ]) {
      await expect(getHostingFile(async () => response, request, "request")).rejects.toThrow();
    }
    const oversized = build({ ...action, actionText: "a".repeat(16385) });
    const send = vi.fn();
    await expect(putHostingFile(send, request, "request", oversized, '"ok"')).rejects.toThrow();
    await expect(putHostingFile(send, request, "request", build(action), "*")).rejects.toThrow();
    expect(send).not.toHaveBeenCalled();
  });
  it("uses no-store and checks the exact result of a lost conditional response or 412 without a second write", async () => {
    const graph = build(action);
    const ttl = await entities.HostingAction.storeToTurtle(graph);
    for (const confirmed of [true, false]) {
      const fetch = vi.fn<typeof globalThis.fetch>(async (target, init) => {
        expect(target).toBe(request);
        expect(init).toMatchObject({ cache: "no-store", redirect: "error" });
        if (init?.method === "PUT") {
          expect(new Headers(init.headers).get("if-match")).toBe('"old"');
          if (confirmed) throw new TypeError("Lost response");
          return new Response(null, { status: 412 });
        }
        return file(confirmed ? ttl : "", '"new"');
      });
      const saved = putHostingFile(fetch, request, "request", graph, '"old"');
      if (confirmed) await expect(saved).resolves.toBe('"new"');
      else await expect(saved).rejects.toThrow(/changed/i);
      expect(fetch).toHaveBeenCalledTimes(2);
    }
  });
  it("does not confuse an obsolete request with a new turn, and still honours departure", () => {
    for (const operation of ["leave", "decline"] as const) {
      const old = { ...turn, requestId: hostingId(), baseVersion: hostingId(), operation };
      expect(requestFrom(request, build(old), turn)).toEqual(old);
      expect(() => requestRecord(turn, { operation }, "active", duties)).not.toThrow();
    }
    expect(() => requestRecord(turn, edit, "offered", duties)).toThrow();
    expect(() => requestRecord(turn, { operation: "accept" }, "active", duties)).toThrow();
    expect(() =>
      requestRecord(turn, { operation: "guest", suggestedGuest: guest }, "active", ["edit"]),
    ).toThrow();
    expect(requestRecord(turn, { operation: "accept" }, "offered", duties)).toEqual({
      ...turn,
      operation: "accept",
    });
  });
});

describe("host-only changes", () => {
  it("validates exact HTTPS accounts and rules out self, guests and duplicate hosts", () => {
    for (const value of [
      "",
      "http://one.example/#me",
      "https://user@one.example/#me",
      "https://one.example/../card",
      "https://one.example/a%2fb",
      "https://one.example/a%252Fb",
      "https://one.example/card?bad",
      "https://one.example/./card",
      "https://one.example/a\\b",
      "https://one.example//card",
    ]) {
      expect(validHostingWebId(value), value).toBe(false);
    }
    expect(validHostingWebId(helper)).toBe(true);
    for (const [webId, allowed] of [
      [team.organizer, duties],
      [guest, duties],
      [helper, duties],
      ["https://other.example/#me", []],
      ["https://other.example/#me", ["edit", "edit"]],
    ] as const)
      expect(() => validateOffer(webId, allowed, team.organizer, [guest, helper])).toThrow();
    expect(
      validateOffer("https://other.example/#me", duties, team.organizer, [helper, guest]),
    ).toEqual(duties);
    expect(hostingId()).toMatch(/^[a-f0-9]{32}$/);
  });
  it("refuses public, inconsistent or transferred teams and never copies roles, grants or online links to a new draft", () => {
    for (const change of [
      { visibility: "link" as const },
      { guestListVisible: true },
      { organizer: guest },
      { coHosts: [helper, helper] },
      { coHosts: [team.organizer] },
      { teamVersion: undefined },
      { hostUpdate: "Get ready" },
      { updateAuthor: helper },
    ])
      expect(() => validateHostedEvent({ ...team, ...change }, team.organizer)).toThrow();
    const copy = hostedDetails(
      {
        ...team,
        description: "Go!",
        image: "https://test.example/img",
        hostUpdate: "old",
        updateAuthor: helper,
        eventStatus: EVENT_STATUS.cancelled,
      },
      guest,
      now,
    );
    expect(copy).toEqual({
      name: team.name,
      description: "Go!",
      address: "Oak road",
      startDate: team.startDate,
      organizer: guest,
      guestListVisible: false,
      publication: "draft",
      visibility: "invitees",
      eventStatus: EVENT_STATUS.scheduled,
      created: now,
      modified: now,
      teamVersion: expect.any(String),
    });
    expect(copy.teamVersion).not.toBe(team.teamVersion);
  });
  it("only replaces the reviewed detail, both times together, or one plain notice", () => {
    for (const field of ["name", "description", "location", "address"] as const) {
      const result = changeForReview(team, { ...edit, detailField: field }, helper, now);
      expect(result.next).toEqual({ ...team, [field]: "Cookout" });
      expect(result.before).toEqual({ detailField: field, actionText: team[field] ?? "" });
      expect(result.after).toEqual({ detailField: field, actionText: "Cookout" });
    }
    const times = {
      startDate: new Date("2027-02-04T11:00Z"),
      endDate: new Date("2027-02-04T14:00Z"),
    };
    expect(changeForReview(team, { operation: "edit", ...times }, helper, now).next).toEqual({
      ...team,
      ...times,
    });
    expect(
      changeForReview(
        team,
        { operation: "notice", actionText: "<strong>Bring boots</strong>" },
        helper,
        now,
      ).next,
    ).toEqual({ ...team, hostUpdate: "<strong>Bring boots</strong>", updateAuthor: helper });
    for (const bad of [
      { ...edit, actionText: " " },
      { operation: "edit", startDate: times.endDate, endDate: times.startDate },
      { operation: "edit", startDate: now, actionText: "bad" },
      { operation: "notice", actionText: " " },
      { operation: "guest", suggestedGuest: "javascript:x" },
      { ...edit, detailField: "repeats" },
    ])
      expect(() => changeForReview(team, bad, helper, now)).toThrow();
  });
  it("offers one future occurrence in the event's own zone and keeps the schedule", () => {
    const weekly = {
      ...team,
      repeats: "FREQ=WEEKLY;COUNT=3",
      timeZone: "Asia/Tokyo",
      skippedDates: [new Date("2027-02-09")],
    };
    const skip = { operation: "skip", actionDay: new Date("2027-02-16") };
    expect(changeForReview(weekly, skip, helper, now).next).toEqual({
      ...weekly,
      skippedDates: [...weekly.skippedDates, skip.actionDay],
    });
    for (const [e, p, date] of [
      [team, skip, now],
      [weekly, { ...skip, actionDay: weekly.skippedDates[0] }, now],
      [weekly, { ...skip, actionDay: new Date("2027-02-15") }, now],
      [weekly, skip, new Date("2027-02-20")],
      [{ ...weekly, repeats: "UNKNOWN" }, skip, now],
      [weekly, { operation: "edit", startDate: now }, now],
    ] as const)
      expect(() => changeForReview(e, p, helper, date)).toThrow();
  });
});
