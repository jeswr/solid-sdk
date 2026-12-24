// AUTHORED-BY Claude Opus 5.6
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  MAX_SUMMARY_REQUESTS,
  readAppSummaries,
  shownCounts,
} from "../src/apps/home/lib/model/app-summaries";
import { domainStore, type HomeSession } from "../src/apps/home/state/use-domain-items";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { h, mount } from "./drive-ui-dom";
import { type Fixture, fixtureFetch, STORAGE } from "./home-model/fixtures";

const { current } = vi.hoisted(() => ({ current: { session: undefined as unknown } }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/home/financial",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("../src/apps/home/components/home-app", () => ({ useHomeSession: () => current.session }));

import { HomePage } from "../src/apps/home/components/home-page";

beforeEach(() => {
  localStorage.clear();
});
afterEach(() => vi.restoreAllMocks());

const folder = (...children: string[]) =>
  children.length
    ? `<> ldp:contains ${children.map((child) => `<${child}>`).join(", ")}.`
    : "<> a ldp:Container.";
const read = (fixtures: Record<string, Fixture>) => {
  const fetch = fixtureFetch(
    Object.fromEntries(Object.entries(fixtures).map(([path, body]) => [STORAGE + path, body])),
  );
  return { fetch, summaries: readAppSummaries(fetch, STORAGE) };
};

it("says what each app holds from folder listings alone", async () => {
  const { fetch, summaries } = read({
    "money/accounts/": folder("current.ttl"),
    "money/transactions/": folder("2026-10.ttl", "2026-11.ttl", ".sample-complete.ttl"),
    "money/budgets/": folder("2026-11.ttl"),
    "health/": folder("medications/", "workouts/", "diary/", "activity.ttl"),
    "health/medications/": folder("a.ttl"),
    "health/workouts/": folder("b.ttl"),
    "health/diary/": folder(),
    "contacts/people/": folder("1.ttl", "2.ttl"),
    "chat/rooms/": folder("a/", "b/", "index.ttl"),
    "mail/": folder("alice/", "attachments/"),
  });
  expect(await summaries).toEqual([
    {
      domain: "financial",
      app: "Money",
      href: "/money",
      text: "1 account, 2 months of transactions and budgets",
    },
    { domain: "body-health", app: "Health", href: "/health", text: "Medications and workouts" },
    { domain: "socials", app: "Contacts", href: "/contacts", text: "2 people" },
    { domain: "socials", app: "Chat", href: "/chat", text: "Conversations" },
    { domain: "socials", app: "Mail", href: "/mail", text: "1 mailbox" },
  ]);
  // A record is never opened, and a folder Health never made is not asked for.
  const asked = fetch.mock.calls.map(([url]) => String(url));
  expect(asked.every((url) => url.endsWith("/"))).toBe(true);
  expect(asked).not.toContain(`${STORAGE}health/conditions/`);
});

it("makes the same few requests however much the apps hold", async () => {
  const many = Array.from({ length: 3000 }, (_, index) => `${index}.ttl`);
  const { fetch, summaries } = read({
    "contacts/people/": folder(...many),
    "money/transactions/": folder(...many),
    "health/": folder(
      ...["observations", "medications", "workouts", "diary", "conditions"].map((id) => `${id}/`),
      ...["immunisations", "records", "doses"].map((id) => `${id}/`),
    ),
  });
  expect(await summaries).toContainEqual(expect.objectContaining({ text: "3,000 people" }));
  expect(fetch.mock.calls.length).toBe(MAX_SUMMARY_REQUESTS);
  expect(MAX_SUMMARY_REQUESTS).toBeLessThanOrEqual(15);
});

it("leaves out apps that hold nothing, and says when a folder could not be read", async () => {
  const { summaries } = read({
    "money/accounts/": folder(),
    "money/transactions/": 410,
    "contacts/people/": 503,
    "health/": new TypeError("offline"),
  });
  expect(await summaries).toEqual([
    { domain: "body-health", app: "Health", href: "/health" },
    { domain: "socials", app: "Contacts", href: "/contacts" },
  ]);
});

it("drops the item count where an app's own line says more", () => {
  const counts = new Map([
    ["socials", 3],
    ["documents", 2],
  ]);
  const apps = [{ domain: "socials", app: "Contacts", href: "/contacts", text: "45 people" }];
  expect([...shownCounts(counts, apps)]).toEqual([["documents", 2]]);
});

function sessionWith(paths: string[]) {
  const pod = createDemoPod({
    root: STORAGE,
    seed: ["profile/card", ...paths].map((path) => ({
      path,
      contentType: "text/turtle",
      body: "<#it> a <https://example.org/Thing>.",
    })),
  });
  const fetch = vi.fn(pod.fetch);
  const session = {
    mode: "solid",
    webId: `${STORAGE}profile/card#me`,
    displayName: "Alice",
    storageUrl: STORAGE,
    fetch,
    subscribe: () => () => {},
    reset: async () => {},
  } as unknown as HomeSession;
  return { pod, fetch, session };
}

it("keeps the last known line when a later read fails, until the app is known to be empty", async () => {
  const { pod, fetch, session } = sessionWith(["money/accounts/a.ttl"]);
  const store = domainStore(session);
  await store.refresh();
  const money = { domain: "financial", app: "Money", href: "/money", text: "1 account" };
  expect(store.getSnapshot().apps).toEqual([money]);
  fetch.mockImplementation(async (input, init) =>
    String(input).includes("/money/")
      ? new Response(null, { status: 503 })
      : pod.fetch(input, init),
  );
  await store.refresh();
  expect(store.getSnapshot().apps).toEqual([money]);
  fetch.mockImplementation(pod.fetch);
  await pod.fetch(`${STORAGE}money/accounts/a.ttl`, { method: "DELETE" });
  await store.refresh();
  expect(store.getSnapshot().apps).toEqual([]);
});

it.each([
  { failing: false, text: "1 account" },
  { failing: true, text: "Couldn't check what's here. Open Money to see it." },
])("never says Financial is empty while Money has data (failing: $failing)", async ({
  failing,
  text,
}) => {
  const { pod, fetch, session } = sessionWith(["money/accounts/a.ttl"]);
  if (failing)
    fetch.mockImplementation(async (input, init) =>
      String(input).includes("/money/")
        ? new Response(null, { status: 503 })
        : pod.fetch(input, init),
    );
  current.session = session;
  const view = await mount(h(HomePage, { domain: "financial" }));
  await vi.waitFor(() => expect(view.host.textContent).toContain(text));
  expect(view.host.textContent).not.toContain("Nothing here yet");
  expect(view.host.textContent).not.toContain("0 results");
  const card = view.host.querySelector(".hm-app-summary a");
  expect([card?.textContent, card?.getAttribute("href")]).toEqual(["Money", "/money"]);
  await view.unmount();
});

it("still says so when nothing is there", async () => {
  current.session = sessionWith([]).session;
  const view = await mount(h(HomePage, { domain: "financial" }));
  await vi.waitFor(() => expect(view.host.textContent).toContain("Nothing here yet"));
  await view.unmount();
});

it("neither lists nor asks for an app that the build leaves out", async () => {
  vi.stubEnv("NEXT_PUBLIC_SUITE_WITHOUT", "chat");
  try {
    const { fetch, summaries } = read({
      "contacts/people/": folder("1.ttl"),
      "chat/rooms/": folder("a/"),
    });
    expect((await summaries).map(({ app }) => app)).toEqual(["Contacts"]);
    expect(fetch.mock.calls.map(([url]) => String(url))).not.toContain(`${STORAGE}chat/rooms/`);
  } finally {
    vi.unstubAllEnvs();
  }
});
