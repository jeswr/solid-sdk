// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 4.8 (Fable unavailable) — re-review/upgrade candidate; see docs/MODEL-PROVENANCE.md
// AUTHORED-BY Claude Opus 5.5

import { Parser } from "n3";
import { describe, expect, it, vi } from "vitest";
import { serializeTurtle } from "./pod-data.js";
import {
  aggregatePollRsvps,
  buildPoll,
  POLL_CLASS,
  type Poll,
  parsePoll,
  type Rsvp,
  readPollAt,
  readRsvpResourceAt,
  respondToPoll,
  tallyRsvps,
  winningOption,
} from "./schedule.js";

const URL = "https://8.8.8.8/schedule/p1.ttl";
const ALICE = "https://8.8.8.8/profile/card#me";
const BOB = "https://8.8.4.4/profile/card#me";
const CAROL = "https://1.1.1.1/profile/card#me";
const OPT_A = "2026-07-01T18:00:00.000Z";
const OPT_B = "2026-07-02T18:00:00.000Z";

describe("buildPoll / parsePoll round-trip", () => {
  it("preserves name/description/organizer/options/invitees/rsvps and stamps schema:Event", () => {
    const poll: Poll = {
      name: "Team dinner",
      description: "Pick a night",
      organizer: ALICE,
      options: [OPT_A, OPT_B],
      invitees: [BOB, CAROL],
      rsvps: [
        { attendee: BOB, option: OPT_A, response: "yes" },
        { attendee: CAROL, option: OPT_B, response: "maybe" },
      ],
    };
    const ds = buildPoll(URL, poll);
    const round = parsePoll(URL, ds);
    expect(round?.name).toBe("Team dinner");
    expect(round?.description).toBe("Pick a night");
    expect(round?.organizer).toBe(ALICE);
    expect(round?.options.sort()).toEqual([OPT_A, OPT_B].sort());
    expect(round?.invitees.sort()).toEqual([BOB, CAROL].sort());
    expect(round?.rsvps).toEqual(
      expect.arrayContaining([
        { attendee: BOB, option: OPT_A, response: "yes" },
        { attendee: CAROL, option: OPT_B, response: "maybe" },
      ]),
    );
    const hasType = [...ds].some(
      (q) => q.predicate.value.endsWith("#type") && q.object.value === POLL_CLASS,
    );
    expect(hasType).toBe(true);
  });

  it("drops non-WebID organizer/invitees/attendees", () => {
    const ds = buildPoll(URL, {
      name: "x",
      organizer: "not a webid",
      options: [OPT_A],
      invitees: ["nope"],
      rsvps: [{ attendee: "nope", option: OPT_A, response: "yes" }],
    });
    const round = parsePoll(URL, ds);
    expect(round?.organizer).toBeUndefined();
    expect(round?.invitees).toEqual([]);
    expect(round?.rsvps).toEqual([]);
  });

  it("returns undefined for a non-poll document", () => {
    const ds = buildPoll(URL, { name: "x", options: [], invitees: [], rsvps: [] });
    expect(parsePoll("https://8.8.8.8/schedule/other.ttl", ds)).toBeUndefined();
  });
});

