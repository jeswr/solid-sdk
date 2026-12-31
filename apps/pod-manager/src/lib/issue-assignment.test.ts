// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)

import { fetchRdf, parseRdf } from "@jeswr/fetch-rdf";
import { NamedNodeFrom, OptionalAs, TermWrapper } from "@rdfjs/wrapper";
import { DataFactory, Store } from "n3";
import { describe, expect, it, vi } from "vitest";
import {
  InvalidTargetError,
  ItemReadError,
  NoInboxError,
  NotificationSendError,
  ResourceWriteError,
} from "./errors.js";
import {
  buildIssue,
  type Issue,
  IssueAssignmentAnnouncer,
  IssueDoc,
  issuesStore,
} from "./issues.js";
import { serializeTurtle } from "./pod-data.js";
import type { StoredItem } from "./productivity-store.js";

const ACTOR = "https://8.8.8.8/profile/card#me";
const REPORTER = "https://reporter.example/profile/card#me";
const RECIPIENT = "https://8.8.4.4/profile/card#me";
const PROFILE = "https://8.8.4.4/profile/card";
const INBOX = "https://8.8.4.4/inbox/";
const MENTION = "https://1.1.1.1/profile/card#me";
const MENTION_INBOX = "https://1.1.1.1/inbox/";
const POD = "https://8.8.8.8/";
const ISSUE = `${POD}issues/repair.ttl`;

class InboxProfile extends TermWrapper {
  set inbox(value: string | undefined) {
    OptionalAs.object(this, "http://www.w3.org/ns/ldp#inbox", value, NamedNodeFrom.string);
  }
}

function turtle(body: string, etag = '"v2"'): Response {
  return new Response(body, { headers: { "content-type": "text/turtle", etag } });
}

function previous(assignee?: string, url = ISSUE): StoredItem<Issue> {
  return { url, etag: '"v1"', data: { title: "Repair a hinge", state: "open", assignee } };
}

async function harness(
  opts: {
    inbox?: string;
    postStatus?: number;
    putStatus?: number;
    profileResponse?: Promise<Response>;
  } = {},
) {
  const dataset = new Store();
  new InboxProfile(RECIPIENT, dataset, DataFactory).inbox = (opts.inbox ?? INBOX) || undefined;
  new InboxProfile(MENTION, dataset, DataFactory).inbox = MENTION_INBOX;
  const profile = await serializeTurtle(dataset);
  const fetchImpl = vi.fn<typeof fetch>(async (input, init) => {
    const url = String(input);
    // IssuesStore.update reads the stored creator before its conditional PUT
    // (sst-kfx.1); keep that read on the real RDF parsing path.
    if (url.startsWith(`${POD}issues/`) && (init?.method ?? "GET") === "GET") {
      return turtle(
        await serializeTurtle(
          buildIssue(url, {
            ...previous().data,
            creator: REPORTER,
          }),
        ),
        '"v1"',
      );
    }
    if (url.startsWith(`${POD}issues/`) && init?.method === "PUT") {
      return new Response(null, { status: opts.putStatus ?? 205, headers: { etag: '"v2"' } });
    }
    if (url === MENTION.split("#")[0]) return turtle(profile);
    if (url === MENTION_INBOX && init?.method === "POST") {
      return new Response(null, { status: opts.postStatus ?? 201 });
    }
    if (url === PROFILE) return opts.profileResponse ?? turtle(profile);
    if (url === INBOX && init?.method === "POST") {
      return new Response(null, { status: opts.postStatus ?? 201 });
    }
    throw new Error("Unexpected mocked request");
  });
  const onError = vi.fn();
  const announcer = new IssueAssignmentAnnouncer({ actorWebId: ACTOR, ownStorageRoots: [POD], fetchImpl, onError });
  const store = issuesStore({ podRoot: POD, webId: ACTOR, fetchImpl });
  // Type Index registration is exercised on creation in issues-roundtrip.
  vi.spyOn(store, "ensureRegistered").mockResolvedValue(undefined);
  const posts = () => fetchImpl.mock.calls.filter(([, init]) => init?.method === "POST");
  return { fetchImpl, onError, announcer, store, posts, profile };
}

