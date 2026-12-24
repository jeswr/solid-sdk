// AUTHORED-BY Claude Opus 5.6
// Who can read and add comments, asked of a pod that enforces its rules the way real servers do.
import { newDeck, serializeDeck } from "@jeswr/solid-slides";
import { afterEach, expect, it, vi } from "vitest";
import { DocumentCommentStore } from "../../src/apps/docs/lib/model/comments";
import { CommentSharingAdapter } from "../../src/apps/slides/lib/comment-sharing";
import { CommentAccess, commentsFolder } from "../../src/apps/slides/lib/data/comment-access";
import type { PodSession } from "../../src/lib/session/pod-session";
import { ShareError, type SharingAdapter } from "../../src/shell/share/types";
import { VerifiedWacSharingAdapter } from "../../src/shell/share/verified-wac-adapter";
import { ALICE, BOB, createWacPod, overAcp, ROOT } from "../forms-pod";

const DECK = `${ROOT}slides/talk.ttl`;
const FOLDER = `${ROOT}slides/comments/talk/`;
const CAROL = "https://carol.example/profile/card#me";
const TTL = { "content-type": "text/turtle" };
const signal = new AbortController().signal;
const ANCHOR = { exact: "Slide 1", prefix: "", suffix: "", start: "a", end: "a" };

async function setup({ acp = false } = {}) {
  // Whoever asks from outside is told to sign in, as a private pod does.
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(null, { status: 401 })),
  );
  const pod = createWacPod();
  await pod.ready;
  const answer = {
    fail: undefined as ((method: string, url: string) => number | undefined) | undefined,
  };
  const over = acp ? overAcp(pod.as(ALICE)) : pod.as(ALICE);
  const session = {
    ...pod.session(),
    fetch: (async (input, init) => {
      const status = answer.fail?.(init?.method ?? "GET", String(input));
      return status ? new Response(null, { status }) : over(input, init);
    }) as typeof fetch,
  } as PodSession;
  await session.fetch(DECK, {
    method: "PUT",
    headers: TTL,
    body: await serializeDeck(DECK, newDeck()),
  });
  const access = new CommentAccess(session, DECK);
  const deck = new VerifiedWacSharingAdapter(session);
  const sharing = new CommentSharingAdapter(deck, access);
  const roles = async () =>
    Object.fromEntries((await sharing.load(DECK, signal)).people.map((p) => [p.webId, p.role]));
  const comments = (who: string) => new DocumentCommentStore(FOLDER, DECK, pod.as(who));
  const status = async (who: string | undefined, url: string, init?: RequestInit) =>
    (await pod.as(who)(url, init)).status;
  return { pod, access, sharing, deck, answer, roles, comments, status };
}
afterEach(() => vi.unstubAllGlobals());

it("keeps comments in a folder of their own beside the presentation", () => {
  expect(commentsFolder(DECK)).toBe(FOLDER);
  expect(commentsFolder(`${ROOT}work/a%20b`)).toBe(`${ROOT}work/comments/a%20b/`);
});

for (const acp of [false, true])
  it(`lets a commenter add comments, and change nothing else (${acp ? "ACP" : "WAC"})`, async () => {
    const { sharing, roles, comments, status } = await setup({ acp });
    await sharing.load(DECK, signal);
    await sharing.setPerson(DECK, BOB, "commenter");
    expect(await roles()).toEqual({ [ALICE]: "owner", [BOB]: "commenter" });
    const made = await comments(BOB).create("Is this right?", BOB, ANCHOR);
    await comments(ALICE).reply(made, "Yes.", ALICE);
    const [thread] = await comments(BOB).list();
    expect(thread?.replies.map(({ text }) => text)).toEqual(["Yes."]);
    expect(await status(BOB, DECK)).toBe(200);
    expect(await status(BOB, DECK, { method: "DELETE" })).toBe(403);
    expect(await status(BOB, made.url, { method: "DELETE" })).toBe(403);
    expect(await status(CAROL, FOLDER)).toBe(403);
    expect(await status(undefined, FOLDER)).toBe(401);

    // As an editor they can resolve it; removed, they see neither.
    await sharing.setPerson(DECK, BOB, "editor");
    expect(await roles()).toMatchObject({ [BOB]: "editor" });
    await comments(BOB).setResolved(made, true, BOB);
    await sharing.setPerson(DECK, BOB, null);
    expect(await roles()).toEqual({ [ALICE]: "owner" });
    for (const url of [DECK, FOLDER, made.url]) expect(await status(BOB, url)).toBe(403);
    expect(await comments(ALICE).list()).toHaveLength(1);
  });

