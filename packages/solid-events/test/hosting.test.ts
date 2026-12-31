// AUTHORED-BY GPT-6.3 Astra
import { expect, it, vi } from "vitest";
import { createHostingRepository } from "../src/hosting.js";
import { hostingContact, openBriefing, sendProposal } from "../src/hosting-brief.js";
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
import { event } from "./fixtures.js";

vi.mock(import("../src/hosting-access.js"), async (original) => ({
  ...(await original()),
  createHostingAccess: (...args) => createHostingAccess(...args),
}));

async function setup() {
  const pod = makePod(),
    repo = createHostingRepository(pod.options);
  const { id } = pod;
  const draft = await repo.create(
    {
      ...event,
      description: "Private text",
      image: "https://other.example/never",
      onlineUrl: "https://old.example/",
      coHosts: [helper],
    },
    id,
  );
  async function publish() {
    const card = await repo.change(draft, { operation: "guest", suggestedGuest: guest });
    return repo.change(card, { operation: "publish" });
  }
  async function offer() {
    const card = await repo.change(await publish(), {
      operation: "offer",
      webId: helper,
      duties: ["edit", "guest", "notice", "cancel"],
    });
    const a = card.log.assignments[0];
    if (!a) throw Error("No offer");
    const contact = hostingContact(
      { owner, storageRoot: root, eventId: id, eventUrl: card.url, assignmentId: a.id },
      helper,
    );
    const open = () => openBriefing(pod.options.fetch, contact, factory);
    const send = async (proposal: Parameters<typeof sendProposal>[3]) =>
      sendProposal(pod.options.fetch, await open(), factory, proposal);
    const review = async () => {
      const r = await repo.preview(await repo.open(card.url), a.id);
      if (!r) throw Error("No review");
      return r;
    };
    return { card, a, contact, open, send, review };
  }
  async function active() {
    const context = await offer();
    await context.send({ operation: "accept" });
    const card = await repo.decide(await context.review(), { approve: true });
    return { ...context, card };
  }
  return { ...pod, repo, draft, publish, offer, active };
}
it("copies only reviewable details into a fresh private draft and publishes after choosing a named guest", async () => {
  const { repo, draft, guests, publish, registrations, paths, files } = await setup();
  expect(draft.url).toBe(paths.eventUrl);
  expect(draft.log.event).toMatchObject({
    name: event.name,
    organizer: owner,
    publication: "draft",
    visibility: "invitees",
    guestListVisible: false,
  });
  expect(
    draft.log.event.onlineUrl ?? draft.log.event.image ?? draft.log.event.coHosts,
  ).toBeUndefined();
  expect(draft.log.guests).toEqual([]);
  expect([...guests]).toEqual([]);
  expect(registrations).toEqual([paths.eventUrl]);
  expect((await repo.list()).events).toEqual([draft]);
  await expect(repo.change(draft, { operation: "publish" })).rejects.toThrow();
  const card = await publish();
  expect(card.log.event.publication).toBe("published");
  expect([...guests]).toEqual([[guest, "commenter"]]);
  expect(files.get(paths.eventUrl)?.text).not.toContain(guest);
  for (const webId of [owner, guest, "riley@example.com"]) {
    await expect(
      repo.change(card, { operation: "offer", webId, duties: ["edit"] }),
    ).rejects.toThrow();
  }
  await expect(
    repo.change(draft, { operation: "guest", suggestedGuest: second }),
  ).rejects.toThrow();
});
it("invites with a minimal offer, requires host activation, verifies the team and reissues one turn", async () => {
  const { repo, offer, files, paths, assignments } = await setup();
  const { card, contact, a, send, open, review } = await offer();
  expect(assignments.get(a.id)).toBe(helper);
  expect(card.log.event.coHosts).toBeUndefined();
  expect(files.get(contact.brief)?.text).not.toContain("Private text");
  expect(files.get(contact.brief)?.text).not.toContain(guest);
  expect((await open()).stage).toBe("offered");
  expect(await repo.preview(card, a.id)).toBeUndefined();
  const submitted = await send({ operation: "accept" });
  expect(submitted.waiting).toBe(true);
  const stored = files.get(contact.request);
  const proposal = await review();
  expect(proposal.after.actionText).toBe("Co-host");
  const confirmed = await repo.decide(proposal, { approve: true });
  expect(confirmed.log.event.coHosts).toEqual([helper]);
  expect(confirmed.log.event.teamVersion).not.toBe(card.log.event.teamVersion);
  expect(files.get(paths.eventUrl)?.text).toContain(helper);
  expect(files.get(contact.request)).toEqual(stored);
  const view = await open();
  expect(view.event?.description).toBe("Private text");
  expect(view.last).toMatchObject({ stage: "applied", operation: "accept" });
  expect(view.turn.requestId).not.toBe(a.requestId);
  expect(view.waiting).toBe(false);
  expect(await repo.preview(confirmed, a.id)).toBeUndefined();
});
it("reviews old and new values, rejects with no invitation write and applies only the approved detail", async () => {
  const { repo, active, files, paths } = await setup();
  const { card, send, review, open } = await active();
  await send({ operation: "edit", detailField: "name", actionText: "Secret picnic" });
  const edit = await review();
  expect(edit.before.actionText).toBe(event.name);
  expect(edit.after.actionText).toBe("Secret picnic");
  const first = files.get(paths.eventUrl);
  const declined = await repo.decide(edit, { approve: false });
  expect(declined.log.event).toEqual(card.log.event);
  expect(declined.log.revision).not.toBe(card.log.revision);
  expect(files.get(paths.eventUrl)).toEqual(first);
  expect((await open()).last?.stage).toBe("rejected");
  await send({ operation: "edit", detailField: "location", actionText: "North lawn" });
  const saved = await repo.decide(await review(), { approve: true });
  expect(saved.log.event).toMatchObject({
    location: "North lawn",
    name: event.name,
    coHosts: [helper],
  });
  expect(saved.log.history.at(-1)).toMatchObject({
    actor: helper,
    operation: "edit",
    after: { actionText: "North lawn" },
    outcome: "applied",
  });
  expect((await open()).last?.stage).toBe("applied");
});
it("requires an independent WebID and explicit grants, hides the result and never sends to a suggested guest", async () => {
  const { repo, active, guests, changes, files } = await setup();
  const { send, review, open, contact } = await active();
  await send({ operation: "guest", suggestedGuest: second });
  const suggested = await review();
  const start = changes.length;
  for (const confirm of [{}, { webId: guest, grants: true }, { webId: second, grants: false }]) {
    await expect(repo.decide(suggested, { approve: true, ...confirm })).rejects.toThrow();
  }
  expect(changes.length).toBe(start);
  const added = await repo.decide(suggested, { approve: true, webId: second, grants: true });
  expect([...guests]).toEqual([
    [guest, "commenter"],
    [second, "commenter"],
  ]);
  expect(added.log.guests).toHaveLength(2);
  expect((await open()).last?.stage).toBe("reviewed");
  expect(files.get(contact.brief)?.text).not.toContain(second);
  await send({ operation: "guest", suggestedGuest: guest });
  await repo.decide(await review(), { approve: false });
  expect((await open()).last?.stage).toBe("reviewed");
});
it("blocks substituted, oversized, replayed and deleted requests while still allowing removal", async () => {
  const { repo, active, paths, files, put, retired } = await setup();
  const { card, send, review, contact, a } = await active();
  await send({ operation: "edit", detailField: "name", actionText: "A" });
  const edit = await review(),
    original = files.get(contact.request)?.text ?? "";
  put(contact.request, original.replace('"A"', '"B"'));
  await expect(repo.decide(edit, { approve: true })).rejects.toThrow();
  expect(files.get(paths.eventUrl)?.text).not.toContain('"B"');
  put(contact.request, original);
  const done = await repo.decide(await review(), { approve: true });
  put(contact.request, original);
  expect(await repo.preview(done, a.id)).toBeUndefined();
  put(contact.request, " ".repeat(16500) + original);
  await expect(repo.preview(done, a.id)).rejects.toThrow();
  files.delete(contact.request);
  await expect(repo.preview(done, a.id)).rejects.toThrow();
  const removed = await repo.change(done, { operation: "remove", assignmentId: a.id });
  expect(removed.log.event.coHosts).toBeUndefined();
  expect(removed.log.event.teamVersion).not.toBe(card.log.event.teamVersion);
  expect(retired.has(a.id)).toBe(true);
});
it("allows one approval across devices and freezes guest records even without an event change", async () => {
  const { repo, active, paths, put, files, children } = await setup();
  const { send, review } = await active();
  await send({ operation: "notice", actionText: "Bring your boots" });
  const before = await review();
  const url = children(paths.invitees)[0] ?? "";
  put(url, files.get(url)?.text ?? "");
  await expect(repo.decide(before, { approve: true })).rejects.toThrow();
  expect(files.get(paths.eventUrl)?.text).not.toContain("boots");
  const other = await setup();
  const live = await other.active();
  await live.send({ operation: "notice", actionText: "Bring your boots" });
  const proposal = await live.review();
  const result = await Promise.allSettled(
    [other.repo, createHostingRepository(other.options)].map((r) =>
      r.decide(proposal, { approve: true }),
    ),
  );
  expect(result.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  const current = await other.repo.open(live.card.url);
  expect(current.log.event).toMatchObject({ hostUpdate: "Bring your boots", updateAuthor: helper });
  expect(current.log.history.filter((d) => d.operation === "notice")).toHaveLength(1);
});
it("retires rejected offers and decline, never activating the helper or reusing a path", async () => {
  for (const operation of ["decline", "accept"] as const) {
    const { repo, offer, retired } = await setup();
    const { send, a, review } = await offer();
    await send({ operation });
    const closed = await repo.decide(await review(), { approve: operation === "decline" });
    expect(closed.log.event.coHosts).toBeUndefined();
    expect(retired.has(a.id)).toBe(true);
    const again = await repo.change(closed, {
      operation: "offer",
      webId: helper,
      duties: ["edit"],
    });
    expect(again.log.assignments.find((v) => v.stage === "offered")?.id).not.toBe(a.id);
  }
});
it("asks again for cancellation, closes every reply grant and retires active and pending helpers", async () => {
  const { repo, active, guests, retired } = await setup();
  const { card, send, review } = await active();
  await repo.change(card, { operation: "offer", webId: second, duties: ["edit"] });
  await send({ operation: "cancel" });
  const proposal = await review();
  await expect(repo.decide(proposal, { approve: true })).rejects.toThrow();
  const cancelled = await repo.decide(proposal, { approve: true, cancel: true });
  expect(cancelled.log.event.eventStatus).toBe("https://schema.org/EventCancelled");
  expect([...guests]).toEqual([[guest, "viewer"]]);
  expect(retired.size).toBe(2);
  expect(cancelled.log.event.coHosts).toBeUndefined();
  await expect(repo.change(cancelled, { operation: "publish" })).rejects.toThrow();
});
it("withdraws named guests before removal, rotates consent and never restores former co-host rights on republish", async () => {
  const { repo, active, guests, retired, paths, changes } = await setup();
  const { card, a } = await active();
  const added = await repo.change(
    card,
    { operation: "guest", suggestedGuest: second },
    { webId: second, grants: true },
  );
  const removed = await repo.change(added, { operation: "drop", webId: guest });
  expect(removed.log.event.teamVersion).not.toBe(added.log.event.teamVersion);
  expect([...guests]).toEqual([[second, "commenter"]]);
  expect(
    changes.findIndex((w) => w.method === "DELETE" && w.url.startsWith(paths.invitees)),
  ).toBeGreaterThan(
    changes
      .map((w) => w.target === paths.eventUrl && !w.grant && w.url.endsWith(".acl"))
      .lastIndexOf(true),
  );
  const closed = await repo.change(removed, { operation: "withdraw" });
  expect(guests.size).toBe(0);
  expect(retired.has(a.id)).toBe(true);
  expect(closed.log.event.publication).toBe("draft");
  const again = await repo.change(closed, { operation: "publish" });
  expect(again.log.event.coHosts).toBeUndefined();
  expect([...guests]).toEqual([[second, "commenter"]]);
});
it("recovers a partial grant by withdrawing access, never repeating the grant", async () => {
  const { repo, draft, hooks, guests, changes, paths, children, abandoned } = await setup();
  let lost = false;
  hooks.after = (w) => {
    if (w.grant === "viewer" && !lost) {
      lost = true;
      throw Error("lost");
    }
  };
  await expect(
    (async () => {
      const card = await repo.change(draft, { operation: "guest", suggestedGuest: guest });
      await repo.change(card, { operation: "publish" });
    })(),
  ).rejects.toThrow();
  const inspected = await repo.open(draft.url);
  const result = inspected.log.pending ? await repo.recover(inspected) : inspected;
  expect(result?.log.event.publication).toBe("draft");
  expect(result?.log.history.at(-1)?.outcome).toBe("stopped");
  expect(guests.size).toBe(0);
  expect(changes.filter((w) => w.grant === "viewer")).toHaveLength(1);
  expect(children(paths.invitees)).toHaveLength(1);
  expect(abandoned.some((w) => w.grant === "viewer")).toBe(true);
});
it("retains deletion authority through interruption, refuses unknown replies, never restores access", async () => {
  const { repo, active, put, paths, files, hooks, registrations } = await setup();
  const { card } = await active();
  await expect(repo.delete(card)).rejects.toThrow();
  const closed = await repo.change(card, { operation: "withdraw" });
  const stranger = `${paths.replies}foreign.ttl`;
  put(stranger, "Unknown");
  await expect(repo.delete(closed)).rejects.toThrow();
  expect(files.get(stranger)?.text).toBe("Unknown");
  files.delete(stranger);
  hooks.after = (w) => {
    if (w.method === "DELETE" && w.url === paths.eventUrl) throw Error("offline");
  };
  await expect(repo.delete(closed)).rejects.toThrow();
  const deleting = await repo.open(closed.url);
  expect(deleting.log.pending?.phase).toBe("deleting");
  expect((await repo.list()).events[0]?.log.pending?.phase).toBe("deleting");
  await expect(repo.recover(deleting)).resolves.toBeUndefined();
  expect(files.has(paths.log)).toBe(false);
  expect(registrations).toEqual([]);
});
it.each([
  "editor",
  "viewer",
] as const)("removal takes priority over a delayed %s offer grant and blocks the old URL after rejoining", async (grant) => {
  const pod = await setup(),
    { repo, hooks, retired, assignments, abandoned } = pod;
  const card = await pod.publish();
  const pause = pausePoint(),
    resume = pausePoint();
  hooks.before = async (w) => {
    if (w.grant === grant) {
      pause.resolve();
      await resume.promise;
    }
  };
  const offering = repo.change(card, { operation: "offer", webId: helper, duties: ["edit"] });
  await pause.promise;
  try {
    const current = await repo.open(card.url);
    const a = current.log.assignments[0];
    if (!a) throw Error("No assignment");
    expect(current.log.pending?.writes.some((w) => w.grant === grant)).toBe(true);
    const ended = await repo.change(current, { operation: "remove", assignmentId: a.id });
    expect(retired.has(a.id)).toBe(true);
    expect(abandoned.some((w) => w.grant === grant)).toBe(true);
    resume.resolve();
    await expect(offering).rejects.toThrow();
    expect(assignments.has(a.id)).toBe(false);
    const newer = await repo.change(ended, { operation: "offer", webId: helper, duties: ["edit"] });
    expect(newer.log.assignments.find((v) => v.stage === "offered")?.id).not.toBe(a.id);
  } finally {
    resume.resolve();
    await offering.catch(() => undefined);
  }
});
it.each([
  "viewer",
  "commenter",
] as const)("a late guest %s grant cannot land after interrupted publication is withdrawn", async (grant) => {
  const { repo, draft, hooks, guests, abandoned } = await setup();
  const card = await repo.change(draft, { operation: "guest", suggestedGuest: guest });
  let stopped = false;
  hooks.before = async (w) => {
    if (w.grant === grant && !stopped) {
      stopped = true;
      const updated = await repo.recover(await repo.open(card.url));
      expect(updated?.log.event.publication).toBe("draft");
    }
  };
  await expect(repo.change(card, { operation: "publish" })).rejects.toThrow();
  expect(stopped).toBe(true);
  expect(abandoned.some((w) => w.grant === grant)).toBe(true);
  expect(guests.size).toBe(0);
  expect((await repo.open(card.url)).log.pending).toBeUndefined();
});
it("honours a decline that arrived during activation without clearing the live file", async () => {
  const { repo, offer, hooks, paths, options } = await setup();
  const { open, send, review } = await offer();
  await send({ operation: "accept" });
  const waiting = await open();
  hooks.before = async (w) => {
    if (w.url === paths.eventUrl) {
      hooks.before = undefined;
      await sendProposal(options.fetch, waiting, factory, { operation: "decline" }, true);
    }
  };
  const card = await repo.decide(await review(), { approve: true });
  expect(card.log.event.coHosts).toEqual([helper]);
  const departure = await review();
  expect(departure.request.operation).toBe("decline");
  expect(departure.before.actionText).toBe("Co-host");
  await expect(repo.decide(departure, { approve: false })).rejects.toThrow();
  const ended = await repo.decide(departure, { approve: true });
  expect(ended.log.event.coHosts).toBeUndefined();
});
it("removal beats an undecided edit and preserves the first valid decision", async () => {
  const { repo, active } = await setup();
  const { card, a, send, review } = await active();
  await send({ operation: "edit", detailField: "name", actionText: "Superseded" });
  const shown = await review();
  const closed = await repo.change(card, { operation: "remove", assignmentId: a.id });
  await expect(repo.decide(shown, { approve: true })).rejects.toThrow();
  expect(closed.log.event.name).toBe(event.name);
  expect(closed.log.history.at(-1)?.operation).toBe("remove");
});
it("reconciles a recorded edit and still removes a co-host if briefing access changed before sync", async () => {
  const { repo, active, assignments } = await setup();
  const { a, send, review, card } = await active();
  await send({ operation: "edit", detailField: "name", actionText: "Accepted" });
  const proposal = await review();
  const pod = await repo.open(card.url);
  expect(pod.log.event.name).toBe(event.name);
  const action = repo.decide(proposal, { approve: true });
  await action;
  assignments.delete(a.id);
  const edited = await repo.open(card.url);
  await expect(
    repo.change(edited, { operation: "edit", detailField: "description", actionText: "Recorded" }),
  ).rejects.toThrow();
  const partial = await repo.open(card.url);
  expect(partial.log.pending?.phase).toBe("sync");
  const closed = await repo.change(partial, { operation: "remove", assignmentId: a.id });
  expect(closed.log.event.coHosts).toBeUndefined();
  expect(closed.log.event.description).toBe("Recorded");
  expect(closed.log.history.slice(-2).map((d) => d.operation)).toEqual(["edit", "remove"]);
});
it("requires a fresh explicit choice to repair a missing guest grant and refuses unexpected readers", async () => {
  const { repo, guests, publish } = await setup();
  const card = await publish();
  guests.delete(guest);
  expect(await repo.missingGuests(card)).toEqual([guest]);
  await expect(repo.change(card, { operation: "repair", webId: guest })).rejects.toThrow();
  await expect(
    repo.change(card, { operation: "offer", webId: helper, duties: ["edit"] }),
  ).rejects.toThrow();
  expect(guests.size).toBe(0);
  const fixed = await repo.change(
    card,
    { operation: "repair", webId: guest },
    { webId: guest, grants: true },
  );
  expect([...guests]).toEqual([[guest, "commenter"]]);
  expect(await repo.missingGuests(fixed)).toEqual([]);
  guests.set(second, "viewer");
  await expect(repo.missingGuests(fixed)).rejects.toThrow();
  await expect(
    repo.change(fixed, { operation: "repair", webId: guest }, { webId: guest, grants: true }),
  ).rejects.toThrow();
});
it("checks the exact model, control address, policy versions, event body and session before consuming the request", async () => {
  const { repo, active, hooks, changes, files, paths } = await setup();
  const { contact, send, review } = await active();
  await send({ operation: "notice", actionText: "See you there" });
  const shown = await review();
  const before = changes.length;
  for (const change of [
    { control: "https://elsewhere.example/policy" },
    { model: "acp" },
    { policyEtag: '"new"' },
  ]) {
    hooks.policy = (f) => {
      if (f.url === contact.request) Object.assign(f, change);
    };
    await expect(repo.decide(shown, { approve: true })).rejects.toThrow();
  }
  hooks.policy = undefined;
  const file = files.get(paths.eventUrl);
  if (!file) throw Error("No event");
  const body = file.text;
  file.text = body.replace("Lantern supper", "A new name");
  await expect(repo.decide(shown, { approve: true })).rejects.toThrow();
  file.text = body;
  hooks.session = () => {
    throw Error("Signed out");
  };
  await expect(repo.decide(shown, { approve: true })).rejects.toThrow("Signed out");
  expect(changes.length).toBe(before);
});
it.each([
  "brief",
  "event",
  "remove",
  "cancel",
  "guest",
  "drop",
] as const)("recovers a lost response and immediate outage at %s without duplicates or replay", async (step) => {
  const pod = await setup(),
    { repo, active, hooks, paths, guests, changes } = pod;
  const { card, a, contact } = await active();
  let tripped = false;
  hooks.after = (w) => {
    if (
      (step === "brief" && w.url === contact.brief) ||
      (step === "event" && w.url === paths.eventUrl) ||
      (step === "remove" && w.target === contact.brief) ||
      (step === "cancel" && w.target === paths.replies) ||
      (step === "guest" && w.grant === "viewer") ||
      (step === "drop" && w.method === "DELETE")
    ) {
      if (!tripped) {
        tripped = true;
        hooks.session = () => {
          throw Error("offline");
        };
        throw Error("lost response");
      }
    }
  };
  const before = changes.length;
  const operation =
    step === "brief" || step === "event"
      ? ({ operation: "edit", detailField: "name", actionText: "New evening" } as const)
      : step === "cancel"
        ? ({ operation: "cancel" } as const)
        : step === "remove"
          ? ({ operation: "remove", assignmentId: a.id } as const)
          : step === "guest"
            ? ({ operation: "guest", suggestedGuest: second } as const)
            : ({ operation: "drop", webId: guest } as const);
  await expect(
    repo.change(card, operation, { cancel: true, webId: second, grants: true }),
  ).rejects.toThrow();
  expect(tripped).toBe(true);
  hooks.session = undefined;
  const lost = await repo.open(card.url);
  expect(lost.log.pending).toBeDefined();
  const fixed = await repo.recover(lost);
  if (!fixed) throw Error("Lost event");
  expect(fixed.log.pending).toBeUndefined();
  expect(fixed.log.history.length).toBe(card.log.history.length + 1);
  if (step === "brief" || step === "event") expect(fixed.log.event.name).toBe("New evening");
  if (step === "cancel" || step === "remove") expect(fixed.log.event.coHosts).toBeUndefined();
  if (step === "cancel") expect(guests.get(guest)).toBe("viewer");
  if (step === "drop") expect(guests.size).toBe(0);
  if (step === "guest") {
    expect([...guests]).toEqual([[guest, "commenter"]]);
    expect(changes.slice(before).filter((w) => w.grant)).toHaveLength(1);
    expect(fixed.log.history.at(-1)?.outcome).toBe("stopped");
  }
});
function pausePoint() {
  let resolve = () => {};
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

it("Unintended guest or recipient · derive delivery only from a fresh confirmed selection, never a pending proposal or reply", async () => {
  const { repo, active, guests, files, put, paths } = await setup();
  const { card, send } = await active();
  await send({ operation: "guest", suggestedGuest: second });
  for (const selection of [[], [guest, guest], [helper], [guest, second], [owner]])
    await expect(repo.recipients(card, selection)).rejects.toThrow();
  const recipients = await repo.recipients(card, [guest]);
  expect(recipients.map((row) => row.webId)).toEqual([guest]);
  guests.set(guest, "viewer");
  await expect(repo.recipients(card, [guest])).rejects.toThrow();
  guests.set(guest, "commenter");
  const url = [...files.keys()].find((k) => k.startsWith(paths.invitees) && k.endsWith(".ttl"));
  if (!url) throw Error("Missing InviteAction");
  put(url, files.get(url)?.text);
  await expect(repo.recipients(card, [guest])).rejects.toThrow();
});
