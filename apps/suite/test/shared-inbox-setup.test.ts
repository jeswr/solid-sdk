// @vitest-environment jsdom
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
// An inbox other people can add to, made only when asked for and private to its owner.
import { parseRdf } from "@jeswr/fetch-rdf";
import { NS } from "@jeswr/suite-vocab";
import { afterEach, expect, it, vi } from "vitest";
import { normaliseField } from "../src/apps/home/lib/forms/field-types";
import { saveFormEdits } from "../src/apps/home/lib/forms/write";
import { subjectOf } from "../src/apps/home/lib/model/rdf";
import { openPodClient } from "../src/lib/session/pod-client";
import type { PodSession } from "../src/lib/session/pod-session";
import { canHaveInbox, onInboxChange } from "../src/lib/shared/inbox-change";
import {
  InboxSetupError,
  inboxState,
  setUpInbox,
  turnOffInbox,
} from "../src/lib/shared/inbox-setup";
import { ALICE, BOB, createWacPod, overAcp, ROOT } from "./forms-pod";

const PROFILE = `${ROOT}profile/card`;
const INBOX = `${ROOT}inbox/`;
const ACL = "http://www.w3.org/ns/auth/acl#";

async function person(profile = "") {
  const world = createWacPod();
  await world.ready;
  await world.pod.fetch(PROFILE, {
    method: "PUT",
    headers: { "content-type": "text/turtle" },
    body: `<#me> <http://xmlns.com/foaf/0.1/name> "Alice"; <http://www.w3.org/ns/solid/terms#oidcIssuer> <https://idp.example/> . ${profile}`,
  });
  const session = world.session();
  return { ...world, session, stranger: world.as(), bob: world.as(BOB) };
}
async function named(world: Awaited<ReturnType<typeof person>>) {
  const response = await world.pod.fetch(PROFILE);
  const dataset = await parseRdf(await response.text(), "text/turtle", { baseIRI: PROFILE });
  return {
    inbox: [...dataset]
      .filter(({ predicate }) => predicate.value === "http://www.w3.org/ns/ldp#inbox")
      .map(({ object }) => object.value),
    size: dataset.size,
  };
}
const notice = (send: typeof fetch) =>
  send(INBOX, {
    method: "POST",
    headers: { "content-type": "text/turtle", slug: "hello.ttl" },
    body: "",
  });
const own = (path: string, body: string) => ({
  method: "PUT",
  headers: { "content-type": "text/turtle" },
  body: `<#owner> a <${ACL}Authorization>; <${ACL}agent> <${ALICE}>; <${ACL}accessTo> <${path}>; <${ACL}default> <${path}>; <${ACL}mode> <${ACL}Read>, <${ACL}Write>, <${ACL}Control> . ${body}`,
});
const everyone = (mode: string, where = `<${ACL}accessTo> <${INBOX}>`) =>
  `<#all> a <${ACL}Authorization>; <${ACL}agentClass> <http://xmlns.com/foaf/0.1/Agent>; ${where}; <${ACL}mode> <${ACL}${mode}> .`;

const stops: (() => void)[] = [];
afterEach(() => {
  for (const stop of stops.splice(0)) stop();
  vi.unstubAllGlobals();
});
const heard = () => {
  const listener = vi.fn();
  stops.push(onInboxChange(listener));
  return listener;
};

