// AUTHORED-BY GPT-6.3 Astra
import { expect, it, vi } from "vitest";
import { createHostingRepository } from "../src/hosting.js";
import { sharedAnswers } from "../src/hosting-answers.js";
import { hostingContact, openBriefing, sendProposal } from "../src/hosting-brief.js";
import { entities, RSVP_RESPONSE, type RsvpData } from "../src/model.js";
import { dayDate } from "../src/repeat.js";
import {
  createHostingAccess,
  factory,
  guest,
  helper,
  makePod,
  owner,
  root,
  second,
} from "./decision-pod.js";
import { event, rsvp } from "./fixtures.js";

vi.mock(import("../src/hosting-access.js"), async (original) => ({
  ...(await original()),
  createHostingAccess: (...args) => createHostingAccess(...args),
}));
const now = new Date("2026-12-20T19:23:10Z");
const teamVersion = "c".repeat(32),
  subject = entities.Event.subject(`${root}events/1/index.ttl`);
const reply = {
  ...rsvp,
  url: `${root}rsvps/first`,
  event: subject,
  agent: guest,
  displayName: "Private name",
  comment: "Email me at guest@example.org",
  guestKey: "never shared",
  additionalGuests: 5,
  sharedWithTeam: teamVersion,
  sharedName: "Fran",
  receivedAt: new Date("2026-11-18T12:00:00Z"),
};
const next = { ...reply, url: `${root}rsvps/second`, receivedAt: new Date("2026-11-18T12:01:00Z") };
const team = {
  ...event,
  coHosts: [helper],
  teamVersion,
  url: `${root}events/1/index.ttl`,
  visibility: "invitees" as const,
};
it("Helper seeks email or takes over a reply · only voluntary answers survive latest-per-scope selection", () => {
  const privateReply = { ...next, sharedWithTeam: undefined };
  expect(sharedAnswers([reply, privateReply], team, now)).toEqual([]);
  expect(sharedAnswers([{ ...reply, verifiedAgent: guest }, privateReply], team, now)).toEqual([
    { response: rsvp.response, name: "Fran" },
  ]);
  expect(
    sharedAnswers(
      [
        { ...privateReply, verifiedAgent: guest },
        { ...next, sharedName: "forged" },
      ],
      team,
      now,
    ),
  ).toEqual([]);
  expect(sharedAnswers([{ ...next, sharedWithTeam: "b".repeat(32) }, reply], team, now)).toEqual(
    [],
  );
  for (const name of [undefined, "", "a@b", "https://someone.example/", "www.host.test"]) {
    expect(sharedAnswers([{ ...reply, sharedName: name }], team, now)).toEqual([
      { response: rsvp.response },
    ]);
  }
  expect(
    sharedAnswers(
      [
        reply,
        { ...next, agent: second, response: RSVP_RESPONSE.no, sharedName: "  Éva   Green  " },
      ],
      team,
      now,
    ),
  ).toEqual([
    { response: RSVP_RESPONSE.no, name: "Éva Green" },
    { response: RSVP_RESPONSE.yes, name: "Fran" },
  ]);
});
it("answers keep the volunteered day and are suppressed by a later whole-series private answer", () => {
  const onDate = dayDate("2027-02-08");
  const series = { ...team, repeats: "FREQ=WEEKLY;COUNT=5", timeZone: "Europe/London" };
  expect(sharedAnswers([{ ...reply, onDate }], series, now)).toEqual([
    { response: rsvp.response, name: "Fran", answerDay: onDate },
  ]);
  expect(
    sharedAnswers(
      [
        { ...reply, onDate },
        { ...next, sharedWithTeam: undefined },
      ],
      series,
      now,
    ),
  ).toEqual([]);
  expect(
    sharedAnswers(
      [
        { ...reply, onDate },
        { ...next, onDate, sharedWithTeam: undefined },
      ],
      series,
      now,
    ),
  ).toEqual([]);
  expect(sharedAnswers([{ ...reply, onDate }], team, now)).toEqual([]);
});
it("unknown authors, unorderable private replacements and malformed times cannot disclose a name", () => {
  expect(() =>
    sharedAnswers(
      [reply, { ...next, receivedAt: reply.receivedAt, sharedWithTeam: undefined }],
      team,
      now,
    ),
  ).toThrow();
  expect(() =>
    sharedAnswers([reply, { ...next, receivedAt: new Date("2099-01-01") }], team, now),
  ).toThrow();
  expect(sharedAnswers([{ ...reply, agent: undefined }], team, now)).toEqual([]);
});
async function setup() {
  const pod = makePod(),
    repo = createHostingRepository(pod.options);
  const draft = await repo.create(event, pod.id);
  const named = await repo.change(draft, { operation: "guest", suggestedGuest: guest });
  const published = await repo.change(named, { operation: "publish" });
  async function add(card: typeof draft, webId: string) {
    const invitation = await repo.change(card, { operation: "offer", webId, duties: ["edit"] });
    const a = invitation.log.assignments.at(-1);
    if (!a) throw Error();
    const contact = hostingContact(
      { owner, storageRoot: root, eventId: pod.id, eventUrl: card.url, assignmentId: a.id },
      webId,
    );
    const read = () => openBriefing(pod.options.fetch, contact, factory);
    await sendProposal(pod.options.fetch, await read(), factory, { operation: "accept" });
    const review = await repo.preview(invitation, a.id);
    if (!review) throw Error("Expected a review");
    return { contact, a, read, card: await repo.decide(review, { approve: true }) };
  }
  const first = await add(published, helper);
  async function write(id: string, data: Partial<RsvpData> = {}) {
    const url = `${pod.paths.replies + id}.ttl`;
    const answer = {
      ...rsvp,
      event: entities.Event.subject(first.card.url),
      agent: guest,
      displayName: reply.displayName,
      comment: reply.comment,
      guestKey: reply.guestKey,
      additionalGuests: 5,
      sharedWithTeam: first.card.log.event.teamVersion,
      sharedName: "Fran",
      ...data,
    };
    pod.put(url, await entities.Rsvp.serialize(url, answer));
    return url;
  }
  return { ...pod, repo, add, first, write };
}
it("Membership changes, consent withdrawn or reply page missing · no private fields in the briefing, no accidental reshare", async () => {
  const { first, files, write, repo, paths, add } = await setup();
  const original = await first.read();
  const url = await write("one");
  const a = await repo.refresh(first.card);
  expect(a.complete).toBe(true);
  expect((await first.read()).turn).toEqual(original.turn);
  expect((await first.read()).answers).toEqual([{ name: "Fran", response: rsvp.response }]);
  const body = files.get(first.contact.brief)?.text;
  for (const secret of [
    reply.displayName,
    reply.comment,
    reply.guestKey,
    guest,
    url,
    paths.replies,
    "additionalGuests",
    rsvp.repliedAt.toISOString(),
    "repliedAt",
    "guestKey",
    "comment",
    "displayName",
  ])
    expect(body).not.toContain(secret);
  const other = await add(a.card, second);
  expect((await first.read()).answers).toEqual([]);
  expect(other.card.log.event.teamVersion).not.toBe(first.card.log.event.teamVersion);
  const b = await repo.refresh(other.card);
  expect((await other.read()).answers).toEqual([]);
  expect((await first.read()).answers).toEqual([]);
  const removed = await repo.change(b.card, { operation: "remove", assignmentId: other.a.id });
  await repo.refresh(removed);
  expect((await first.read()).answers).toEqual([]);
});
it("a private replacement takes effect on refresh and a removed guest cannot carry consent to a later team", async () => {
  const { first, write, repo } = await setup();
  await write("one");
  const shared = await repo.refresh(first.card);
  await write("two", {
    sharedWithTeam: undefined,
    sharedName: undefined,
    repliedAt: new Date("2026-11-19T12:00:00Z"),
  });
  expect((await first.read()).answers).toHaveLength(1);
  const { card } = await repo.refresh(shared.card);
  expect((await first.read()).answers).toEqual([]);
  const dropped = await repo.change(card, { operation: "drop", webId: guest });
  expect(dropped.log.event.teamVersion).not.toBe(card.log.event.teamVersion);
});
it("a missing page, unreadable reply or unexpected extra field clears all answer views without clearing a pending request", async () => {
  const { first, write, repo, paths, hooks, put, files, options } = await setup();
  const replyUrl = await write("one");
  let current = first.card;
  await sendProposal(options.fetch, await first.read(), factory, {
    operation: "edit",
    detailField: "name",
    actionText: "Supper",
  });
  for (const missing of [paths.replies, replyUrl]) {
    const shared = await repo.refresh(current);
    expect((await first.read()).answers).toHaveLength(1);
    hooks.denied = missing;
    const cleared = await repo.refresh(shared.card);
    delete hooks.denied;
    expect(cleared.complete).toBe(false);
    expect((await first.read()).answers).toEqual([]);
    expect((await first.read()).waiting).toBe(true);
    current = cleared.card;
  }
  const original = files.get(replyUrl)?.text;
  put(
    replyUrl,
    `${original}\n${await entities.HostingAction.serialize(replyUrl, { operation: "grant" })}`,
  );
  expect((await repo.refresh(current)).complete).toBe(false);
  expect((await first.read()).answers).toEqual([]);
});
it("a lost refresh response leaves the recorded step resumable, never reuses an old answer or postpones removal", async () => {
  const { first, write, repo, hooks } = await setup();
  await write("one");
  const shared = await repo.refresh(first.card);
  await write("two", { sharedWithTeam: undefined, repliedAt: new Date("2026-11-20T12:00:00Z") });
  hooks.before = (w) => {
    if (w.url === first.contact.brief) throw Error("unavailable");
  };
  await expect(repo.refresh(shared.card)).rejects.toThrow();
  delete hooks.before;
  const pending = await repo.open(first.card.url);
  expect(pending.log.pending?.decision.operation).toBe("refresh");
  const next = await repo.recover(pending);
  expect(next?.log.pending).toBeUndefined();
  expect((await first.read()).answers).toEqual([]);
});

