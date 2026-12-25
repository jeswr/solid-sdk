// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
import { serialize } from "@jeswr/rdf-serialize";
import { NS } from "@jeswr/suite-vocab";
import { SetFrom, TermAs, TermFrom, TermWrapper } from "@rdfjs/wrapper";
import { DataFactory, Store } from "n3";
import { describe, expect, it, vi } from "vitest";
import { inInbox, profileInboxes } from "../../src/apps/ask/lib/inbox";
import type { PodSession } from "../../src/lib/session/pod-session";

const root = "https://pod.example/owner/";
/** A session whose own fetch serves its profile document, as Turtle or an HTTP status. */
function profileSession(storage: string, profile: string | number) {
  const fetch = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
    typeof profile === "number"
      ? new Response("", { status: profile })
      : new Response(profile, { headers: { "content-type": "text/turtle" } }),
  );
  return {
    storageUrl: storage,
    webId: `${storage}profile/card#me`,
    fetch,
  } as unknown as PodSession & { fetch: typeof fetch };
}
const LDP = "@prefix ldp: <http://www.w3.org/ns/ldp#>.";
const read = (session: PodSession) => profileInboxes(session, new AbortController().signal);

describe("third-party-writable inboxes", () => {
  it("recognises containers named inbox and the profile's advertised inbox", () => {
    expect(inInbox(`${root}inbox/abc.ttl`)).toBe(true);
    expect(inInbox(`${root}Inbox/2026/abc.ttl#it`)).toBe(true);
    expect(inInbox(`${root}notes/inbox.ttl`)).toBe(false);
    expect(inInbox(`${root}notes/inbox-ideas.ttl`)).toBe(false);
    const advertised = [`${root}messages/`];
    expect(inInbox(`${root}messages/one.ttl#it`, advertised)).toBe(true);
    expect(inInbox(`${root}messages-archive/one.ttl`, advertised)).toBe(false);
    // An LDN inbox URL may lack the trailing slash or carry a fragment.
    expect(inInbox(`${root}ldn#inbox`, [`${root}ldn#inbox`])).toBe(true);
    expect(inInbox(`${root}ldn/one.ttl`, [`${root}ldn`])).toBe(true);
    expect(inInbox(`${root}ldnx/one.ttl`, [`${root}ldn`])).toBe(false);
  });
  it("reads the task list that Tasks calls Inbox, unless the profile says it is one", () => {
    const list = `${root}tasks/projects/inbox/`;
    expect(inInbox(`${list}call-carol.ttl`)).toBe(false);
    expect(inInbox(`${root}pod-tasks/projects/inbox/one.ttl`)).toBe(false);
    expect(inInbox(`${list}call-carol.ttl`, [list])).toBe(true);
    expect(inInbox(`${list}inbox/one.ttl`)).toBe(true);
    expect(inInbox(`${root}projects/inbox/one.ttl`)).toBe(true);
    expect(inInbox(`${root}tasks/inbox/one.ttl`)).toBe(true);
    expect(inInbox("https://pod.example/projects/inbox/one.ttl")).toBe(true);
  });
  it("finds the profile inbox with the session's own fetch", async () => {
    const session = profileSession(root, `${LDP} <#me> ldp:inbox <../messages/>.`);
    expect(await read(session)).toMatchObject({ urls: [`${root}messages/`], unidentified: false });
    expect(String(session.fetch.mock.calls[0]?.[0])).toBe(`${root}profile/card`);
  });
  it("keeps every valid advertised inbox even when other values trigger a warning", async () => {
    const dataset = new Store();
    const profile = new TermWrapper(`${root}profile/card#me`, dataset, DataFactory);
    const inboxes = SetFrom.subjectPredicate(
      profile,
      `${NS.LDP}inbox`,
      TermAs.term,
      TermFrom.itself,
    );
    inboxes.add(DataFactory.namedNode(`${root}messages/`));
    inboxes.add(DataFactory.literal("stray inbox value"));
    inboxes.add(DataFactory.namedNode("https://[]/"));
    inboxes.add(DataFactory.namedNode(`${root}notifications/`));
    const { urls, unidentified } = await read(profileSession(root, await serialize([...dataset])));
    expect(urls.toSorted()).toEqual([`${root}messages/`, `${root}notifications/`]);
    expect(unidentified).toBe(true);
  });
  it("finds the inbox of an http pod on a private host, which public-HTTPS-only discovery refused", async () => {
    for (const host of ["http://192.168.1.20:3000/alice/", "http://localhost:3000/alice/"])
      expect(
        await read(profileSession(host, `${LDP} <#me> ldp:inbox <../messages/>.`)),
      ).toMatchObject({
        urls: [`${host}messages/`],
        unidentified: false,
      });
  });
  it("reports an inbox it can't identify", async () => {
    for (const profile of [
      404,
      "this is not turtle <",
      `${LDP} <#me> ldp:inbox "messages".`,
      `${LDP} <#me> ldp:inbox [].`,
    ])
      expect(await read(profileSession(root, profile))).toMatchObject({
        urls: [],
        unidentified: true,
      });
    // A profile without an inbox has nothing to exclude, and nothing to warn about.
    expect(
      await read(profileSession(root, "<#me> a <http://xmlns.com/foaf/0.1/Person>.")),
    ).toMatchObject({ urls: [], unidentified: false });
    const failing = profileSession(root, 200);
    failing.fetch.mockRejectedValue(new TypeError("Failed to fetch"));
    expect((await read(failing)).unidentified).toBe(true);
  });
  it("cancels the profile read with the caller's signal", async () => {
    const session = profileSession(root, 200);
    let seen: AbortSignal | undefined;
    session.fetch.mockImplementation(
      (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          seen = init?.signal ?? undefined;
          seen?.addEventListener("abort", () => reject(seen?.reason), { once: true });
        }),
    );
    const abort = new AbortController();
    const pending = profileInboxes(session, abort.signal);
    await vi.waitFor(() => expect(seen).toBeDefined());
    abort.abort();
    expect(seen?.aborted).toBe(true);
    await expect(pending).resolves.toMatchObject({ urls: [], unidentified: true });
  });
});
