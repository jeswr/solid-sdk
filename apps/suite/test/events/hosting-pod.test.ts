// AUTHORED-BY GPT-6.3 Astra
import { EVENT_STATUS, hostingId } from "@jeswr/solid-events";
import { expect, it } from "vitest";
import { hostingAccount } from "../../src/apps/events/state/hosting";
import { createDemoPod } from "../../src/lib/demo-pod/pod";
import { buildDemoSeed, DEMO_ROOT, DEMO_WEBID } from "../../src/lib/demo-pod/seed";
import type { PodSession } from "../../src/lib/session/pod-session";
import "../drive-ui-dom";

it("a hosted draft uses the demo pod's real owner policy and never writes a calendar or an ordinary event", async () => {
  const now = Date.now();
  const pod = createDemoPod({ root: DEMO_ROOT, seed: await buildDemoSeed(now) });
  const writes: string[] = [];
  const session: PodSession = {
    mode: "demo",
    webId: DEMO_WEBID,
    storageUrl: DEMO_ROOT,
    displayName: "Alice",
    subscribe: pod.subscribe,
    reset: async () => {},
    fetch: async (input, init) => {
      if (!["GET", "HEAD", "OPTIONS"].includes(init?.method ?? "GET"))
        writes.push(input instanceof Request ? input.url : String(input));
      return pod.fetch(input, init);
    },
  };
  const account = hostingAccount(session);
  if (!account) throw Error("No host account");
  const { repo } = account;
  expect(await repo.list()).toEqual({ events: [], unavailable: [] });
  const id = hostingId();
  const draft = await repo.create(
    {
      name: "Winter walks",
      startDate: new Date(now + 86_400_000),
      organizer: DEMO_WEBID,
      eventStatus: EVENT_STATUS.scheduled,
      visibility: "invitees",
      guestListVisible: false,
      publication: "draft",
      created: new Date(now),
      modified: new Date(now),
    },
    id,
  );
  const named = await repo.change(draft, {
    operation: "guest",
    suggestedGuest: "https://carol.demo.pod/profile/card#me",
  });
  const published = await repo.change(named, { operation: "publish" });
  const invited = await repo.change(published, {
    operation: "offer",
    webId: "https://bob.demo.pod/profile/card#me",
    duties: ["edit"],
  });
  expect(invited.log.assignments[0]?.stage).toBe("offered");
  expect((await repo.list()).events[0]?.url).toBe(invited.url);
  const privateAgain = await repo.change(invited, { operation: "withdraw" });
  expect(privateAgain.log.assignments[0]?.stage).toBe("ended");
  await repo.delete(privateAgain);
  expect(await repo.list()).toEqual({ events: [], unavailable: [] });
  expect(
    writes.filter(
      (url) => !url.startsWith(`${DEMO_ROOT}hosted/`) && !url.includes("privateTypeIndex"),
    ),
  ).toEqual([]);
}, 30000);