it("Deletion interrupted or folder contains a foreign file · a valid answer cannot authorise deleting an unrelated graph in the same file", async () => {
  const { first, write, repo, put, files, paths } = await setup();
  const url = await write("one");
  const original = files.get(url)?.text;
  if (!original) throw Error("Missing reply");
  const unrelated = await entities.HostingAction.serialize(url, { operation: "private" });
  put(url, `${original}\n${unrelated}`);
  const draft = await repo.change(first.card, { operation: "withdraw" });
  await expect(repo.delete(draft)).rejects.toThrow();
  expect((await repo.open(draft.url)).log.pending).toBeUndefined();
  expect(files.get(url)?.text).toContain("private");
  expect(files.has(paths.log)).toBe(true);
  put(url, original);
  await repo.delete(draft);
  expect(files.has(paths.folder)).toBe(false);
});
it("protects an answer replaced with unrelated data before resuming a deletion", async () => {
  const { first, write, repo, put, files, hooks } = await setup();
  const url = await write("one");
  const original = files.get(url)?.text;
  if (!original) throw Error("Missing reply");
  const draft = await repo.change(first.card, { operation: "withdraw" });
  hooks.before = (write) => {
    if (write.method === "DELETE" && write.url === url) throw Error("offline");
  };
  await expect(repo.delete(draft)).rejects.toThrow();
  delete hooks.before;
  const stopped = await repo.open(draft.url);
  expect(stopped.log.pending?.phase).toBe("deleting");
  put(url, await entities.HostingAction.serialize(url, { operation: "unrelated" }));
  await expect(repo.recover(stopped)).rejects.toThrow();
  expect(files.get(url)?.text).toContain("unrelated");
  put(url, original);
  await repo.recover(stopped);
  expect(files.has(url)).toBe(false);
});
