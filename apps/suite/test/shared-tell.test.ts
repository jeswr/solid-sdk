// @vitest-environment jsdom
// AUTHORED-BY Claude Opus 5.6
import type { Notify } from "@jeswr/pod-access/notify";
import { sharedItemsFromInbox } from "@jeswr/suite-sdk/shared";
import { expect, it, vi } from "vitest";
import type { PodSession } from "../src/lib/session/pod-session";
import { canTell, MESSAGE_LIMIT, tellShared } from "../src/lib/shared/tell";

const ME = "https://alice.example/profile/card#me";
const BOB = "https://bob.example/profile/card#me";
const CAROL = "https://carol.example/profile/card#me";
const URL_ = "https://alice.example/docs/plan.ttl";
const session = {
  mode: "solid",
  webId: ME,
  storageUrl: "https://alice.example/",
  fetch: vi.fn(),
  publicFetch: vi.fn(),
} as unknown as PodSession;
const shared = { url: URL_, name: "Spring\n plan", role: "Editor", people: [BOB, CAROL] };

it("tells each person what was shared, without the account, and says who wasn't told", async () => {
  const notify = vi.fn<Notify>(async (webId) => {
    if (webId === CAROL) throw new Error("offline");
    return { delivered: true } as Awaited<ReturnType<Notify>>;
  });
  const notifier = vi.fn(() => notify);
  const message = `  Have a look\n${"x".repeat(MESSAGE_LIMIT)}`;
  expect(await tellShared(session, { ...shared, message }, notifier)).toEqual([CAROL]);
  const [options] = notifier.mock.calls[0] as unknown as [{ fetch: typeof fetch }];
  expect(options).toMatchObject({ webId: ME, ownStorageRoots: ["https://alice.example/"] });
  await options.fetch(BOB);
  expect((session as { publicFetch: unknown }).publicFetch).toHaveBeenCalledWith(BOB, undefined);
  expect(session.fetch).not.toHaveBeenCalled();
  const sent = notify.mock.calls[0]?.[1];
  expect(sent).toMatchObject({ actor: ME, object: URL_, summary: "Shared with you as Editor" });
  expect(sent?.content).toBe(`Spring plan\nHave a look\n${"x".repeat(MESSAGE_LIMIT - 12)}`);
  // The person's own list reads the name from it, not the message.
  expect(
    sharedItemsFromInbox([{ ...sent, url: "https://bob.example/inbox/1" } as never])[0],
  ).toMatchObject({ name: "Spring plan", role: "Editor", sharedBy: ME });
});

it("sends the name alone when there is no message", async () => {
  const notify = vi.fn<Notify>(async () => ({ delivered: false }) as never);
  expect(await tellShared(session, { ...shared, message: "  " }, () => notify)).toEqual([
    BOB,
    CAROL,
  ]);
  expect(notify.mock.calls[0]?.[1].content).toBe("Spring plan");
});

it("finds an inbox that was turned on since the last share", async () => {
  let inbox = "";
  const publicFetch = vi.fn<typeof fetch>(async (_, init) =>
    init?.method === "POST"
      ? new Response(null, { status: 201 })
      : new Response(`<${BOB}> <http://xmlns.com/foaf/0.1/name> "Bob" . ${inbox}`, {
          headers: { "content-type": "text/turtle" },
        }),
  );
  const mine = { ...session, publicFetch } as PodSession;
  const share = { ...shared, people: [BOB] };
  expect(await tellShared(mine, share)).toEqual([BOB]);
  inbox = `<${BOB}> <http://www.w3.org/ns/ldp#inbox> <https://bob.example/inbox/> .`;
  expect(await tellShared(mine, share)).toEqual([]);
});

it("tells nobody from the demo", async () => {
  const demo = { ...session, mode: "demo" } as PodSession;
  const notifier = vi.fn();
  expect([canTell(undefined), canTell(demo), canTell(session)]).toEqual([false, false, true]);
  expect(await tellShared(demo, shared, notifier)).toEqual([BOB, CAROL]);
  expect(notifier).not.toHaveBeenCalled();
});