it.each([
  ["Web Access Control", false],
  ["ACP", true],
])("lets anyone add a notice that only its owner reads, and stops (%s)", async (_, acp) => {
  const world = await person();
  // What a stranger sees of the folder above.
  vi.stubGlobal("fetch", world.stranger);
  const session = acp
    ? ({
        ...world.session,
        fetch: overAcp(world.session.fetch),
        publicFetch: overAcp(world.stranger),
      } as PodSession)
    : world.session;
  const listener = heard();
  expect(await inboxState(session)).toBe("off");
  await setUpInbox(session);
  // The other apps still know which rules this pod really has: they check for private folders.
  const { features } = await openPodClient(session);
  expect(features.accessControl.detail.model).toBe(acp ? "acp" : "wac");
  expect(listener).toHaveBeenCalledTimes(1);
  expect(await inboxState(session)).toBe("on");
  // The rest of the profile is as it was.
  expect(await named(world)).toEqual({ inbox: [INBOX], size: 3 });
  // Nothing is left behind from the check.
  expect(await (await world.pod.fetch(INBOX)).text()).not.toContain("check-");

  for (const send of [world.stranger, world.bob]) {
    const sent = await notice(send);
    expect(sent.status).toBe(201);
    const at = new URL(sent.headers.get("location") as string, INBOX).href;
    expect((await send(at)).ok).toBe(false);
    expect((await send(INBOX)).ok).toBe(false);
    expect((await send(at, { method: "DELETE" })).ok).toBe(false);
    expect((await world.session.fetch(at)).ok).toBe(true);
  }
  // Turning it on again changes nothing.
  await setUpInbox(session);
  expect((await named(world)).inbox).toEqual([INBOX]);

  await turnOffInbox(session);
  expect(await inboxState(session)).toBe("off");
  expect(listener).toHaveBeenCalledTimes(3);
  expect(await named(world)).toEqual({ inbox: [], size: 2 });
  expect((await notice(world.stranger)).ok).toBe(false);
  // What was there stays, and off twice is still off.
  expect((await world.session.fetch(`${INBOX}hello.ttl`)).ok).toBe(true);
  await turnOffInbox(session);
  await setUpInbox(session);
  expect((await notice(world.bob)).status).toBe(201);
});

const storageField = normaliseField({
  label: "Storage",
  predicate: `${NS.PIM}storage`,
  kind: "url",
  mode: "iri",
});
async function profileStorage(world: Awaited<ReturnType<typeof person>>, at?: string) {
  const response = await world.pod.fetch(PROFILE);
  const dataset = await parseRdf(await response.text(), "text/turtle", { baseIRI: PROFILE });
  if (at) {
    const result = await saveFormEdits(
      PROFILE,
      dataset,
      ALICE,
      [storageField],
      { [storageField.id]: at },
      {
        fetchImpl: world.session.fetch,
        etag: response.headers.get("etag"),
      },
    );
    expect(result.ok).toBe(true);
  }
  return subjectOf(dataset, ALICE).iris(storageField.predicate);
}

it.each([
  "WAC",
  "ACP",
])("lists the storage on request, including when notices are already on (%s)", async (system) => {
  for (const existing of [false, true]) {
    const world = await person();
    vi.stubGlobal("fetch", world.stranger);
    const session =
      system === "ACP"
        ? ({
            ...world.session,
            fetch: overAcp(world.session.fetch),
            publicFetch: overAcp(world.stranger),
          } as PodSession)
        : world.session;
    if (existing) {
      await setUpInbox(session);
      expect(await inboxState(session)).toBe("on");
    }
    expect(await profileStorage(world)).toEqual([]);
    expect(await inboxState(session, "requests")).toBe("off");
    await setUpInbox(session, "requests");
    expect(await profileStorage(world)).toEqual([ROOT]);
    expect(await named(world)).toEqual({ inbox: [INBOX], size: 4 });
    expect(await inboxState(session, "requests")).toBe("on");
    expect((await notice(world.stranger)).status).toBe(201);
    for (const who of [world.stranger, world.bob]) {
      expect((await who(INBOX)).ok).toBe(false);
      expect((await who(`${INBOX}hello.ttl`)).ok).toBe(false);
    }
    await turnOffInbox(session);
    expect(await profileStorage(world)).toEqual([ROOT]);
    expect((await notice(world.stranger)).ok).toBe(false);
  }
});

