// AUTHORED-BY GPT-6.3 Astra
import { createRequire } from "node:module";
import type { DataFactory } from "@rdfjs/types";
import { expect, it, vi } from "vitest";
import {
  type Briefing,
  briefingGraph,
  type HostingContact,
  openBriefing,
  parseBriefing,
  sendProposal,
} from "../src/hosting-brief.js";
import { hostingId } from "../src/hosting-protocol.js";
import { entities, RSVP_RESPONSE } from "../src/model.js";
import { event } from "./fixtures.js";

const factory: DataFactory = createRequire(import.meta.resolve("@jeswr/model-runtime"))(
  "n3",
).DataFactory;
const assignmentId = hostingId(),
  eventId = hostingId(),
  owner = event.organizer,
  helper = "https://friend.example/#webid";
const folder = `https://host.example/hosted/events/${eventId}/`;
const url = `${folder}index.ttl`;
const brief = `${folder}hosting/${assignmentId}/brief.ttl`,
  request = new URL("request.ttl", brief).href;
const turn = {
  actor: helper,
  recipient: owner,
  event: entities.Event.subject(url),
  assignmentId,
  requestId: hostingId(),
  baseVersion: hostingId(),
};
const eventData = {
  ...event,
  visibility: "invitees" as const,
  coHosts: [helper],
  teamVersion: hostingId(),
  onlineUrl: "https://private.example",
  image: "https://personal.example",
  hostUpdate: "Approved",
  updateAuthor: owner,
};
const info: Briefing = {
  turn,
  stage: "active",
  duties: ["edit", "notice"],
  name: event.name,
  startDate: event.startDate,
  modified: new Date("2027-01-01"),
  event: eventData,
  answers: [{ response: RSVP_RESPONSE.yes, name: "Finn", answerDay: new Date("2027-01-01") }],
};
const contact: HostingContact = {
  brief,
  request,
  eventUrl: url,
  owner,
  webId: helper,
  assignmentId,
};
async function room(data = info) {
  const graph = briefingGraph(brief, factory, data);
  let text = await entities.HostingAction.storeToTurtle(graph);
  let body = "",
    tag = '"empty"';
  const puts: string[] = [];
  const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
    const address = String(input);
    expect([brief, request]).toContain(address);
    const headers = { "content-type": "text/turtle", etag: address === brief ? '"brief"' : tag };
    if (init?.method === "PUT") {
      expect(address).toBe(request);
      expect(new Headers(init.headers).get("if-match")).toBe(tag);
      puts.push(address);
      tag = '"sent"';
      body = String(init.body);
      throw new TypeError("lost response");
    }
    return new Response(address === brief ? text : body, { headers });
  });
  return {
    graph,
    text,
    fetch,
    puts,
    replace: async (message: string) => {
      tag = '"changed"';
      body = await entities.HostingAction.serialize(request, {
        ...turn,
        operation: "notice",
        actionText: message,
      });
    },
    change: async (data: Briefing) => {
      text = await entities.HostingAction.storeToTurtle(briefingGraph(brief, factory, data));
    },
  };
}
it("offers only first start, title, identities and duties, never active briefing data", async () => {
  const { graph, text } = await room({ ...info, stage: "offered" });
  const offer = parseBriefing(contact, factory, graph);
  expect(offer).toEqual({ ...info, stage: "offered", event: undefined, answers: [] });
  for (const privateText of [
    "Finn",
    "Approved",
    "private.example",
    "personal.example",
    "SharedAnswer",
    "schema:Event",
    "teamVersion",
  ])
    expect(text).not.toContain(privateText);
});
it("projects an active briefing with no link, image, roster, status update or private reply details", async () => {
  const { graph, text } = await room();
  const parsed = parseBriefing(contact, factory, graph);
  expect(parsed.answers).toEqual(info.answers);
  expect(parsed.event?.name).toBe(event.name);
  for (const secret of [
    "private.example",
    "personal.example",
    "teamVersion",
    "Approved",
    "coHost",
    "rsvpDeadline",
    "guestKey",
  ])
    expect(text).not.toContain(secret);
  for (const key of ["owner", "webId", "eventUrl", "assignmentId", "brief", "request"]) {
    expect(
      () =>
        parseBriefing(
          { ...contact, [key]: `${contact[key as keyof HostingContact]}wrong` },
          factory,
          graph,
        ),
      key,
    ).toThrow();
  }
});
it("refreshes both exact files, verifies a lost response and never replaces a pending suggestion without confirmation", async () => {
  const { fetch, puts } = await room();
  const open = () => openBriefing(fetch, contact, factory);
  const view = await open();
  const proposal = {
    operation: "edit",
    detailField: "description",
    actionText: "Your <b>words</b>",
  } as const;
  await sendProposal(fetch, view, factory, proposal);
  const waiting = await open();
  expect(waiting.request).toMatchObject({ ...turn, ...proposal });
  expect(waiting.waiting).toBe(true);
  await expect(sendProposal(fetch, waiting, factory, proposal)).rejects.toThrow();
  await expect(sendProposal(fetch, waiting, factory, { operation: "leave" })).rejects.toThrow();
  expect(puts).toEqual([request]);
  await sendProposal(fetch, waiting, factory, { operation: "leave" }, true);
  expect((await open()).request?.operation).toBe("leave");
  expect(puts).toEqual([request, request]);
});
it("keeps the competing request on a conflict and handles a step down across activation", async () => {
  const { fetch, replace, puts, change } = await room({ ...info, stage: "offered" });
  const view = await openBriefing(fetch, contact, factory);
  await change({ ...info, turn: { ...turn, baseVersion: hostingId(), requestId: hostingId() } });
  await expect(sendProposal(fetch, view, factory, { operation: "accept" })).rejects.toThrow(
    /changed/,
  );
  await sendProposal(fetch, view, factory, { operation: "decline" });
  const newer = await openBriefing(fetch, contact, factory);
  await replace("Other tab");
  await expect(sendProposal(fetch, newer, factory, { operation: "leave" }, true)).rejects.toThrow(
    /changed/,
  );
  expect(puts).toEqual([request]);
  expect((await openBriefing(fetch, contact, factory)).request).toMatchObject({
    actionText: "Other tab",
  });
});

it("rejects a truncated but otherwise valid briefing, a partial request or a redirect before a send", async () => {
  const { fetch, text, puts } = await room();
  const bytes = new TextEncoder().encode(text).length;
  for (const [url, header, value] of [
    [brief, "content-length", String(bytes + 1)],
    [brief, "content-length", String(bytes - 1)],
    [request, "content-length", "100"],
    [request, "content-range", "bytes 0-0/10"],
    [brief, "content-location", "https://other.example/offer"],
  ] as const) {
    const changed: typeof globalThis.fetch = async (input, init) => {
      const result = await fetch(input, init);
      if (input === url) result.headers.set(header, value);
      return result;
    };
    await expect(openBriefing(changed, contact, factory)).rejects.toThrow();
  }
  expect(puts).toEqual([]);
});
it("measures the decoded briefing, respecting exact byte lengths and encoded transfer sizes", async () => {
  const { fetch, text } = await room();
  for (const encoding of [false, true]) {
    const measured: typeof globalThis.fetch = async (input, init) => {
      const response = await fetch(input, init);
      if (input === brief) {
        response.headers.set(
          "content-length",
          encoding ? "95" : String(new TextEncoder().encode(text).length),
        );
        if (encoding) response.headers.set("content-encoding", "gzip");
        response.headers.set("content-location", brief);
      }
      return response;
    };
    expect((await openBriefing(measured, contact, factory)).stage).toBe("active");
  }
});
