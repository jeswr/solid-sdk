// AUTHORED-BY Claude Sonnet 5.5
import { buildDocument } from "@/apps/docs/lib/model/document";
import { serializeTurtle } from "@/apps/docs/lib/model/rdf-io";
import { serializeWorkbook, workbookLayout } from "@/apps/sheets/lib/model/rdf";
import { serializeSnapshot } from "@/apps/sheets/lib/model/snapshot";
import { serialize } from "@/apps/tasks/lib/model/rdf";
import { createTracker } from "@/apps/tasks/lib/model/tracker";
import { FRIENDS_ROOT } from "./constants";
import type { DemoSeedFile } from "./pod";

/**
 * The fictional friends' pod ({@link FRIENDS_ROOT}): the resources that the demo user's inbox
 * announces as shared with them. It is outside the demo user's own storage and served
 * read-only by the browser demo, so previews of these shares open. Fictional people only.
 */
export async function seedFriendsPod(now: number): Promise<DemoSeedFile[]> {
  const root = FRIENDS_ROOT;
  const friend = `${root}profile/card#me`;
  const taskUrl = `${root}tasks/projects/weekend-plans.ttl`;
  const sheetUrl = `${root}sheets/trip-budget/`;
  const file = (
    path: string,
    body: string | Uint8Array,
    contentType = "text/turtle",
  ): DemoSeedFile => ({
    path,
    body,
    contentType,
    modified: now,
  });
  const files: DemoSeedFile[] = [
    file(
      "docs/launch.ttl",
      await serializeTurtle(
        buildDocument(`${root}docs/launch.ttl`, {
          title: "Launch plan",
          body: "<h2>Before the launch</h2><ul><li><p>Read every page aloud once</p></li><li><p>Ask two people who have never seen it to try it</p></li></ul><h2>On the day</h2><p>Open it together at ten, and keep the afternoon free for questions.</p>",
          creator: friend,
          now: new Date(now),
        }),
      ),
    ),
  ];
  const tracker = createTracker(
    taskUrl,
    "Weekend plans",
    taskUrl.replace(/\.ttl$/, "/"),
    [friend],
    new Date(now),
  );
  files.push(
    file("tasks/projects/weekend-plans.ttl", await serialize(tracker.dataset)),
    file("tasks/projects/weekend-plans/", ""),
  );
  const layout = workbookLayout(sheetUrl);
  // A native workbook snapshot fixture; no spreadsheet engine needs to boot while seeding.
  const snapshot = {
    id: "demo-trip-budget",
    name: "Trip budget",
    appVersion: "1.2.0",
    locale: "enUS",
    styles: {},
    sheetOrder: ["sheet1"],
    sheets: {
      sheet1: {
        id: "sheet1",
        name: "Budget",
        rowCount: 1000,
        columnCount: 26,
        cellData: {
          "0": { "0": { v: "Item", t: 1 }, "1": { v: "Cost", t: 1 } },
          "1": { "0": { v: "Train", t: 1 }, "1": { v: 45, t: 2 } },
          "2": { "0": { v: "Lunch", t: 1 }, "1": { v: 20, t: 2 } },
        },
      },
    },
  };
  files.push(
    file(
      layout.index.slice(root.length),
      await serializeWorkbook(sheetUrl, {
        title: "Trip budget",
        creator: friend,
        created: new Date(now),
        modified: new Date(now),
        sheets: [{ number: 1, name: "Budget" }],
      }),
    ),
    file(layout.snapshot.slice(root.length), serializeSnapshot(snapshot), "application/json"),
  );
  // Loaded on demand: these models are only needed when this pod is first served.
  const [{ buildCalendar, serializeDataset }, { deckFromMarkdown, serializeDeck }] =
    await Promise.all([import("../../apps/calendar/lib/model"), import("@jeswr/solid-slides")]);
  const deck = deckFromMarkdown(
    `# A seed library for Little Lantern
Borrow a packet in spring, bring one back in autumn
---
# How it works
- Take what you will sow this season
- Let a few plants go to seed
- Dry, label and return them
---
# What we need to start
- A cool, dry cupboard
- Paper envelopes and a marker
- Two people to look after it`,
  );
  deck.theme = "warm";
  deck.created = new Date(now);
  deck.modified = new Date(now);
  const deckPath = "slides/seed-library.ttl";
  files.push(file(deckPath, await serializeDeck(`${root}${deckPath}`, deck)));
  files.push(
    file(
      "calendar/work.ttl",
      await serializeDataset(buildCalendar(`${root}calendar/work.ttl`, { title: "Team calendar" })),
    ),
  );
  const { friendsList } = await import("../../apps/music/demo/shared");
  for (const { path, body, type } of await friendsList(root)) files.push(file(path, body, type));
  return files;
}