it.each([
  "WAC",
  "ACP",
])("never uses an ambiguous version to list the inbox or storage (%s)", async (system) => {
  for (const etag of ["*", '"old", "new"', 'W/"old"']) {
    const world = await person();
    vi.stubGlobal("fetch", world.stranger);
    const send = system === "ACP" ? overAcp(world.session.fetch) : world.session.fetch;
    const writes: string[] = [];
    const session = {
      ...world.session,
      fetch: async (input, init) => {
        if (String(input) === PROFILE && init?.method === "PUT") writes.push(PROFILE);
        const response = await send(input, init);
        if (String(input) === PROFILE) response.headers.set("etag", etag);
        return response;
      },
      publicFetch: system === "ACP" ? overAcp(world.stranger) : world.stranger,
    } as PodSession;
    await expect(setUpInbox(session, "requests")).rejects.toBeInstanceOf(InboxSetupError);
    expect(writes).toEqual([]);
    expect((await notice(world.stranger)).ok).toBe(false);
  }
});

it.each([
  "WAC",
  "ACP",
])("closes a new inbox if the profile write didn't stick (%s)", async (system) => {
  for (const missing of [1, 2]) {
    const world = await person();
    vi.stubGlobal("fetch", world.stranger);
    let writes = 0;
    const send = system === "ACP" ? overAcp(world.session.fetch) : world.session.fetch;
    const session = {
      ...world.session,
      fetch: async (input, init) => {
        if (String(input) === PROFILE && init?.method === "PUT" && ++writes === missing)
          return new Response(null, { status: 205 });
        return send(input, init);
      },
      publicFetch: system === "ACP" ? overAcp(world.stranger) : world.stranger,
    } as PodSession;
    await expect(setUpInbox(session, "requests")).rejects.toBeInstanceOf(InboxSetupError);
    expect((await named(world)).inbox).toEqual([]);
    expect((await notice(world.stranger)).ok).toBe(false);
    expect(await profileStorage(world)).toEqual([]);
  }
});

it.each([
  "WAC",
  "ACP",
])("won't name storage that the server didn't confirm (%s)", async (system) => {
  const world = await person();
  vi.stubGlobal("fetch", world.stranger);
  const send = system === "ACP" ? overAcp(world.session.fetch) : world.session.fetch;
  const session = {
    ...world.session,
    fetch: async (input, init) => {
      const response = await send(input, init);
      if (String(input) === ROOT && init?.method === "HEAD") {
        response.headers.set(
          "link",
          (response.headers.get("link") ?? "").replace(
            NS.PIM + "Storage",
            NS.LDP + "BasicContainer",
          ),
        );
      }
      return response;
    },
    publicFetch: system === "ACP" ? overAcp(world.stranger) : world.stranger,
  } as PodSession;
  await expect(setUpInbox(session, "requests")).rejects.toBeInstanceOf(InboxSetupError);
  expect(await profileStorage(world)).toEqual([]);
  expect((await notice(world.stranger)).ok).toBe(false);
});

it("does not replace an address that points to another storage", async () => {
  const world = await person();
  const other = "https://other.example/pod/";
  await profileStorage(world, other);
  await expect(setUpInbox(world.session, "requests")).rejects.toMatchObject({ problem: "profile" });
  expect(await profileStorage(world)).toEqual([other]);
  expect(world.pod.has(INBOX)).toBe(false);
});

it.each(["WAC", "ACP"])("only checks and removes its own new notice (%s)", async (system) => {
  for (const kind of ["old", "unknown", "neighbour"]) {
    const world = await person();
    vi.stubGlobal("fetch", world.stranger);
    const send = system === "ACP" ? overAcp(world.session.fetch) : world.session.fetch;
    const removed: string[] = [];
    const session = {
      ...world.session,
      fetch: async (input, init) => {
        if (init?.method === "DELETE") removed.push(String(input));
        return send(input, init);
      },
      publicFetch: async (_, init) => {
        if (init?.method !== "POST") return new Response(null, { status: 403 });
        const slug = new Headers(init.headers).get("slug") as string;
        return new Response(null, {
          status: kind === "old" ? 200 : 201,
          headers: kind === "unknown" ? {} : { location: kind === "old" ? slug : "letter.ttl" },
        });
      },
    } as PodSession;
    await expect(setUpInbox(session, "requests")).rejects.toMatchObject({ problem: "not-private" });
    expect(removed).toEqual([]);
    expect(await profileStorage(world)).toEqual([]);
    expect((await notice(world.stranger)).ok).toBe(false);
  }
});