describe("tallyRsvps (pure)", () => {
  const rsvps: Rsvp[] = [
    { attendee: BOB, option: OPT_A, response: "yes" },
    { attendee: CAROL, option: OPT_A, response: "yes" },
    { attendee: BOB, option: OPT_B, response: "no" },
    { attendee: CAROL, option: OPT_B, response: "maybe" },
  ];

  it("counts yes/no/maybe per option, with empty options at zero", () => {
    const OPT_C = "2026-07-03T18:00:00.000Z";
    const t = tallyRsvps([OPT_A, OPT_B, OPT_C], rsvps);
    const a = t.find((x) => x.option === OPT_A);
    const b = t.find((x) => x.option === OPT_B);
    const c = t.find((x) => x.option === OPT_C);
    expect(a).toMatchObject({ yes: 2, no: 0, maybe: 0 });
    expect(b).toMatchObject({ yes: 0, no: 1, maybe: 1 });
    expect(c).toMatchObject({ yes: 0, no: 0, maybe: 0 });
  });

  it("counts a changed vote once (last response for an attendee+option wins)", () => {
    const changed: Rsvp[] = [
      { attendee: BOB, option: OPT_A, response: "no" },
      { attendee: BOB, option: OPT_A, response: "yes" }, // BOB changed their mind
    ];
    const t = tallyRsvps([OPT_A], changed);
    expect(t[0]).toMatchObject({ option: OPT_A, yes: 1, no: 0, maybe: 0 });
  });

  it("winningOption picks most-yes, breaking ties by fewest-no then time", () => {
    const t = tallyRsvps([OPT_A, OPT_B], rsvps);
    expect(winningOption(t)?.option).toBe(OPT_A); // 2 yes vs 0 yes
    expect(winningOption([])).toBeUndefined();
  });

  it("winningOption tiebreak: equal yes → fewest no, then earliest time", () => {
    // Both options have 1 yes; OPT_A also has 1 no, OPT_B has 0 no → OPT_B wins.
    const tie = tallyRsvps(
      [OPT_A, OPT_B],
      [
        { attendee: BOB, option: OPT_A, response: "yes" },
        { attendee: CAROL, option: OPT_A, response: "no" },
        { attendee: BOB, option: OPT_B, response: "yes" },
      ],
    );
    expect(winningOption(tie)?.option).toBe(OPT_B);

    // Equal yes AND equal no → earliest time wins (OPT_A < OPT_B).
    const tie2 = tallyRsvps(
      [OPT_A, OPT_B],
      [
        { attendee: BOB, option: OPT_A, response: "yes" },
        { attendee: CAROL, option: OPT_B, response: "yes" },
      ],
    );
    expect(winningOption(tie2)?.option).toBe(OPT_A);
  });
});

describe("readPollAt — validated read-only foreign poll fetch", () => {
  const POLL_URL = "https://1.1.1.1/schedule/p1.ttl";

  it("validates the URL and reads a foreign poll read-only", async () => {
    const ds = buildPoll(POLL_URL, {
      name: "Foreign poll",
      organizer: CAROL,
      options: [OPT_A],
      invitees: [BOB],
      rsvps: [],
    });
    const turtle = await serializeTurtle(ds);
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      // The read must force redirect:manual (token-leak guard).
      expect(init?.redirect).toBe("manual");
      if (String(input) === POLL_URL) {
        return new Response(turtle, { status: 200, headers: { "content-type": "text/turtle" } });
      }
      return new Response("nf", { status: 404 });
    }) as unknown as typeof fetch;
    const poll = await readPollAt(POLL_URL, fetchImpl);
    expect(poll?.name).toBe("Foreign poll");
  });

  it("refuses to fetch a poll URL on an unsafe host (SSRF guard)", async () => {
    const fetchImpl = vi.fn(
      async () => new Response("x", { status: 200 }),
    ) as unknown as typeof fetch;
    await expect(readPollAt("https://127.0.0.1/schedule/p.ttl", fetchImpl)).rejects.toMatchObject({
      name: "RdfFetchError",
    });
    await expect(readPollAt("http://1.1.1.1/p.ttl", fetchImpl)).rejects.toMatchObject({
      name: "RdfFetchError",
    }); // http is bad-scheme
    expect(fetchImpl).not.toHaveBeenCalled(); // never fetched
  });
});

