// AUTHORED-BY GPT-6.3 Astra
import { createRequire } from "node:module";
import { parseRdf } from "@jeswr/fetch-rdf";
import type { DataFactory } from "@rdfjs/types";
import { expect, it } from "vitest";
import {
  type Decision,
  type HostingLog,
  historyGraph,
  logGraph,
  parseHistory,
  parseLog,
} from "../src/hosting-log.js";
import { hostingId } from "../src/hosting-protocol.js";
import { entities } from "../src/model.js";
import { event } from "./fixtures.js";

const factory: DataFactory = createRequire(import.meta.resolve("@jeswr/model-runtime"))(
  "n3",
).DataFactory;
const url = `https://host.example/hosted/events/${hostingId()}/index.ttl`;
const log = new URL("hosting/owner.ttl", url).href;
const owner = event.organizer,
  helper = "https://friend.example/#webid",
  guest = "https://guest.example/#me";
const assignmentId = hostingId(),
  requestId = hostingId();
const decision: Decision = {
  id: requestId,
  actor: helper,
  operation: "edit",
  assignmentId,
  created: event.created,
  outcome: "applied",
  before: { detailField: "name", actionText: event.name },
  after: { detailField: "name", actionText: "Supper for friends" },
};
const data: HostingLog = {
  revision: hostingId(),
  event: { ...event, visibility: "invitees", teamVersion: hostingId(), coHosts: [helper] },
  eventEtag: '"event-2"',
  model: "wac",
  controls: [{ url, control: `${url}.acl` }],
  guests: [
    {
      id: hostingId(),
      etag: '"guest"',
      data: { event: `${url}#it`, webId: guest, invitedAt: event.created, displayName: "Finn" },
    },
  ],
  assignments: [
    {
      id: assignmentId,
      webId: helper,
      requestId: hostingId(),
      stage: "active",
      duties: ["edit", "notice"],
      last: { operation: "guest", stage: "reviewed", requestId: hostingId() },
    },
  ],
  history: [decision],
  archives: [hostingId()],
  pending: {
    decision: {
      ...decision,
      id: hostingId(),
      operation: "guest",
      after: { suggestedGuest: "https://new.example/#me" },
    },
    phase: "applying",
    next: { ...event, visibility: "invitees", teamVersion: hostingId(), coHosts: [helper] },
    guest: {
      id: hostingId(),
      data: { event: `${url}#it`, webId: "https://new.example/#me", invitedAt: event.modified },
    },
    writes: [
      { method: "PUT", target: url, url: `${url}.acl`, ifMatch: '"pin"', grant: "viewer" },
      { method: "PUT", target: url, url, ifMatch: null },
    ],
    replies: [],
  },
};
it("round trips a private snapshot, open assignment, earlier result, precise guest and unfinished policy versions", async () => {
  const graph = logGraph(log, url, factory, data);
  const body = await entities.HostingAction.storeToTurtle(graph);
  const read = parseLog(
    log,
    url,
    owner,
    factory,
    await parseRdf(body, "text/turtle", { baseIRI: log }),
  );
  expect(read).toEqual(data);
  expect(body).toContain("schema:InviteAction");
  expect(body).toContain("ev:HostingAction");
  expect(body).toContain("Supper for friends");
  expect(body).toContain("Lantern supper");
  expect(read.pending?.writes[0]?.ifMatch).toBe('"pin"');
});
it("keeps an archive of completed decisions separate from any current authority", () => {
  const archive = new URL(`history-${hostingId()}.ttl`, log).href;
  const graph = historyGraph(archive, url, owner, factory, [decision]);
  expect(parseHistory(archive, url, owner, factory, graph)).toEqual([decision]);
  expect(() => parseLog(archive, url, owner, factory, graph)).toThrow();
  expect(() => parseHistory(archive, url, guest, factory, graph)).toThrow();
});
it("refuses ambiguous or foreign logs, delegated organisers, extra subjects and forged identity", async () => {
  const graph = logGraph(log, url, factory, data);
  expect(() => parseLog(log, url, guest, factory, graph)).toThrow();
  expect(() => parseLog(log, `${url}/other`, owner, factory, graph)).toThrow();
  const body = await entities.HostingAction.storeToTurtle(graph);
  for (const foreign of [
    await entities.HostingAction.serialize(log, { actor: guest }),
    await entities.HostingAction.serialize(url, { operation: "offer" }),
  ]) {
    const dataset = await parseRdf(body + foreign, "text/turtle", { baseIRI: log });
    expect(() => parseLog(log, url, owner, factory, dataset)).toThrow();
  }
  const first = data.guests[0];
  if (!first) throw new Error("fixture");
  for (const patch of [
    { assignments: [...data.assignments, ...data.assignments] },
    { guests: [...data.guests, ...data.guests] },
    { event: { ...data.event, organizer: guest } },
    { eventEtag: 'W/"old"' },
    { event: { ...data.event, coHosts: [guest] } },
    { guests: [{ ...first, data: { ...first.data, webId: helper } }] },
  ]) {
    expect(() =>
      parseLog(log, url, owner, factory, logGraph(log, url, factory, { ...data, ...patch })),
    ).toThrow();
  }
});