it.each([
  "?redirect=folder/",
  "#part/",
  "%2e%2e/",
  "%2f/",
])("refuses inbox aliases like %s", async (suffix) => {
  const world = await person();
  const response = await world.pod.fetch(PROFILE);
  const dataset = await parseRdf(await response.text(), "text/turtle", { baseIRI: PROFILE });
  const field = normaliseField({ ...storageField, predicate: `${NS.LDP}inbox` });
  const saved = await saveFormEdits(
    PROFILE,
    dataset,
    ALICE,
    [field],
    { [field.id]: `${ROOT}${suffix}` },
    { fetchImpl: world.session.fetch, etag: response.headers.get("etag") },
  );
  expect(saved.ok).toBe(true);
  await expect(setUpInbox(world.session, "requests")).rejects.toMatchObject({ problem: "other" });
  expect(await profileStorage(world)).toEqual([]);
});

it("leaves the other apps knowing that the pod uses ACP", async () => {
  // Looking at the inbox first told them all it was Web Access Control, so they refused to save.
  const world = await person();
  vi.stubGlobal("fetch", world.stranger);
  const pod = overAcp(world.session.fetch);
  const acp = "http://www.w3.org/ns/solid/acp#AccessControlResource";
  // As Community Solid Server marks its own rules documents.
  const fetch: PodSession["fetch"] = async (input, init) => {
    const response = await pod(input, init);
    if (String(input).endsWith(".acr")) response.headers.append("link", `<${acp}>; rel="type"`);
    return response;
  };
  const session = { ...world.session, fetch, publicFetch: overAcp(world.stranger) } as PodSession;
  await setUpInbox(session);
  const { features } = await openPodClient(session);
  expect(features.accessControl.detail.model).toBe("acp");
});

it("needs a profile in the account's own storage", async () => {
  const { session } = await person();
  expect(canHaveInbox(session)).toBe(true);
  expect(canHaveInbox({ ...session, mode: "demo" } as PodSession)).toBe(false);
  const elsewhere = { ...session, webId: "https://id.example/alice#me" } as PodSession;
  expect(canHaveInbox(elsewhere)).toBe(false);
  await expect(setUpInbox(elsewhere)).rejects.toMatchObject({ problem: "profile" });
  const fetch = vi.fn<typeof globalThis.fetch>();
  for (const path of ["../bob/", "%2e%2e/bob/", "sibling%2f"]) {
    const escaped = { ...session, fetch, webId: `${ROOT}${path}profile/card#me` };
    expect(canHaveInbox(escaped)).toBe(false);
    await expect(setUpInbox(escaped, "requests")).rejects.toMatchObject({ problem: "profile" });
    await expect(inboxState(escaped, "requests")).rejects.toMatchObject({ problem: "profile" });
    await expect(turnOffInbox(escaped)).rejects.toMatchObject({ problem: "profile" });
  }
  expect(fetch).not.toHaveBeenCalled();
});

it.each([
  ["in another storage", "<#me> <http://www.w3.org/ns/ldp#inbox> <https://other.example/inbox/> ."],
  ["that is not a folder", "<#me> <http://www.w3.org/ns/ldp#inbox> </alice/inbox> ."],
  ["at the root of the storage", "<#me> <http://www.w3.org/ns/ldp#inbox> </alice/> ."],
  ["more than once", "<#me> <http://www.w3.org/ns/ldp#inbox> </alice/a/>, </alice/b/> ."],
])("leaves an inbox named %s alone", async (_, profile) => {
  const world = await person(profile);
  const before = await named(world);
  expect(await inboxState(world.session)).toBe("other");
  await expect(setUpInbox(world.session)).rejects.toMatchObject({ problem: "other" });
  await expect(turnOffInbox(world.session)).rejects.toMatchObject({ problem: "other" });
  expect(await named(world)).toEqual(before);
  expect(world.pod.has(INBOX)).toBe(false);
});

