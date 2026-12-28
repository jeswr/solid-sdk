// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
import { parseRdf } from "@jeswr/fetch-rdf";
import { listRequests } from "@jeswr/pod-access/requests-solid";
import { NS } from "@jeswr/suite-vocab";
import { DataFactory } from "n3";
import { expect, it, vi } from "vitest";
import { dateLocale, setDateLocale } from "../src/lib/dates";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/seed";
import { buildDemoStory } from "../src/lib/demo-pod/story";
import { PEOPLE } from "../src/lib/demo-pod/story/facts";
import { decodeRef } from "../src/lib/refs";
import { createDemoNotificationSource } from "../src/shell/notifications/demo-source";
import { storyNotifications } from "../src/shell/notifications/demo-story";

it("shows the chosen clock on an existing reminder without making it unread", async () => {
  const before = dateLocale();
  const demo = createDemoNotificationSource(new Date(2026, 11, 24), true, storyNotifications);
  const changed = vi.fn();
  const stop = demo.subscribe?.(changed);
  try {
    const read = async () =>
      (await demo.list(new AbortController().signal)).find((item) => item.id === "demo-task");
    setDateLocale("en-GB-u-hc-h23");
    expect((await read())?.body).toBe("Due 24 Dec 2026 at 18:00");
    await demo.markRead?.(["demo-task"]);
    changed.mockClear();
    setDateLocale("en-GB-u-hc-h12");
    expect(changed).toHaveBeenCalledTimes(1);
    expect(await read()).toMatchObject({
      read: true,
      body: expect.stringMatching(/^Due 24 Dec 2026 at 6:00\spm$/u),
    });
    stop?.();
    setDateLocale("en-GB");
    expect(changed).toHaveBeenCalledTimes(1);
  } finally {
    stop?.();
    setDateLocale(before);
  }
});

it("only notifies the demo about things that are in its pod, and links to each of them", async () => {
  const now = Date.now();
  const pod = createDemoPod({ root: DEMO_ROOT, snapshot: await buildDemoStory(now) });
  const items = storyNotifications(new Date(now), true);
  expect(items.filter((item) => !item.read)).toHaveLength(4);
  const known = new Set<string>(Object.values(PEOPLE).map(({ webId }) => webId));
  const announced = async (object: string) => {
    for (const [url, { body, contentType }] of pod.snapshot().resources) {
      if (!url.startsWith(`${DEMO_ROOT}inbox/shared-`) || url.endsWith(".acl")) continue;
      const data = await parseRdf(new TextDecoder().decode(body), contentType, { baseIRI: url });
      if (!data.match(null, null, DataFactory.namedNode(object)).size) continue;
      const value = (name: string) =>
        [...data.match(null, DataFactory.namedNode(NS.AS + name))][0]?.object.value;
      return { actor: value("actor"), content: value("content"), published: value("published") };
    }
  };
  const requests = await listRequests({ fetch: pod.fetch, webId: DEMO_WEBID, storage: DEMO_ROOT });
  for (const item of items) {
    // The tray links to a request; it never expands a form (cross-app finding 18).
    expect(item.request, item.title).toBeUndefined();
    expect(item.createdAt.getTime(), item.title).toBeLessThan(now);
    const url = new URL(item.href ?? "", "https://suite.example");
    if (item.kind === "access-request") {
      expect(url.pathname).toBe("/permissions/requests");
      const request = requests.find((entry) => entry.id === url.searchParams.get("request"));
      expect(request).toMatchObject({ status: "pending", requester: item.actor?.webId });
      expect(Date.parse(request && "created" in request ? (request.created ?? "") : "")).toBe(
        item.createdAt.getTime(),
      );
      continue;
    }
    if (item.actor) expect(known, item.title).toContain(item.actor.webId);
    if (item.kind === "shared") {
      // A document opens in Docs; Drive checks a spreadsheet first and passes it on to Sheets.
      if (item.id === "demo-share") expect(url.pathname).toMatch(/^\/docs\/d\//);
      else {
        expect(url.pathname, item.title).toMatch(/^\/drive\/f\//);
        expect(url.search).toBe("?from=announced");
      }
      expect(await announced(item.target?.id ?? ""), item.title).toEqual({
        actor: item.actor?.webId,
        content: item.body,
        published: item.createdAt.toISOString(),
      });
      expect(decodeRef(url.pathname.split("/")[3] as string)).toBe(item.target?.id);
      continue;
    }
    expect(url.pathname, item.title).toBe("/tasks/inbox");
    const task = decodeRef(url.searchParams.get("task") ?? "").split("#")[0] as string;
    const stored = await (await pod.fetch(task)).text();
    expect(stored, item.title).toContain(item.target?.title);
    if (item.kind !== "comment") continue;
    const comments = `${task.slice(0, task.lastIndexOf("/"))}/comments/`;
    const listing = await (await pod.fetch(comments)).text();
    const files = [...listing.matchAll(/<([^>]*\.ttl)>/g)].map(([, path]) => path as string);
    const texts = await Promise.all(
      files.map(async (path) => (await pod.fetch(new URL(path, comments).href)).text()),
    );
    expect(texts.join("\n"), item.title).toContain(item.body);
  }
});

it("leaves the access request out where there is no page to answer it on", () => {
  const kinds = storyNotifications(new Date()).map((item) => item.kind);
  expect(kinds.length).toBeGreaterThan(0);
  expect(kinds).not.toContain("access-request");
});