describe("respondToPoll — same-pod write + notify organiser", () => {
  const POLL_URL = "https://1.1.1.1/schedule/p1.ttl";
  const ATTENDEE_POD = "https://8.8.4.4/";
  const ORG_DOC = "https://1.1.1.1/profile/card";
  const ORG_INBOX = "https://1.1.1.1/inbox/";

  it("writes the RSVP to the attendee's OWN pod and notifies the organiser", async () => {
    const calls: { url: string; method: string; body?: string }[] = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, method: init?.method ?? "GET", body: init?.body as string });
      if (url === ORG_DOC) {
        return new Response(
          `@prefix ldp: <http://www.w3.org/ns/ldp#> . <${CAROL}> ldp:inbox <${ORG_INBOX}> .`,
          { status: 200, headers: { "content-type": "text/turtle" } },
        );
      }
      return new Response(null, { status: 201 });
    }) as unknown as typeof fetch;

    const { responseUrl } = await respondToPoll(
      {
        pollUrl: POLL_URL,
        organizerWebId: CAROL,
        attendeeWebId: BOB,
        sessionWebId: BOB,
        podRoot: ATTENDEE_POD,
        option: OPT_A,
        response: "yes",
        pollName: "Team dinner",
      },
      fetchImpl,
    );

    // The RSVP resource was written in the ATTENDEE's own pod (never carol's).
    expect(responseUrl.startsWith("https://8.8.4.4/schedule-responses/")).toBe(true);
    const put = calls.find((c) => c.method === "PUT");
    expect(put?.url).toBe(responseUrl);
    // And it is a valid RsvpAction.
    const quads = new Parser().parse(put?.body as string);
    expect(
      quads.some(
        (q) =>
          q.predicate.value.endsWith("#type") && q.object.value === "https://schema.org/RsvpAction",
      ),
    ).toBe(true);

    // The organiser was notified via their (validated) inbox.
    const post = calls.find((c) => c.method === "POST");
    expect(post?.url).toBe(ORG_INBOX);
    // No write ever targeted the organiser's pod beyond the inbox POST.
    expect(calls.some((c) => c.method === "PUT" && c.url.startsWith("https://1.1.1.1/"))).toBe(
      false,
    );
  });

  it("re-voting overwrites in place (deterministic response URL per poll)", async () => {
    const fetchImpl = (async (input: RequestInfo | URL) => {
      if (String(input) === ORG_DOC) {
        return new Response(
          `@prefix ldp: <http://www.w3.org/ns/ldp#> . <${CAROL}> ldp:inbox <${ORG_INBOX}> .`,
          { status: 200, headers: { "content-type": "text/turtle" } },
        );
      }
      return new Response(null, { status: 201 });
    }) as unknown as typeof fetch;
    const base = {
      pollUrl: POLL_URL,
      organizerWebId: CAROL,
      attendeeWebId: BOB,
      sessionWebId: BOB,
      podRoot: ATTENDEE_POD,
      option: OPT_A,
      pollName: "x",
    };
    const a = await respondToPoll({ ...base, response: "yes" }, fetchImpl);
    const b = await respondToPoll({ ...base, response: "no" }, fetchImpl);
    expect(a.responseUrl).toBe(b.responseUrl); // same resource → overwrite, no orphans
  });
});

