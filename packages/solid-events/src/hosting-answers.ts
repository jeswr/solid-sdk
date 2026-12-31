// AUTHORED-BY GPT-6.3 Astra
/** A co-host sees at most three values volunteered in the same reply.
 * Select the current reply before looking at its permission to share. */
import { extractMediaType, parseRdf } from "@jeswr/fetch-rdf";
import { publicName } from "./guest-list.js";
import { validator } from "./hosting-documents.js";
import { writeBriefing } from "./hosting-effects.js";
import { ensure, hostingId, validHostingWebId, validId } from "./hosting-protocol.js";
import { check, type HostView, type OwnerStore, sameReviewed } from "./hosting-store.js";
import { type EventData, entities, type SharedAnswerData } from "./model.js";
import { dayKey, eventDates, repeatOf, repliesOn } from "./repeat.js";
import { readReplies } from "./repository.js";
import { type Reply, summariseRsvps } from "./summary.js";

export function sharedAnswers(
  replies: readonly Reply[],
  event: EventData & { url: string },
  now: Date,
) {
  const { teamVersion } = event;
  ensure(validId(teamVersion) && event.coHosts?.length);
  const answers: SharedAnswerData[] = [];
  function selected(day: string | undefined) {
    const applicable = repliesOn(replies, day);
    const { latest, unverified, invalid } = summariseRsvps(applicable, event, now);
    ensure(!invalid);
    for (const row of [...latest, ...unverified]) {
      if (!row.agent || !validHostingWebId(row.agent)) continue;
      // Tied or missing server times can't prove a newer permission. A
      // self-reported date or a file name must not overrule a private answer.
      const sameAuthority = (r: Reply) =>
        (r.verifiedAgent === r.agent) === (row.verifiedAgent === row.agent);
      ensure(
        !applicable.some(
          (r) =>
            r !== row &&
            r.agent === row.agent &&
            sameAuthority(r) &&
            (!r.receivedAt || !row.receivedAt || +r.receivedAt === +row.receivedAt) &&
            (r.sharedWithTeam !== row.sharedWithTeam ||
              r.sharedName !== row.sharedName ||
              r.response !== row.response),
        ),
      );
      if (row.sharedWithTeam !== teamVersion || day !== (row.onDate && dayKey(row.onDate)))
        continue;
      const name = publicName(row.sharedName);
      answers.push({
        response: row.response,
        ...(row.onDate && { answerDay: row.onDate }),
        ...(name && { name }),
      });
    }
  }
  selected(undefined);
  if (repeatOf(event)) {
    const days = new Set(replies.flatMap((r) => (r.onDate ? [dayKey(r.onDate)] : [])));
    if (days.size)
      for (const { day } of eventDates(event, { only: days, skipped: true })) selected(day);
  }
  // Keep arrival order and the relative age of replies private too.
  return answers.sort(
    (a, b) =>
      Number(a.answerDay ?? 0) - Number(b.answerDay ?? 0) ||
      String(a.response).localeCompare(String(b.response)) ||
      (a.name ?? "").localeCompare(b.name ?? ""),
  );
}

/** readReplies admits older documents and ignores unrelated subjects.
 * Before using an optional consent field require the full, closed projection
 * from one strong, private Turtle resource. A POST Slug can differ from the
 * actual server-assigned name. Neither name is ever dereferenced here. */
async function readPrivate(store: OwnerStore, input: RequestInfo | URL, init?: RequestInit) {
  const url = input instanceof Request ? input.url : String(input);
  const etag = await store.access.checkPrivate(url);
  const response = await store.fetch(input, init);
  const type = extractMediaType(response.headers.get("content-type"));
  check(
    response.status === 200 &&
      validator(response.headers.get("etag")) === etag &&
      type === "text/turtle" &&
      response.body,
  );
  const graph = await parseRdf(response.clone().body as ReadableStream<Uint8Array>, type, {
    baseIRI: url,
    maxBytes: 65536,
    maxQuads: 24,
  });
  const subject = [...graph][0]?.subject;
  check(subject?.termType === "NamedNode");
  const base = subject.value.split("#")[0] as string;
  check(
    base.startsWith(store.paths.replies) &&
      /^[\w~-][\w.~-]*$/.test(base.slice(store.paths.replies.length)) &&
      entities.Rsvp.subject(base) === subject.value,
  );
  const data = entities.Rsvp.parse(base, graph);
  check(data && entities.Rsvp.build(base, data).equals(graph));
  return response;
}

/** Ordinary guest reads accept documents with unrelated RDF. Before sharing
 * or deleting, require every file to be one complete private answer to this event.
 * On deletion the check is repeated against the exact conditional write. */
export async function privateReplies(
  store: OwnerStore,
  members: string[],
  expected?: string | null,
) {
  const replies: Reply[] = [];
  const read: typeof globalThis.fetch = async (input, init) => {
    const response = await readPrivate(store, input, init);
    if (expected !== undefined) check(response.headers.get("etag") === expected);
    return response;
  };
  for (let offset = 0; offset < members.length; offset += 200) {
    const page = await readReplies(read, store.url, { members, offset });
    ensure(
      !page.invalid && !page.missed && !page.listingLimited && page.total === members.length,
      "An unknown reply file needs checking.",
    );
    replies.push(...page.replies);
  }
  check(replies.length === members.length);
  return replies;
}

async function collect(store: OwnerStore, card: HostView) {
  const before = await store.snapshot(card);
  const members = await store.members(store.paths.replies);
  ensure(members.length <= 2000);
  const replies = await privateReplies(store, members);
  const answers = sharedAnswers(replies, { ...card.log.event, url: card.url }, store.now());
  check(sameReviewed(before, await store.snapshot(card)));
  check(sameReviewed(members, await store.members(store.paths.replies)));
  return { members, answers };
}

export async function refreshAnswers(store: OwnerStore, card: HostView, recover = false) {
  const { log } = card;
  const active = log.assignments.filter((a) => a.stage === "active");
  if (!recover) {
    ensure(!log.pending);
    if (!active.length) return { card, complete: true };
  }
  const fresh = recover ? undefined : await collect(store, card).catch(() => undefined);
  if (!recover) {
    log.pending = {
      phase: "sync",
      writes: [],
      replies: [],
      decision: {
        id: hostingId(),
        operation: "refresh",
        actor: store.owner,
        created: store.now(),
        before: {},
        after: {},
        outcome: "applied",
      },
    };
    await store.record(card);
  }
  check(log.pending?.decision.operation === "refresh");
  const clear = async () => {
    let failed = false;
    // Still clear all the others if one person's permissions cannot be checked.
    for (const a of active)
      try {
        await writeBriefing(store, card, a);
      } catch {
        failed = true;
      }
    ensure(!failed, "Some shared answers may still be visible. Finish clearing them.");
  };
  let complete = false;
  if (fresh) {
    try {
      for (const a of active) {
        await store.verifyEvent(log);
        store.verifyGuests(log, await store.rights(log));
        check(sameReviewed(fresh.members, await store.members(store.paths.replies)));
        await writeBriefing(store, card, a, fresh.answers);
      }
      check(sameReviewed(fresh.members, await store.members(store.paths.replies)));
      complete = true;
    } catch {
      store.session();
    }
  }
  if (!complete) await clear();
  delete log.pending;
  await store.record(card);
  return { card: await store.read(card), complete };
}
