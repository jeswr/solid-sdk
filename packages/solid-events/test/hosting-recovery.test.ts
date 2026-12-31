// AUTHORED-BY GPT-6.3 Astra
import { parseRdf } from "@jeswr/fetch-rdf";
import { expect, it, vi } from "vitest";
import { createHostingRepository } from "../src/hosting.js";
import { logGraph, parseLog } from "../src/hosting-log.js";
import { hostingId } from "../src/hosting-protocol.js";
import { entities } from "../src/model.js";
import { createHostingAccess, factory, guest, helper, makePod } from "./decision-pod.js";
import { event } from "./fixtures.js";

vi.mock(import("../src/hosting-access.js"), async (original) => ({
  ...(await original()),
  createHostingAccess: (...args) => createHostingAccess(...args),
}));

it.each([
  "reservation",
  "record",
  "invitation",
  "registered",
] as const)("keeps the draft ID and recovers creation after losing the %s confirmation", async (stop) => {
  const { options, access, files, paths, registrations, hooks, id } = makePod();
  const repo = createHostingRepository(options);
  const prepare = access.prepareEvent;
  access.prepareEvent = async (guard) => {
    if (files.has(paths.folder)) throw Error("Already reserved");
    const result = await prepare(guard);
    if (stop === "reservation") throw Error("offline");
    return result;
  };
  let tripped = false;
  hooks.after = (w) => {
    if (
      !tripped &&
      ((stop === "record" && w.url === paths.log) ||
        (stop === "invitation" && w.url === paths.eventUrl) ||
        (stop === "registered" && registrations.length))
    ) {
      tripped = true;
      hooks.session = () => {
        throw Error("offline");
      };
      throw Error("offline");
    }
  };
  await expect(repo.create(event, id)).rejects.toThrow();
  hooks.session = undefined;
  const copy = await repo.create(event, id);
  expect(copy.log.event.name).toBe(event.name);
  expect(copy.log.pending).toBeUndefined();
  expect(copy.log.history.filter((d) => d.operation === "create")).toHaveLength(1);
  expect(registrations).toEqual([copy.url]);
  const existing = files.get(copy.url);
  await expect(repo.create({ ...event, name: "Another event" }, id)).rejects.toThrow();
  expect(files.get(copy.url)).toEqual(existing);
});
it("archives only completed decisions and verifies the owner-only copy before trimming", async () => {
  const { options, put, paths, files, hooks, id } = makePod();
  const repo = createHostingRepository(options);
  const draft = await repo.create(event, id);
  const [first] = draft.log.history;
  if (!first) throw Error("No creation");
  draft.log.history = Array.from({ length: 16 }, (_, index) => ({
    ...first,
    id: hostingId(),
    after: { actionText: `change-${index}` },
  }));
  put(
    paths.log,
    await entities.HostingAction.storeToTurtle(
      logGraph(paths.log, paths.eventUrl, factory, draft.log),
    ),
  );
  const ready = await repo.open(draft.url);
  let archive = "";
  hooks.after = (w) => {
    if (w.url.startsWith(`${paths.hosting}history-`) && w.ifMatch) {
      archive = w.url;
      hooks.denied = w.url;
    }
  };
  await expect(repo.change(ready, { operation: "guest", suggestedGuest: guest })).rejects.toThrow();
  const partial = await repo.open(draft.url);
  expect(partial.log.history).toHaveLength(16);
  expect(files.get(archive)?.text).not.toContain(guest);
  hooks.denied = undefined;
  const finished = await repo.recover(partial);
  if (!finished) throw Error("Lost draft");
  expect(finished.log.history).toHaveLength(1);
  expect(finished.log.archives).toHaveLength(1);
  expect((await repo.history(finished)).map((d) => d.id)).toEqual(
    [...draft.log.history, ...finished.log.history].map((d) => d.id),
  );
  hooks.denied = archive;
  await expect(repo.history(finished)).rejects.toThrow();
});
it("reserves room to remove access and rejects an oversized draft before writing any log", async () => {
  const { options, changes, id, files, paths } = makePod();
  const repo = createHostingRepository(options);
  await expect(repo.create({ ...event, description: "A".repeat(530000) }, id)).rejects.toThrow();
  expect(changes).toHaveLength(0);
  expect(files.has(paths.log)).toBe(false);
});
it("does not derive a host grant from a forged guest record or a stale listing and keeps a broken card separate", async () => {
  const { options, changes, id, put, files, paths } = makePod();
  const repo = createHostingRepository(options);
  const card = await repo.create(event, id);
  const guestCard = await repo.change(card, { operation: "guest", suggestedGuest: guest });
  const known = [...files.keys()].find(
    (url) => url.endsWith(".ttl") && url.startsWith(paths.invitees),
  );
  if (!known) throw Error("No invitee");
  const original = files.get(known);
  const forged = `${paths.invitees}guest-${hostingId()}.ttl`;
  put(
    forged,
    await entities.Invitee.serialize(forged, {
      webId: helper,
      event: entities.Event.subject(card.url),
      invitedAt: new Date(),
    }),
  );
  const begin = changes.length;
  await expect(repo.change(guestCard, { operation: "publish" })).rejects.toThrow();
  files.delete(forged);
  files.delete(known);
  await expect(repo.change(guestCard, { operation: "publish" })).rejects.toThrow();
  put(known, original?.text.replace(guest, helper) ?? "");
  await expect(repo.change(guestCard, { operation: "publish" })).rejects.toThrow();
  files.delete(paths.log);
  expect(await repo.list()).toEqual({ events: [], unavailable: [card.url] });
  await expect(repo.open(card.url)).rejects.toThrow();
  expect(changes.length).toBe(begin);
});

it("reports the verified decision that just completed even if the server serialises earlier decisions last", async () => {
  const { options, paths, hooks, id, files } = makePod();
  const repo = createHostingRepository(options);
  const draft = await repo.create(event, id);
  hooks.after = async (write) => {
    if (write.url !== paths.log) return;
    const file = files.get(paths.log);
    if (!file) throw Error("Missing log");
    const graph = await parseRdf(file.text, "text/turtle", { baseIRI: paths.log });
    const log = parseLog(paths.log, paths.eventUrl, options.owner, factory, graph);
    if (log.pending) return;
    log.history.reverse();
    file.text = await entities.HostingAction.storeToTurtle(
      logGraph(paths.log, paths.eventUrl, factory, log),
    );
  };
  const added = await repo.change(draft, { operation: "guest", suggestedGuest: guest });
  expect(added.log.history.at(-1)).toMatchObject({ operation: "guest", outcome: "applied" });
  const published = await repo.change(added, { operation: "publish" });
  expect(published.log.history.at(-1)).toMatchObject({ operation: "publish", outcome: "applied" });
});