it.each([
  ["to read", everyone("Read")],
  ["to read what is in it", everyone("Read", `<${ACL}default> <${INBOX}>`)],
  ["to change", everyone("Write")],
  [
    "with one person",
    `<#bob> a <${ACL}Authorization>; <${ACL}agent> <${BOB}>; <${ACL}accessTo> <${INBOX}>; <${ACL}mode> <${ACL}Append> .`,
  ],
])("keeps the rules of a folder that is already shared %s", async (_, rules) => {
  const world = await person();
  await world.pod.fetch(INBOX, { method: "PUT", headers: { "content-type": "text/turtle" } });
  await world.pod.fetch(`${INBOX}.acl`, own(INBOX, rules));
  const before = await (await world.pod.fetch(`${INBOX}.acl`)).text();
  await expect(setUpInbox(world.session)).rejects.toMatchObject({
    problem: "shared",
    message: "The inbox folder in your storage is already shared in another way.",
  });
  expect(await (await world.pod.fetch(`${INBOX}.acl`)).text()).toBe(before);
  expect((await named(world)).inbox).toEqual([]);

  // The same folder, named by the app that shared it: turning it off would break that app.
  await world.pod.fetch(PROFILE, {
    method: "PUT",
    headers: { "content-type": "text/turtle" },
    body: `<#me> <http://www.w3.org/ns/ldp#inbox> <${INBOX}> .`,
  });
  expect(await inboxState(world.session)).toBe("other");
  await expect(turnOffInbox(world.session)).rejects.toMatchObject({ problem: "other" });
  expect((await named(world)).inbox).toEqual([INBOX]);
  expect(await (await world.pod.fetch(`${INBOX}.acl`)).text()).toBe(before);
});

it("is still known, and can be turned off, when the server stops answering halfway", async () => {
  const world = await person();
  let gone = false;
  const session = {
    ...world.session,
    fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
      if (gone) throw new TypeError("offline");
      return world.session.fetch(input, init);
    },
    publicFetch: async () => {
      gone = true;
      throw new TypeError("offline");
    },
  } as PodSession;
  await expect(setUpInbox(session)).rejects.toMatchObject({ problem: "failed" });
  await expect(inboxState(session)).rejects.toMatchObject({ problem: "failed" });
  gone = false;
  expect(await inboxState(session)).toBe("on");
  await turnOffInbox(session);
  expect((await notice(world.stranger)).ok).toBe(false);
  expect((await named(world)).inbox).toEqual([]);
});

it.each([
  ["Web Access Control", false],
  ["ACP", true],
])("is off when its folder was deleted, and can be turned on again (%s)", async (_, acp) => {
  const world = await person(`<#me> <http://www.w3.org/ns/ldp#inbox> <${INBOX}> .`);
  vi.stubGlobal("fetch", world.stranger);
  const session = {
    ...world.session,
    ...(acp
      ? { fetch: overAcp(world.session.fetch), publicFetch: overAcp(world.stranger) }
      : undefined),
  } as PodSession;
  expect(await inboxState(session)).toBe("off");
  await turnOffInbox(session);
  expect((await named(world)).inbox).toEqual([]);
  await setUpInbox(session);
  expect(await inboxState(session)).toBe("on");
});

it("says that it can't tell when the folder doesn't answer", async () => {
  const world = await person(`<#me> <http://www.w3.org/ns/ldp#inbox> <${INBOX}> .`);
  const session = {
    ...world.session,
    fetch: async (input: RequestInfo | URL, init?: RequestInit) =>
      String(input) === INBOX
        ? new Response(null, { status: 503 })
        : world.session.fetch(input, init),
  } as PodSession;
  await expect(inboxState(session)).rejects.toMatchObject({ problem: "failed" });
  await expect(turnOffInbox(session)).rejects.toMatchObject({ problem: "failed" });
  expect((await named(world)).inbox).toEqual([INBOX]);
});