it("doesn't show comments to viewers, or to people with the link", async () => {
  const { sharing, roles, access, comments, status } = await setup();
  await access.start();
  await sharing.load(DECK, signal);
  await sharing.setPerson(DECK, BOB, "viewer");
  // Nobody to let in yet, so there is no folder until someone comments.
  expect(await status(ALICE, FOLDER)).toBe(404);
  await comments(ALICE).create("To self", ALICE, ANCHOR);
  await sharing.setGeneral(DECK, { mode: "link", role: "viewer" });
  expect(await roles()).toMatchObject({ [BOB]: "viewer" });
  expect(await status(undefined, DECK)).toBe(200);
  for (const who of [BOB, undefined]) expect([401, 403]).toContain(await status(who, FOLDER));
});

it("counts someone given only reading some other way as neither", async () => {
  const { access, sharing, status, pod } = await setup();
  await sharing.load(DECK, signal);
  await sharing.setPerson(DECK, BOB, "commenter");
  await pod.as(ALICE)(`${FOLDER}.acl`, {
    method: "PUT",
    headers: TTL,
    body: `@prefix acl: <http://www.w3.org/ns/auth/acl#>.
      <#a> a acl:Authorization; acl:agent <${ALICE}>; acl:accessTo <${FOLDER}>; acl:default <${FOLDER}>; acl:mode acl:Read, acl:Write, acl:Control.
      <#b> a acl:Authorization; acl:agent <${BOB}>; acl:accessTo <${FOLDER}>; acl:mode acl:Read.`,
  });
  expect(await access.read()).toEqual(new Map());
  expect(await status(BOB, FOLDER)).toBe(200);
});

it("keeps everyone else's role when one person's changes", async () => {
  const { sharing, roles } = await setup();
  await sharing.load(DECK, signal);
  await sharing.setPerson(DECK, BOB, "commenter");
  await sharing.setPerson(DECK, CAROL, "editor");
  await sharing.setPerson(DECK, CAROL, "commenter");
  expect(await roles()).toEqual({ [ALICE]: "owner", [BOB]: "commenter", [CAROL]: "commenter" });
  await sharing.setPerson(DECK, BOB, "viewer");
  expect(await roles()).toEqual({ [ALICE]: "owner", [BOB]: "viewer", [CAROL]: "commenter" });
});

it("lets the editors of a presentation shared earlier see its first comment", async () => {
  const { access, deck, comments, status } = await setup();
  await deck.load(DECK, signal);
  await deck.setPerson(DECK, BOB, "editor");
  await deck.setPerson(DECK, CAROL, "viewer");
  await access.start();
  await comments(ALICE).create("Have a look", ALICE, ANCHOR);
  expect(await comments(BOB).list()).toHaveLength(1);
  expect(await status(CAROL, FOLDER)).toBe(403);
  await access.start();
  expect(await access.read()).toEqual(new Map([[BOB, "editor"]]));
});

it("takes the comments away first, so a removal that fails can be done again", async () => {
  const { sharing, answer, roles, status } = await setup();
  await sharing.load(DECK, signal);
  await sharing.setPerson(DECK, BOB, "editor");
  answer.fail = (method, url) => (method === "PUT" && url === `${DECK}.acl` ? 500 : undefined);
  await expect(sharing.setPerson(DECK, BOB, null)).rejects.toThrow();
  answer.fail = undefined;
  expect(await status(BOB, FOLDER)).toBe(403);
  expect(await roles()).toMatchObject({ [BOB]: "editor" });
  await sharing.setPerson(DECK, BOB, null);
  expect(await roles()).toEqual({ [ALICE]: "owner" });
});

it("only removes people while access to the comments can't be checked, and says who is left", async () => {
  const { sharing, answer, access, roles } = await setup();
  await sharing.load(DECK, signal);
  await sharing.setPerson(DECK, BOB, "commenter");
  answer.fail = (_, url) => (url.startsWith(FOLDER) ? 503 : undefined);
  expect((await sharing.load(DECK, signal)).grantDisabledReason).toContain("comments");
  await expect(sharing.setPerson(DECK, CAROL, "viewer")).rejects.toMatchObject({
    code: "dependents-unavailable",
  });
  await sharing.setPerson(DECK, BOB, null);
  // Named at once, not only when the comments can be read again.
  expect((await sharing.load(DECK, signal)).updateWarning).toContain(BOB);
  answer.fail = undefined;
  expect((await sharing.load(DECK, signal)).updateWarning).toContain(BOB);
  await sharing.setPerson(DECK, CAROL, "viewer");
  expect((await sharing.load(DECK, signal)).updateWarning).toBeUndefined();
  expect(await access.read()).toEqual(new Map());
  expect(await roles()).toEqual({ [ALICE]: "owner", [CAROL]: "viewer" });
});