describe("aggregatePollRsvps — organiser-side loop closure", () => {
  const POLL_URL = "https://1.1.1.1/schedule/p1.ttl";
  const BOB_RESP = "https://8.8.4.4/schedule-responses/rsvp-x.ttl";

  function rsvpTtl(opts: {
    subject: string;
    object: string;
    attendee: string;
    option: string;
  }): string {
    return `
      @prefix schema: <https://schema.org/> .
      <${opts.subject}#it> a schema:RsvpAction ;
        schema:object <${opts.object}> ;
        schema:attendee <${opts.attendee}> ;
        schema:startDate "${opts.option}"^^<http://www.w3.org/2001/XMLSchema#dateTime> ;
        schema:rsvpResponse schema:RsvpResponseYes .`;
  }

  it("merges RSVPs from validated Offer-linked response resources", async () => {
    const respTtl = rsvpTtl({ subject: BOB_RESP, object: POLL_URL, attendee: BOB, option: OPT_A });
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(init?.redirect).toBe("manual"); // validated read-only
      if (String(input) === BOB_RESP) {
        return new Response(respTtl, { status: 200, headers: { "content-type": "text/turtle" } });
      }
      return new Response("nf", { status: 404 });
    }) as unknown as typeof fetch;

    const poll: Poll = {
      name: "p",
      options: [OPT_A],
      invitees: [BOB],
      rsvps: [],
      organizer: CAROL,
    };
    const merged = await aggregatePollRsvps(
      poll,
      POLL_URL,
      [{ actor: BOB, object: POLL_URL, content: BOB_RESP }],
      fetchImpl,
    );
    expect(merged).toEqual([{ attendee: BOB, option: OPT_A, response: "yes" }]);
  });

  it("anti-ballot-stuffing: drops a response whose attendee != the Offer sender", async () => {
    // Bob's Offer links a resource that claims CAROL voted — must be rejected.
    const spoof = rsvpTtl({ subject: BOB_RESP, object: POLL_URL, attendee: CAROL, option: OPT_A });
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input) === BOB_RESP) {
        return new Response(spoof, { status: 200, headers: { "content-type": "text/turtle" } });
      }
      return new Response("nf", { status: 404 });
    }) as unknown as typeof fetch;
    const poll: Poll = { name: "p", options: [OPT_A], invitees: [], rsvps: [], organizer: CAROL };
    const merged = await aggregatePollRsvps(
      poll,
      POLL_URL,
      [{ actor: BOB, object: POLL_URL, content: BOB_RESP }],
      fetchImpl,
    );
    expect(merged).toEqual([]); // CAROL-impersonation rejected
  });

  it("drops a response whose schema:object is a different poll", async () => {
    const wrongPoll = rsvpTtl({
      subject: BOB_RESP,
      object: "https://1.1.1.1/schedule/OTHER.ttl",
      attendee: BOB,
      option: OPT_A,
    });
    const fetchImpl = vi.fn(
      async () =>
        new Response(wrongPoll, { status: 200, headers: { "content-type": "text/turtle" } }),
    ) as unknown as typeof fetch;
    const poll: Poll = { name: "p", options: [OPT_A], invitees: [], rsvps: [], organizer: CAROL };
    const merged = await aggregatePollRsvps(
      poll,
      POLL_URL,
      [{ actor: BOB, object: POLL_URL, content: BOB_RESP }],
      fetchImpl,
    );
    expect(merged).toEqual([]);
  });

  it("anti-impersonation: drops an Offer whose content is not in the actor's pod", async () => {
    // Attacker (bob) POSTs an Offer claiming actor=CAROL but hosts the response
    // in bob's own pod. CAROL's profile advertises only 1.1.1.1 storage, so
    // the bob-hosted content does NOT belong to CAROL → rejected, never fetched.
    const requested: string[] = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      requested.push(url);
      if (url === "https://1.1.1.1/profile/card") {
        return new Response(
          `@prefix pim: <http://www.w3.org/ns/pim/space#> . <${CAROL}> pim:storage <https://1.1.1.1/> .`,
          { status: 200, headers: { "content-type": "text/turtle" } },
        );
      }
      return new Response("nf", { status: 404 });
    }) as unknown as typeof fetch;
    const poll: Poll = { name: "p", options: [OPT_A], invitees: [], rsvps: [], organizer: CAROL };
    const merged = await aggregatePollRsvps(
      poll,
      POLL_URL,
      [{ actor: CAROL, object: POLL_URL, content: BOB_RESP }], // CAROL actor, bob-hosted content
      fetchImpl,
    );
    expect(merged).toEqual([]);
    expect(requested).not.toContain(BOB_RESP); // the bob-hosted response never fetched
  });

  it("co-tenants on a path-based pod server cannot vote as each other (int10 615-F9)", async () => {
    // Both pods share one origin; neither profile is readable, so only the WebID's own
    // pod path counts. Mallory hosts a response claiming to be Dan's in her own pod.
    const DAN = "https://9.9.9.9/dan/profile/card#me";
    const OWN = "https://9.9.9.9/dan/schedule-responses/r.ttl";
    const FORGED = "https://9.9.9.9/mallory/schedule-responses/r.ttl";
    const requested: string[] = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      requested.push(url);
      if (url === OWN || url === FORGED) {
        const ttl = rsvpTtl({ subject: url, object: POLL_URL, attendee: DAN, option: OPT_A });
        return new Response(ttl, { status: 200, headers: { "content-type": "text/turtle" } });
      }
      return new Response("nf", { status: 404 });
    }) as unknown as typeof fetch;
    const poll: Poll = { name: "p", options: [OPT_A], invitees: [], rsvps: [], organizer: CAROL };
    const forged = await aggregatePollRsvps(
      poll,
      POLL_URL,
      [{ actor: DAN, object: POLL_URL, content: FORGED }],
      fetchImpl,
    );
    expect(forged).toEqual([]);
    expect(requested).not.toContain(FORGED);
    const own = await aggregatePollRsvps(
      poll,
      POLL_URL,
      [{ actor: DAN, object: POLL_URL, content: OWN }],
      fetchImpl,
    );
    expect(own).toEqual([{ attendee: DAN, option: OPT_A, response: "yes" }]);
  });

  it.each([
    [
      "a nested /pods/<x>/ layout",
      "https://9.9.9.9/pods/dan/profile/card#me",
      "https://9.9.9.9/pods/dan/schedule-responses/r.ttl",
      "https://9.9.9.9/pods/mallory/schedule-responses/r.ttl",
    ],
    [
      "an origin-per-pod layout",
      "https://9.9.9.9/profile/card#me",
      "https://9.9.9.9/schedule-responses/r.ttl",
      "https://9.9.9.8/schedule-responses/r.ttl",
    ],
    [
      "a path layout with an encoded delimiter (dec16 review L5)",
      "https://9.9.9.9/dan/profile/card#me",
      "https://9.9.9.9/dan/schedule-responses/r.ttl",
      "https://9.9.9.9/dan/..%2Fmallory/schedule-responses/r.ttl",
    ],
  ])("without readable storage, binds to the <pod>/profile/card container in %s (int10 615-F9)", async (_layout, actor, own, forged) => {
    const requested: string[] = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      requested.push(url);
      if (url === own || url === forged) {
        const ttl = rsvpTtl({ subject: url, object: POLL_URL, attendee: actor, option: OPT_A });
        return new Response(ttl, { status: 200, headers: { "content-type": "text/turtle" } });
      }
      return new Response("nf", { status: 404 });
    }) as unknown as typeof fetch;
    const poll: Poll = { name: "p", options: [OPT_A], invitees: [], rsvps: [], organizer: CAROL };
    expect(
      await aggregatePollRsvps(poll, POLL_URL, [{ actor, object: POLL_URL, content: forged }], fetchImpl),
    ).toEqual([]);
    expect(requested).not.toContain(forged);
    expect(
      await aggregatePollRsvps(poll, POLL_URL, [{ actor, object: POLL_URL, content: own }], fetchImpl),
    ).toEqual([{ attendee: actor, option: OPT_A, response: "yes" }]);
  });

  it.each([
    "https://9.9.9.9/dan#me",
    "https://9.9.9.9/pods/dan/card#me",
    "https://9.9.9.9/profile#me",
    "https://9.9.9.9//profile/card#me",
  ])("fails closed without readable storage for a WebID outside the <pod>/profile/card layout: %s (int10 615-F9)", async (actor) => {
    const content = "https://9.9.9.9/pods/dan/schedule-responses/r.ttl";
    const requested: string[] = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      requested.push(String(input));
      return new Response("nf", { status: 404 });
    }) as unknown as typeof fetch;
    const poll: Poll = { name: "p", options: [OPT_A], invitees: [], rsvps: [], organizer: CAROL };
    expect(
      await aggregatePollRsvps(poll, POLL_URL, [{ actor, object: POLL_URL, content }], fetchImpl),
    ).toEqual([]);
    expect(requested).not.toContain(content);
  });

  it("requires advertised storage when the actor's profile lists one (int10 615-F9)", async () => {
    // Same origin as the WebID but outside the advertised storage: rejected.
    const ERIN = "https://9.9.9.9/profile/card#me";
    const OUTSIDE = "https://9.9.9.9/other/r.ttl";
    const requested: string[] = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      requested.push(url);
      if (url === "https://9.9.9.9/profile/card") {
        return new Response(
          `@prefix pim: <http://www.w3.org/ns/pim/space#> . <${ERIN}> pim:storage <https://9.9.9.9/erin/> .`,
          { status: 200, headers: { "content-type": "text/turtle" } },
        );
      }
      return new Response("nf", { status: 404 });
    }) as unknown as typeof fetch;
    const poll: Poll = { name: "p", options: [OPT_A], invitees: [], rsvps: [], organizer: CAROL };
    expect(
      await aggregatePollRsvps(
        poll,
        POLL_URL,
        [{ actor: ERIN, object: POLL_URL, content: OUTSIDE }],
        fetchImpl,
      ),
    ).toEqual([]);
    expect(requested).not.toContain(OUTSIDE);
  });

  it("accepts a response in the actor's advertised pim:storage even on a different WebID origin", async () => {
    // Dan's WebID is on 9.9.9.9 but his pod is on 1.0.0.1 (the common
    // split-origin Solid config). A response under his advertised storage counts.
    const DAN = "https://9.9.9.9/dan#me";
    const DAN_DOC = "https://9.9.9.9/dan";
    const DAN_STORAGE = "https://1.0.0.1/dan/";
    const DAN_RESP = "https://1.0.0.1/dan/schedule-responses/r.ttl";
    const respTtl = rsvpTtl({ subject: DAN_RESP, object: POLL_URL, attendee: DAN, option: OPT_A });
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === DAN_DOC) {
        return new Response(
          `@prefix pim: <http://www.w3.org/ns/pim/space#> . <${DAN}> pim:storage <${DAN_STORAGE}> .`,
          { status: 200, headers: { "content-type": "text/turtle" } },
        );
      }
      if (url === DAN_RESP) {
        return new Response(respTtl, { status: 200, headers: { "content-type": "text/turtle" } });
      }
      return new Response("nf", { status: 404 });
    }) as unknown as typeof fetch;
    const poll: Poll = {
      name: "p",
      options: [OPT_A],
      invitees: [DAN],
      rsvps: [],
      organizer: CAROL,
    };
    const merged = await aggregatePollRsvps(
      poll,
      POLL_URL,
      [{ actor: DAN, object: POLL_URL, content: DAN_RESP }],
      fetchImpl,
    );
    expect(merged).toEqual([{ attendee: DAN, option: OPT_A, response: "yes" }]);
  });

  it("SSRF backstop: even if the actor advertises loopback storage, the content body is never fetched", async () => {
    // Defence-in-depth: the actor's profile claims a 127.0.0.1 storage and the
    // content is "within" it, so contentBelongsToActor returns true — but the
    // final assertValidTargetUrl in readRsvpResourceAt must still block the GET.
    const EVIL = "https://9.9.9.9/eve#me";
    const EVIL_DOC = "https://9.9.9.9/eve";
    const LOOPBACK_RESP = "http://127.0.0.1/eve/r.ttl";
    const requested: string[] = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      requested.push(String(input));
      if (String(input) === EVIL_DOC) {
        return new Response(
          `@prefix pim: <http://www.w3.org/ns/pim/space#> . <${EVIL}> pim:storage <http://127.0.0.1/> .`,
          { status: 200, headers: { "content-type": "text/turtle" } },
        );
      }
      return new Response("nf", { status: 404 });
    }) as unknown as typeof fetch;
    const poll: Poll = { name: "p", options: [OPT_A], invitees: [], rsvps: [], organizer: CAROL };
    const merged = await aggregatePollRsvps(
      poll,
      POLL_URL,
      [{ actor: EVIL, object: POLL_URL, content: LOOPBACK_RESP }],
      fetchImpl,
    );
    expect(merged).toEqual([]);
    expect(requested).not.toContain(LOOPBACK_RESP); // blocked by the final target guard
  });

  it("does not follow a WebID-doc redirect to a private host during storage discovery", async () => {
    // A malicious actor's profile 303s to a loopback host. Storage discovery uses
    // redirect:manual (noFollowFetch) so the redirect is NOT followed — the
    // loopback URL is never requested, storage resolves empty, and a bob-hosted
    // content (different origin from the actor) is therefore dropped.
    const EVIL = "https://9.9.9.9/eve#me";
    const EVIL_DOC = "https://9.9.9.9/eve";
    const requested: string[] = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      requested.push(url);
      if (url === EVIL_DOC) {
        return new Response(null, { status: 303, headers: { location: "http://127.0.0.1/eve" } });
      }
      return new Response("nf", { status: 404 });
    }) as unknown as typeof fetch;
    const poll: Poll = { name: "p", options: [OPT_A], invitees: [], rsvps: [], organizer: CAROL };
    const merged = await aggregatePollRsvps(
      poll,
      POLL_URL,
      [{ actor: EVIL, object: POLL_URL, content: BOB_RESP }],
      fetchImpl,
    );
    expect(merged).toEqual([]);
    expect(requested).not.toContain("http://127.0.0.1/eve"); // redirect to private refused
  });

  it("ignores Offers for a different poll and never fetches an unsafe response URL", async () => {
    const requested: string[] = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      requested.push(String(input));
      // bob's profile advertises 8.8.4.4 storage.
      if (String(input) === "https://8.8.4.4/profile/card") {
        return new Response(
          `@prefix pim: <http://www.w3.org/ns/pim/space#> . <${BOB}> pim:storage <https://8.8.4.4/> .`,
          { status: 200, headers: { "content-type": "text/turtle" } },
        );
      }
      return new Response("nf", { status: 404 });
    }) as unknown as typeof fetch;
    const poll: Poll = { name: "p", options: [OPT_A], invitees: [], rsvps: [], organizer: CAROL };
    const merged = await aggregatePollRsvps(
      poll,
      POLL_URL,
      [
        // Wrong poll → filtered out before any fetch.
        { actor: BOB, object: "https://1.1.1.1/schedule/OTHER.ttl", content: BOB_RESP },
        // Unsafe content host (not in bob's storage, not same-origin as actor) → dropped.
        { actor: BOB, object: POLL_URL, content: "https://127.0.0.1/steal.ttl" },
      ],
      fetchImpl,
    );
    expect(merged).toEqual([]); // nothing aggregated
    expect(requested).not.toContain("https://127.0.0.1/steal.ttl");
    expect(requested).not.toContain(BOB_RESP);
  });

  it("readRsvpResourceAt refuses an unsafe URL before fetching", async () => {
    const fetchImpl = vi.fn(
      async () => new Response("x", { status: 200 }),
    ) as unknown as typeof fetch;
    await expect(
      readRsvpResourceAt("https://10.0.0.1/x.ttl", POLL_URL, BOB, fetchImpl),
    ).rejects.toMatchObject({ name: "RdfFetchError" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

it("tallies RSVPs from the actual client-sent Offer body after inbox parsing", async () => {
  const { createInboxReader } = await import("@jeswr/pod-access/notify");
  const { NamedNodeAs, NamedNodeFrom, SetFrom, TermWrapper } = await import("@rdfjs/wrapper");
  const { DataFactory, Store } = await import("n3");
  const organizerInbox = "https://1.1.1.1/inbox/";
  const notificationUrl = `${organizerInbox}offer`;
  async function link(subject: string, predicate: string, object: string) {
    const store = new Store();
    const doc = new TermWrapper(subject, store, DataFactory);
    SetFrom.subjectPredicate(doc, predicate, NamedNodeAs.string, NamedNodeFrom.string).add(object);
    return serializeTurtle(store);
  }
  const profile = await link(CAROL, "http://www.w3.org/ns/ldp#inbox", organizerInbox);
  const listing = await link(organizerInbox, "http://www.w3.org/ns/ldp#contains", notificationUrl);
  let responseBody = "";
  let responseUrl = "";
  let offerBody = "";
  const rdf = (body: string) => new Response(body, { headers: { "content-type": "text/turtle" } });
  const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async (input, init) => {
    const url = String(input);
    if (init?.method === "PUT") {
      responseUrl = url;
      responseBody = String(init.body);
      return new Response(null, { status: 201 });
    }
    if (init?.method === "POST") {
      offerBody = String(init.body);
      return new Response(null, { status: 201 });
    }
    if (url === "https://1.1.1.1/profile/card") return rdf(profile);
    if (url === organizerInbox) return rdf(listing);
    if (url === notificationUrl) return rdf(offerBody);
    if (url === responseUrl) return rdf(responseBody);
    return new Response(null, { status: 404 });
  });
  await respondToPoll(
    {
      pollUrl: URL,
      organizerWebId: CAROL,
      attendeeWebId: BOB,
      sessionWebId: BOB,
      podRoot: "https://8.8.4.4/",
      option: OPT_A,
      response: "yes",
    },
    fetch,
  );
  const offers = await createInboxReader({ fetch }).list(organizerInbox);
  expect(offers[0]).toMatchObject({ type: "Offer", actor: BOB, object: URL, content: responseUrl });
  const poll: Poll = { name: "Dinner", options: [OPT_A], invitees: [BOB], rsvps: [] };
  const rsvps = await aggregatePollRsvps(poll, URL, offers, fetch);
  expect(rsvps).toEqual([{ attendee: BOB, option: OPT_A, response: "yes" }]);
  expect(tallyRsvps([OPT_A], rsvps)).toEqual([{ option: OPT_A, yes: 1, no: 0, maybe: 0 }]);
});

it("refuses an RSVP actor different from the authenticated session before writing", async () => {
  const fetch = vi.fn<typeof globalThis.fetch>();
  await expect(
    respondToPoll(
      {
        pollUrl: URL,
        organizerWebId: CAROL,
        attendeeWebId: ALICE,
        sessionWebId: BOB,
        podRoot: "https://8.8.4.4/",
        option: OPT_A,
        response: "yes",
      },
      fetch,
    ),
  ).rejects.toThrow("session user");
  expect(fetch).not.toHaveBeenCalled();
});