it("carries on from a try that stopped before the new folder was closed to others", async () => {
  const world = await person();
  await world.pod.fetch(
    `${ROOT}.acl`,
    own(ROOT, everyone("Read", `<${ACL}accessTo> <${ROOT}>; <${ACL}default> <${ROOT}>`)),
  );
  await world.pod.fetch(INBOX, { method: "PUT", headers: { "content-type": "text/turtle" } });
  // Something in it that others can read by the same rules: not a folder to close unasked.
  const inside = { method: "PUT", headers: { "content-type": "text/turtle" }, body: "" };
  await world.pod.fetch(`${INBOX}list.ttl`, inside);
  await expect(setUpInbox(world.session)).rejects.toMatchObject({ problem: "shared" });
  expect((await world.stranger(`${INBOX}list.ttl`)).ok).toBe(true);
  await world.pod.fetch(`${INBOX}list.ttl`, { method: "DELETE" });
  await setUpInbox(world.session);
  expect((await world.stranger(INBOX)).ok).toBe(false);
  expect((await notice(world.stranger)).status).toBe(201);
});

it("closes a new folder that would have inherited other people's access", async () => {
  const world = await person();
  await world.pod.fetch(
    `${ROOT}.acl`,
    own(ROOT, everyone("Read", `<${ACL}accessTo> <${ROOT}>; <${ACL}default> <${ROOT}>`)),
  );
  await setUpInbox(world.session);
  expect((await world.stranger(INBOX)).ok).toBe(false);
  await notice(world.stranger);
  expect((await world.stranger(`${INBOX}hello.ttl`)).ok).toBe(false);
});

it.each([
  [
    "cannot confirm that the notice is private",
    async (input: RequestInfo | URL, init?: RequestInit) =>
      init?.method === "POST"
        ? new Response(null, {
            status: 201,
            headers: { location: new Headers(init.headers).get("slug") as string },
          })
        : new Response(null, { status: String(input) === INBOX ? 401 : 500 }),
  ],
  ["shows notices to strangers", async () => new Response("")],
  ["refuses strangers", async () => new Response(null, { status: 401 })],
  [
    "names a document somewhere else",
    async (_: RequestInfo | URL, init?: RequestInit) =>
      init?.method === "POST"
        ? new Response(null, { status: 201, headers: { location: PROFILE } })
        : new Response(null, { status: 401 }),
  ],
])("stays off when the server %s", async (_, publicFetch) => {
  const world = await person();
  const listener = heard();
  const session = { ...world.session, publicFetch } as PodSession;
  await expect(setUpInbox(session)).rejects.toMatchObject({ problem: "not-private" });
  // Whoever shows it looks again, as what was undone may not all have been.
  expect(listener).toHaveBeenCalledTimes(1);
  expect((await named(world)).inbox).toEqual([]);
  // It is closed again, and nothing outside the folder was touched.
  expect((await notice(world.stranger)).ok).toBe(false);
  expect(world.pod.has(PROFILE)).toBe(true);
});

it.each([
  [403, "profile"],
  [412, "failed"],
  [500, "failed"],
])("never opens the inbox when the profile answers %i", async (status, problem) => {
  const world = await person();
  const fetch: typeof globalThis.fetch = async (input, init) =>
    String(input) === PROFILE && !["GET", "HEAD"].includes(init?.method ?? "GET")
      ? new Response(null, { status })
      : world.session.fetch(input, init);
  const session = { ...world.session, fetch } as PodSession;
  await expect(setUpInbox(session)).rejects.toMatchObject({ problem });
  expect((await notice(world.stranger)).ok).toBe(false);
});

it("says what went wrong without the server's words", async () => {
  const world = await person();
  const failing = (at: string, method: string) =>
    ({
      ...world.session,
      fetch: async (input: RequestInfo | URL, init?: RequestInit) =>
        String(input) === at && (init?.method ?? "GET") === method
          ? new Response("secret", { status: 500 })
          : world.session.fetch(input, init),
    }) as PodSession;
  for (const run of [
    () => setUpInbox(failing(PROFILE, "GET")),
    () => setUpInbox(failing(INBOX, "PUT")),
    () => turnOffInbox(failing(PROFILE, "GET")),
  ]) {
    const error = await run().catch((cause) => cause);
    expect(error).toBeInstanceOf(InboxSetupError);
    expect(error.message).toBe("That didn't work. Try again.");
  }
});