it("says why the comments' access couldn't be written", async () => {
  const { access, answer } = await setup();
  const give = () => access.write(new Map([[BOB, "commenter"]]));
  const refuse = (method: string, url: string, status: number) => {
    answer.fail = (m, u) => (m === method && u === url ? status : undefined);
  };
  for (const [method, url, status, code] of [
    ["HEAD", FOLDER, 403, "forbidden"],
    ["HEAD", FOLDER, 500, "network"],
    ["PUT", FOLDER, 403, "forbidden"],
    ["PUT", FOLDER, 500, "network"],
    ["GET", `${FOLDER}.acl`, 500, "unsupported"],
    ["PUT", `${FOLDER}.acl`, 412, "conflict"],
    ["PUT", `${FOLDER}.acl`, 403, "forbidden"],
    ["PUT", `${FOLDER}.acl`, 500, "network"],
  ] as const) {
    refuse(method, url, status);
    await expect(give(), `${method} ${url} ${status}`).rejects.toMatchObject({ code });
  }
  answer.fail = undefined;
  await give();
  expect(await access.read()).toEqual(new Map([[BOB, "commenter"]]));
});

it("goes on when another window made the folder first, and stops when the dialog gives up", async () => {
  const { access, answer, sharing, comments, pod } = await setup();
  await comments(ALICE).create("First", ALICE, ANCHOR);
  let asked = 0;
  answer.fail = (method, url) =>
    (url === FOLDER && ((method === "HEAD" && !asked++ && 404) || (method === "PUT" && 409))) ||
    undefined;
  await access.write(new Map([[BOB, "editor"]]));
  answer.fail = undefined;
  expect(await access.read()).toEqual(new Map([[BOB, "editor"]]));
  const controller = new AbortController();
  answer.fail = (_, url) => {
    if (!url.startsWith(FOLDER)) return undefined;
    controller.abort();
    return 503;
  };
  await expect(sharing.load(DECK, controller.signal)).rejects.toMatchObject({ name: "AbortError" });
  expect(pod.pod.has(FOLDER)).toBe(true);
});

it("adds to what the presentation's own sharing already warns about", async () => {
  const inner: SharingAdapter = {
    load: async () => ({
      people: [],
      general: { mode: "restricted" },
      canManage: true,
      updateWarning: "Pictures too.",
      grantDisabledReason: "Not now.",
    }),
    setPerson: async () => {},
    setGeneral: async () => {},
  };
  const read = vi.fn(async () => new Map([[BOB, "commenter" as const]]));
  const sharing = new CommentSharingAdapter(inner, { read, write: async () => {} });
  expect((await sharing.load(DECK, signal)).updateWarning).toMatch(/^Pictures too\. Some people/);
  read.mockRejectedValue(new ShareError("network"));
  expect((await sharing.load(DECK, signal)).grantDisabledReason).toBe("Not now.");
});

it("finishes a comments folder that an earlier attempt left without rules of its own", async () => {
  const { access, deck, answer, comments, status } = await setup();
  await deck.load(DECK, signal);
  await deck.setPerson(DECK, BOB, "editor");
  answer.fail = (method, url) => (method === "PUT" && url.endsWith(".acl") ? 500 : undefined);
  await expect(access.start()).rejects.toThrow();
  answer.fail = undefined;
  // The folder is there by now, which used to count as done and left the editor without access.
  await access.start();
  expect([...(await access.read())]).toEqual([[BOB, "editor"]]);
  await comments(BOB).create("Now I can", BOB, ANCHOR);
  expect(await status(CAROL, FOLDER)).toBe(403);
});
it("doesn't let someone back in who was removed from the comments meanwhile", async () => {
  const { access, pod } = await setup();
  await access.write(new Map([[BOB, "commenter"]]));
  const roles = new Map(await access.read());
  await new CommentAccess(pod.session() as PodSession, DECK).write(new Map());
  await expect(access.write(roles.set(CAROL, "commenter"))).rejects.toMatchObject({
    code: "conflict",
  });
  expect([...(await access.read()).keys()]).toEqual([]);
});
