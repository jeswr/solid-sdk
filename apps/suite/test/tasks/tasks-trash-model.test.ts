// AUTHORED-BY GPT-6.3 Astra
import { describe, expect, it } from "vitest";
import { NS, node, Store, serialize } from "../../src/apps/tasks/lib/model/rdf";
import { createTask } from "../../src/apps/tasks/lib/model/task";
import { createTracker } from "../../src/apps/tasks/lib/model/tracker";
import {
  isExpired,
  originalProject,
  readTrashCopy,
  TooLargeForTrash,
  trashCopy,
  trashedProjectNames,
  trashFolder,
  trashName,
} from "../../src/apps/tasks/lib/model/trash";
import { now, storage, webId } from "./pod";

const projects = `${storage}tasks/projects/`;
const folder = trashFolder(projects);
const project = `${projects}home.ttl`;
const task = `${projects}home/one.ttl`;
const url = `${folder}test.ttl`;
const details = { deletedBy: webId, deletedAt: now, title: "One" };
const main = { url: task, dataset: createTask(task, { title: "One", state: "open" }) };
const tracker = {
  url: project,
  dataset: createTracker(project, "Home", `${projects}home/`, [webId], now).dataset,
};

describe("the contents of a copy", () => {
  it("keeps project names, including an imported one with a dot, apart from task copies", () => {
    expect(trashName(project, projects, "abc")).toBe("home.abc.ttl");
    expect(trashName(task, projects, "abc")).toBe("abc.ttl");
    expect(trashedProjectNames([`${folder}a.b.1.ttl`, "home.2.ttl", "3.ttl", "test.md"])).toEqual([
      "a.b",
      "home",
    ]);
    expect(isExpired(new Date(0))).toBe(true);
  });

  it.each([
    "https://someone.test/home.ttl",
    `${projects}home/../else.ttl`,
    `${projects}home%2Fx.ttl`,
    `${projects}home/x%5cy.ttl`,
    `${projects}home/a%252fb.ttl`,
    `${projects}home/a/b.ttl`,
    `${projects}home/?name=a.ttl`,
    `${projects}home/.acl#file.ttl`,
    `${projects}.ttl`,
    `${projects}..ttl`,
    `${projects}...ttl`,
    `${projects}home/a.ttl?delete`,
  ])("does not derive a project from %s", (address) => {
    expect(originalProject(address, projects)).toBeUndefined();
  });

  it.each([
    "missing title",
    "no task",
    "no tracker",
    "no part",
    "missing original",
    "missing date",
    "bad date",
    "missing value",
    "missing source",
    "duplicate",
    "not an entity",
  ])("handles %s", async (caseName) => {
    const document = caseName === "no tracker" ? tracker : main;
    const dataset = await trashCopy(url, [document], details);
    const record = node(url, dataset);
    const [part] = record.nodes(`${NS.DCT}hasPart`);
    if (!part) throw new Error("Missing part");
    if (caseName === "missing title") {
      const taskData = new Store([...main.dataset]);
      node(`${task}#it`, taskData).clear(`${NS.DCT}title`);
      part.setText(`${NS.RDF}value`, await serialize(taskData));
      expect((await readTrashCopy(url, dataset, projects))?.item.title).toBe("Untitled");
      return;
    }
    if (caseName === "missing original") record.clear(`${NS.PROV}wasDerivedFrom`);
    if (caseName === "missing date") record.clear(`${NS.PROV}invalidatedAtTime`);
    if (caseName === "bad date") record.setText(`${NS.PROV}invalidatedAtTime`, "bad");
    if (caseName === "no part") record.clear(`${NS.DCT}hasPart`);
    if (caseName === "missing value") part.clear(`${NS.RDF}value`);
    if (caseName === "missing source") part.clear(`${NS.DCT}source`);
    if (caseName === "not an entity") record.types.clear();
    if (caseName === "no task" || caseName === "no tracker") part.setText(`${NS.RDF}value`, "");
    if (caseName === "duplicate") {
      const second = record.child();
      second.setIri(`${NS.DCT}source`, task);
      second.setText(`${NS.RDF}value`, "");
      record.nodes(`${NS.DCT}hasPart`).add(second);
    }
    expect(await readTrashCopy(url, dataset, projects)).toBeUndefined();
  });

  it.each([
    [main, `${projects}home/someone-else.ttl`],
    [tracker, `${projects}unrelated/item.ttl`],
    [main, `${projects}home/comments/encoded%2Fchild.ttl`],
    [tracker, `${projects}home/not-a-task.ttl`],
  ] as const)("rejects a whole copy containing an unrelated part at %s", async (original, source) => {
    const dataset = await trashCopy(
      url,
      [original, { url: source, dataset: new Store() }],
      details,
    );
    expect(await readTrashCopy(url, dataset, projects)).toBeUndefined();
  });

  it("counts a project called comments separately from its comments folder", async () => {
    const original = `${projects}comments.ttl`;
    const taskUrl = `${projects}comments/b.ttl`;
    const project = createTracker(original, "Comments", `${projects}comments/`, [webId], now);
    const dataset = await trashCopy(
      url,
      [
        { url: original, dataset: project.dataset },
        { url: taskUrl, dataset: createTask(taskUrl, { title: "New", state: "open" }) },
      ],
      details,
    );
    expect((await readTrashCopy(url, dataset, projects))?.item).toMatchObject({
      comments: 0,
      tasks: 1,
    });
  });

  it("bounds both UTF-8 aggregate size and the escaped Turtle stored in the pod", async () => {
    for (const value of ["€".repeat(770000), "\\".repeat(415000)]) {
      const dataset = new Store();
      node(`${task}#it`, dataset).setText(`${NS.DCT}description`, value);
      const parts = Array.from({ length: 6 }, (_, i) => ({ url: task + i, dataset }));
      await expect(trashCopy(url, [tracker, ...parts], details)).rejects.toBeInstanceOf(
        TooLargeForTrash,
      );
    }
  });
});

it.each([
  "unknown",
  "no destination",
  "foreign destination",
])("refuses a copy with an invalid operation (%s)", async (problem) => {
  const dataset = await trashCopy(url, [main], details);
  const copy = node(url, dataset);
  copy.setText(`${NS.SCHEDULING}deletionState`, problem === "unknown" ? "invalid" : "restoring");
  if (problem === "foreign destination")
    copy.setText(`${NS.SCHEDULING}initializationOwner`, "https://elsewhere.test/x.ttl");
  expect(await readTrashCopy(url, dataset, projects)).toBeUndefined();
});

it("can still read a confirmed copy saved before deletion progress was recorded", async () => {
  const dataset = await trashCopy(url, [main], details);
  node(url, dataset).clear(`${NS.SCHEDULING}deletionState`);
  const saved = await readTrashCopy(url, dataset, projects);
  expect(saved?.item).toMatchObject({ title: "One", original: task });
  expect(saved?.item.phase).toBeUndefined();
});