describe("user issue assignment announcements", () => {
  it("keeps the original issue fragment in an assignment link", async () => {
    const h = await harness();
    const address = `${POD}Planning/state.ttl#Iss1`;
    vi.spyOn(h.store, "update").mockResolvedValue({ etag: '"v2"' });
    const original = previous(ACTOR, address);
    await h.announcer.updateFromUser(h.store, original, { ...original.data, assignee: RECIPIENT });
    await vi.waitFor(() => expect(h.posts()).toHaveLength(1));
    const body = String(h.posts()[0][1]?.body);
    const ds = await parseRdf(body, "text/turtle", { baseIRI: `${INBOX}n` });
    expect([...ds].find(q => q.predicate.value === "https://www.w3.org/ns/activitystreams#object")?.object.value)
      .toBe(address);
  });

  it("saves first and announces only the issue IRI, actor, assignee and title", async () => {
    const h = await harness();
    const issue: Issue = {
      ...previous().data,
      title: 'Repair "a hinge"',
      description: `Private details at ${POD}private/notes.ttl`,
      assignee: RECIPIENT,
      creator: ACTOR,
    };
    await expect(h.announcer.updateFromUser(h.store, previous(ACTOR), issue)).resolves.toEqual({
      etag: '"v2"',
    });
    await vi.waitFor(() => expect(h.posts()).toHaveLength(1));
    const [input, init] = h.posts()[0];
    expect(String(input)).toBe(INBOX);
    expect(init?.redirect).toBe("manual");
    expect(new Headers(init?.headers).get("content-type")).toBe("text/turtle");
    expect(
      h.fetchImpl.mock.calls.map(([url, request]) => [String(url), request?.method ?? "GET"]),
    ).toEqual([
      [ISSUE, "GET"],
      [ISSUE, "PUT"],
      [PROFILE, "GET"],
      [INBOX, "POST"],
    ]);
    const put = h.fetchImpl.mock.calls[1][1];
    expect(new Headers(put?.headers).get("if-match")).toBe('"v1"');
    const { dataset: saved } = await fetchRdf(ISSUE, {
      fetch: vi.fn<typeof fetch>(async () => turtle(String(put?.body))),
    });
    expect(new IssueDoc(`${ISSUE}#it`, saved, DataFactory).creator).toBe(REPORTER);
    const ds = await parseRdf(String(init?.body), "text/turtle", { baseIRI: `${INBOX}n` });
    const values = [...ds].map((q) => [q.predicate.value, q.object.value]);
    expect(values).toEqual(
      expect.arrayContaining([
        ["https://www.w3.org/ns/activitystreams#actor", ACTOR],
        ["https://www.w3.org/ns/activitystreams#object", `${ISSUE}#it`],
        ["https://www.w3.org/ns/activitystreams#target", RECIPIENT],
        [
          "https://www.w3.org/ns/activitystreams#summary",
          'You were assigned to "Repair "a hinge""',
        ],
      ]),
    );
    expect(String(init?.body)).not.toContain(issue.description);
    expect(h.onError).not.toHaveBeenCalled();
  });

  it.each([
    { name: "unchanged assignee", before: RECIPIENT, after: RECIPIENT },
    { name: "self-assignment", before: undefined, after: ACTOR },
    { name: "clearing", before: RECIPIENT, after: undefined },
    { name: "empty assignee", before: RECIPIENT, after: "" },
    { name: "invalid WebID", before: undefined, after: "not a WebID" },
  ])("keeps $name silent", async ({ before, after }) => {
    const h = await harness();
    await h.announcer.updateFromUser(h.store, previous(before), {
      ...previous().data,
      assignee: after,
    });
    expect(h.fetchImpl.mock.calls.map(([, init]) => init?.method ?? "GET")).toEqual(["GET", "PUT"]);
    expect(h.onError).not.toHaveBeenCalled();
  });

  it("de-duplicates an issue/assignee pair even after clearing and reassigning", async () => {
    const h = await harness();
    const assigned = { ...previous().data, assignee: RECIPIENT };
    await h.announcer.updateFromUser(h.store, previous(), assigned);
    await vi.waitFor(() => expect(h.posts()).toHaveLength(1));
    await h.announcer.updateFromUser(h.store, previous(RECIPIENT), previous().data);
    await h.announcer.updateFromUser(h.store, previous(), assigned);
    expect(h.posts()).toHaveLength(1);
    expect(h.fetchImpl.mock.calls.filter(([url]) => String(url) === PROFILE)).toHaveLength(1);
  });

  it("does not suppress a new explicit mention after a previously announced reassignment", async () => {
    const h = await harness();
    const assigned = { ...previous().data, assignee: RECIPIENT };
    await h.announcer.updateFromUser(h.store, previous(), assigned);
    await vi.waitFor(() => expect(h.posts()).toHaveLength(1));
    await h.announcer.updateFromUser(h.store, previous(RECIPIENT), previous().data);
    await h.announcer.updateFromUser(h.store, previous(), assigned, [RECIPIENT, RECIPIENT]);
    await vi.waitFor(() => expect(h.posts()).toHaveLength(2));
    expect(String(h.posts()[1][1]?.body)).toContain("You were mentioned");
  });

  it("reserves the pair while inbox delivery is still pending", async () => {
    let release!: (response: Response) => void;
    const pending = new Promise<Response>((resolve) => {
      release = resolve;
    });
    const h = await harness({ profileResponse: pending });
    const issue = { ...previous().data, assignee: RECIPIENT };
    await h.announcer.updateFromUser(h.store, previous(), issue);
    await h.announcer.updateFromUser(h.store, previous(), issue);
    await vi.waitFor(() =>
      expect(h.fetchImpl.mock.calls.filter(([url]) => String(url) === PROFILE)).toHaveLength(1),
    );
    expect(h.fetchImpl.mock.calls.filter(([, init]) => init?.method === "PUT")).toHaveLength(2);
    expect(h.posts()).toHaveLength(0);
    release(turtle(h.profile));
    await vi.waitFor(() => expect(h.posts()).toHaveLength(1));
  });

  it("announces the same assignee for a different issue", async () => {
    const h = await harness();
    const issue = { ...previous().data, assignee: RECIPIENT };
    await h.announcer.updateFromUser(h.store, previous(), issue);
    await h.announcer.updateFromUser(h.store, previous(undefined, `${POD}issues/other.ttl`), issue);
    await vi.waitFor(() => expect(h.posts()).toHaveLength(2));
  });

  it("does not fail the edit when POST fails and reports the failure", async () => {
    const h = await harness({ postStatus: 403 });
    await expect(
      h.announcer.updateFromUser(h.store, previous(), {
        ...previous().data,
        assignee: RECIPIENT,
      }),
    ).resolves.toEqual({ etag: '"v2"' });
    await vi.waitFor(() =>
      expect(h.onError).toHaveBeenCalledWith(
        "Couldn't notify the assignee.",
        expect.any(NotificationSendError),
      ),
    );
    expect(h.posts()).toHaveLength(1);
  });

  it("allows a later assignment transition to retry failed delivery", async () => {
    const h = await harness({ postStatus: 403 });
    const assigned = { ...previous().data, assignee: RECIPIENT };
    await h.announcer.updateFromUser(h.store, previous(), assigned);
    await vi.waitFor(() => expect(h.onError).toHaveBeenCalledTimes(1));
    await h.announcer.updateFromUser(h.store, previous(RECIPIENT), previous().data);
    await h.announcer.updateFromUser(h.store, previous(), assigned);
    await vi.waitFor(() => expect(h.onError).toHaveBeenCalledTimes(2));
    expect(h.posts()).toHaveLength(2);
  });

  it("contains a throwing error hook without failing the edit", async () => {
    const h = await harness({ postStatus: 403 });
    h.onError.mockImplementation(() => {
      throw new Error("Reporting failed");
    });
    await expect(
      h.announcer.updateFromUser(h.store, previous(), {
        ...previous().data,
        assignee: RECIPIENT,
      }),
    ).resolves.toEqual({ etag: '"v2"' });
    await vi.waitFor(() => expect(h.onError).toHaveBeenCalled());
  });

  it.each([
    { name: "unsafe inbox", inbox: "https://169.254.169.254/inbox/", error: InvalidTargetError },
    { name: "missing inbox", inbox: "", error: NoInboxError },
  ])("sends nothing after $name discovery refusal", async ({ inbox, error }) => {
    const h = await harness({ inbox });
    await expect(
      h.announcer.updateFromUser(h.store, previous(), {
        ...previous().data,
        assignee: RECIPIENT,
      }),
    ).resolves.toEqual({ etag: '"v2"' });
    await vi.waitFor(() =>
      expect(h.onError).toHaveBeenCalledWith("Couldn't notify the assignee.", expect.any(error)),
    );
    expect(h.posts()).toHaveLength(0);
  });

  it("does not fetch an unsafe assignee profile", async () => {
    const h = await harness();
    await h.announcer.updateFromUser(h.store, previous(), {
      ...previous().data,
      assignee: "https://127.0.0.1/profile#me",
    });
    await vi.waitFor(() => expect(h.onError).toHaveBeenCalled());
    expect(h.fetchImpl.mock.calls.map(([, init]) => init?.method ?? "GET")).toEqual(["GET", "PUT"]);
  });

  it.each(["create", "edit"])("notifies explicit recipients once after %s", async (action) => {
    const h = await harness();
    const issue: Issue = {
      title: "Triage", state: "open", assignee: RECIPIENT,
      description: "Private @https://other.example/profile#me",
    };
    const mentions = [ACTOR, "", MENTION, MENTION, RECIPIENT, "not a WebID"];
    let url = ISSUE;
    if (action === "create") {
      url = (await h.announcer.createFromUser(h.store, issue, mentions)).url;
    } else {
      await h.announcer.updateFromUser(h.store, previous(), issue, mentions);
    }
    await vi.waitFor(() => expect(h.posts()).toHaveLength(2));
    expect(h.fetchImpl.mock.calls.map(([, init]) => init?.method ?? "GET"))
      .toEqual([...(action === "edit" ? ["GET"] : []), "PUT", "GET", "GET", "POST", "POST"]);
    expect(h.posts().map(([to]) => to).sort()).toEqual([MENTION_INBOX, INBOX]);
    for (const [inbox, init] of h.posts()) {
      const body = String(init?.body);
      const ds = await parseRdf(body, "text/turtle", { baseIRI: String(inbox) });
      const as = "https://www.w3.org/ns/activitystreams#";
      expect([...ds].map((q) => [q.predicate.value, q.object.value])).toEqual(
        expect.arrayContaining([
          ["http://www.w3.org/1999/02/22-rdf-syntax-ns#type", as + "Announce"],
          [as + "actor", ACTOR],
          ["http://www.w3.org/ns/prov#wasAttributedTo", ACTOR],
          ["http://www.w3.org/ns/prov#generatedAtTime", expect.any(String)],
          [as + "object", url + "#it"],
          [as + "target", inbox === INBOX ? RECIPIENT : MENTION],
          [as + "summary", inbox === INBOX ? 'You were assigned to "Triage"' : 'You were mentioned in "Triage"'],
        ]),
      );
      expect(body).not.toContain("Private");
      expect(init?.redirect).toBe("manual");
    }
  });

  it("allows a distinct assignment transition back to a former assignee", async () => {
    const h = await harness();
    const issue = { ...previous().data, assignee: RECIPIENT };
    await h.announcer.updateFromUser(h.store, previous(), issue);
    await h.announcer.updateFromUser(h.store, previous(RECIPIENT), { ...issue, assignee: MENTION });
    await h.announcer.updateFromUser(h.store, previous(MENTION), issue);
    await vi.waitFor(() => expect(h.posts()).toHaveLength(3));
    expect(h.posts().filter(([to]) => to === INBOX)).toHaveLength(2);
  });

  it("keeps self, typed text and ordinary creates silent", async () => {
    const h = await harness();
    const data = { ...previous().data, assignee: ACTOR, description: `@${RECIPIENT}` };
    await h.announcer.createFromUser(h.store, data, [ACTOR]);
    await h.store.create({ ...data, assignee: RECIPIENT });
    expect(h.fetchImpl.mock.calls.map(([, init]) => init?.method)).toEqual(["PUT", "PUT"]);
  });

  it("does not announce an unsuccessful create or edit, including mentions", async () => {
    const h = await harness({ putStatus: 412 });
    const issue = { ...previous().data, assignee: RECIPIENT };
    await expect(h.announcer.createFromUser(h.store, issue, [MENTION])).rejects.toMatchObject({ status: 412 });
    await expect(h.announcer.updateFromUser(h.store, previous(), issue, [MENTION])).rejects.toMatchObject({ status: 412 });
    expect(h.fetchImpl.mock.calls.map(([, init]) => init?.method ?? "GET")).toEqual(["PUT", "GET", "PUT"]);
    expect(h.onError).not.toHaveBeenCalled();
  });

  it("reports a failed mention separately from the successful creation", async () => {
    const h = await harness({ postStatus: 403 });
    await expect(h.announcer.createFromUser(h.store, previous().data, [MENTION]))
      .resolves.toMatchObject({ etag: '"v2"' });
    await vi.waitFor(() => expect(h.onError).toHaveBeenCalledWith(
      "Couldn't notify a mentioned collaborator.", expect.any(NotificationSendError),
    ));
  });

  it("does not announce a rejected issue write", async () => {
    const h = await harness({ putStatus: 412 });
    await expect(
      h.announcer.updateFromUser(h.store, previous(), {
        ...previous().data,
        assignee: RECIPIENT,
      }),
    ).rejects.toBeInstanceOf(ResourceWriteError);
    expect(h.fetchImpl.mock.calls.map(([, init]) => init?.method ?? "GET")).toEqual(["GET", "PUT"]);
    expect(h.onError).not.toHaveBeenCalled();
  });

  it("does not write or announce when the creator-preserving read fails", async () => {
    const h = await harness();
    h.fetchImpl.mockResolvedValueOnce(new Response(null, { status: 403 }));
    await expect(
      h.announcer.updateFromUser(h.store, previous(), {
        ...previous().data,
        assignee: RECIPIENT,
      }),
    ).rejects.toBeInstanceOf(ItemReadError);
    expect(h.fetchImpl.mock.calls.map(([, init]) => init?.method ?? "GET")).toEqual(["GET"]);
    expect(h.onError).not.toHaveBeenCalled();
  });

  it("keeps ordinary store updates silent for bulk and automated callers", async () => {
    const h = await harness();
    await h.store.update(ISSUE, { ...previous().data, assignee: RECIPIENT }, '"v1"');
    expect(h.fetchImpl.mock.calls.map(([, init]) => init?.method ?? "GET")).toEqual(["GET", "PUT"]);
  });
});
