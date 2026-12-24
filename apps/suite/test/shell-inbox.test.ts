// AUTHORED-BY Claude Opus 5.6
// The inbox an account gets when its owner first needs answers from other people.
import { expect, it, vi } from "vitest";
import type { PodSession } from "../src/lib/session/pod-session";
import { ensureInbox, hasInbox } from "../src/shell/share/inbox";
import { ALICE, BOB, createWacPod, ROOT } from "./forms-pod";

const PROFILE = `${ROOT}profile/card`;
const turtle = { "content-type": "text/turtle" };
async function world(profile = "") {
  const made = createWacPod();
  await made.ready;
  await made.pod.fetch(PROFILE, {
    method: "PUT",
    headers: turtle,
    body: `@prefix foaf: <http://xmlns.com/foaf/0.1/>. @prefix ldp: <http://www.w3.org/ns/ldp#>.
<${ALICE}> foaf:name "Alice". ${profile}`,
  });
  return { ...made, session: made.session() };
}
const profileText = async (made: Awaited<ReturnType<typeof world>>) =>
  (await made.pod.fetch(PROFILE)).text();
const read = (fetcher: typeof fetch, url: string) => fetcher(url).then(({ status }) => status);

it("makes an inbox anyone may add to and only its owner can read", async () => {
  const made = await world();
  expect(await hasInbox(made.session)).toBe(false);
  expect(await ensureInbox(made.session)).toBe(true);
  expect(await hasInbox(made.session)).toBe(true);
  const inbox = `${ROOT}inbox/`;
  expect(await profileText(made)).toContain("ldp#inbox");
  expect(await profileText(made)).toContain("Alice");
  // A stranger and someone signed in elsewhere can add, and nothing else.
  for (const visitor of [made.as(), made.as(BOB)]) {
    const sent = await visitor(inbox, { method: "POST", headers: turtle, body: "" });
    expect(sent.status).toBe(201);
    const message = new URL(sent.headers.get("location") as string, inbox).href;
    expect(await read(visitor, inbox)).toBeGreaterThanOrEqual(401);
    expect(await read(visitor, message)).toBeGreaterThanOrEqual(401);
    expect((await visitor(message, { method: "DELETE" })).status).toBeGreaterThanOrEqual(401);
    expect(
      (await visitor(message, { method: "PUT", headers: turtle, body: "" })).status,
    ).toBeGreaterThanOrEqual(401);
    expect(await read(made.as(ALICE), message)).toBe(200);
  }
  // Nothing else in the storage opened up.
  expect(await read(made.as(BOB), PROFILE)).toBe(403);
});

it("never changes a profile that names an inbox", async () => {
  const made = await world(`<${ALICE}> ldp:inbox <${ROOT}mail/in/>.`);
  const before = await profileText(made);
  expect(await ensureInbox(made.session)).toBe(true);
  expect(await profileText(made)).toBe(before);
  expect(made.requests.filter(({ method }) => method !== "GET")).toEqual([]);
});

it("leaves a folder that is already in use alone", async () => {
  const made = await world();
  await made.pod.fetch(`${ROOT}inbox/letters.txt`, { method: "PUT", body: "Private" });
  expect(await ensureInbox(made.session)).toBe(true);
  expect(await read(made.as(BOB), `${ROOT}inbox/letters.txt`)).toBe(403);
  expect(
    (await made.as(BOB)(`${ROOT}inbox/`, { method: "POST", headers: turtle, body: "" })).status,
  ).toBe(403);
  expect(await profileText(made)).toMatch(/inbox-[0-9a-f]{8}\//);
});

it("names no inbox when its rules couldn't be set, and leaves nothing open", async () => {
  const made = await world();
  const session = {
    ...made.session,
    fetch: (async (input, init) =>
      String(input).endsWith("inbox/.acl") &&
      init?.method === "PUT" &&
      String(init.body).includes("Agent>")
        ? new Response(null, { status: 500 })
        : made.session.fetch(input, init)) as typeof fetch,
  } as PodSession;
  expect(await ensureInbox(session)).toBe(false);
  expect(await profileText(made)).not.toContain("ldp#inbox");
  expect(
    (await made.as(BOB)(`${ROOT}inbox/`, { method: "POST", headers: turtle, body: "" })).status,
  ).toBeGreaterThanOrEqual(401);
  // Another try can work.
  expect(await ensureInbox(made.session)).toBe(true);
});

it("takes the rules back when the server lets visitors read the folder after all", async () => {
  const made = await world();
  const session = {
    ...made.session,
    publicFetch: (async () => new Response("")) as typeof fetch,
  } as PodSession;
  expect(await ensureInbox(session)).toBe(false);
  expect(await profileText(made)).not.toContain("ldp#inbox");
  expect(
    (await made.as(BOB)(`${ROOT}inbox/`, { method: "POST", headers: turtle, body: "" })).status,
  ).toBe(403);
});

it("keeps an inbox that another tab named in the meantime", async () => {
  const made = await world();
  let reads = 0;
  const session = {
    ...made.session,
    fetch: (async (input, init) => {
      if (String(input) === PROFILE && !init?.method && ++reads === 2)
        await made.pod.fetch(PROFILE, {
          method: "PUT",
          headers: turtle,
          body: `<${ALICE}> <http://www.w3.org/ns/ldp#inbox> <${ROOT}other/>.`,
        });
      return made.session.fetch(input, init);
    }) as typeof fetch,
  } as PodSession;
  expect(await ensureInbox(session)).toBe(true);
  expect(await profileText(made)).toContain("other/");
  expect(await profileText(made)).not.toContain("alice/inbox/");
});

it("makes nothing for a profile kept elsewhere, the demo or an extension", async () => {
  const made = await world();
  const publicFetch = vi.fn<typeof fetch>(
    async () => new Response(`<${BOB}> a <#Person>.`, { headers: turtle }),
  );
  const elsewhere = { ...made.session, webId: BOB, publicFetch } as PodSession;
  expect(await ensureInbox(elsewhere)).toBe(false);
  // The profile is read without the account's sign-in, and nothing is written.
  expect(publicFetch).toHaveBeenCalled();
  expect(made.requests).toEqual([]);
  expect(await hasInbox(elsewhere)).toBe(false);
  expect(await ensureInbox({ ...made.session, mode: "demo", fetch: vi.fn() } as never)).toBe(true);
  expect(await ensureInbox({ ...made.session, mode: "extension", fetch: vi.fn() } as never)).toBe(
    false,
  );
});

it("runs once for callers at the same time, and says when it can't tell", async () => {
  const made = await world();
  await Promise.all([ensureInbox(made.session), ensureInbox(made.session)]);
  expect(
    made.requests.filter(({ method, url }) => method === "PUT" && url === `${ROOT}inbox/`),
  ).toHaveLength(1);
  const down = (async () => new Response(null, { status: 503 })) as typeof fetch;
  expect(await hasInbox({ ...made.session, fetch: down } as PodSession)).toBeUndefined();
  expect(await ensureInbox({ ...made.session, fetch: down } as PodSession)).toBe(false);
});
