// AUTHORED-BY Claude Opus 5.5
import { describe, expect, it } from "vitest";
import { inside } from "../../src/apps/tasks/lib/issues/discovery";
import { IssueItem, IssuesTracker } from "../../src/apps/tasks/lib/issues/model";
import { ModelError } from "../../src/apps/tasks/lib/model/errors";
import { DataFactory, NS, node, Store } from "../../src/apps/tasks/lib/model/rdf";
import { TypeIndex } from "../../src/apps/tasks/lib/model/type-index";
import { storage, webId } from "./pod";
import { containerUrl, issuesFixture, trackerUrl } from "./tasks-issues-fixtures";

describe("Issues containment edge cases", () => {
  it("refuses a member whose path cannot be percent-decoded", () => {
    expect(inside(`${storage}issues/ok.ttl`, storage)).toBe(true);
    // `%A.` is not a complete escape: decoding throws, so containment fails closed.
    expect(inside(`${storage}issues/%E0%A4%A.ttl`, storage)).toBe(false);
  });

  it("falls back to the shared priority literal when wf:tracker carries credentials", () => {
    const dataset = new Store();
    const item = new IssueItem("https://pod.test/i.ttl#it", dataset, DataFactory);
    // A credentialed IRI is an IRI, but never a document URL the category may be derived from.
    node(item.id, dataset).setIri(`${NS.WF}tracker`, "https://user:pw@pod.test/t.ttl#this");
    expect(item.priority).toBeUndefined();
    item.priority = "high";
    expect(item.priority).toBe("high");
    expect([...item.types].some((type) => type.includes("#priority-"))).toBe(false);
  });
});

describe("Issues store membership and listing", () => {
  it("recognises the tracker document and direct issue documents only", async () => {
    const { store } = await issuesFixture();
    expect(store.isIssueResource(`${trackerUrl}#this`)).toBe(true);
    expect(store.isIssueResource(`${containerUrl}first.ttl#it`)).toBe(true);
    expect(store.isIssueResource(`${containerUrl}nested/first.ttl`)).toBe(false);
    expect(store.isIssueResource(`${containerUrl}notes.txt`)).toBe(false);
    expect(store.isIssueResource(`${storage}tasks/home.ttl`)).toBe(false);
  });

  it("keeps every tracker document recognised when two name one container (int10 591-F14)", async () => {
    const { store, pod } = await issuesFixture();
    const second = `${storage}issue-tracker/second.ttl`;
    const body = pod.files.get(trackerUrl)?.body ?? "";
    pod.seed(second, body.replaceAll(trackerUrl, second));
    const read = await store.readProject(second);
    expect(read.tracker.stateStore).toBe(containerUrl);
    expect(store.isIssueResource(trackerUrl)).toBe(true);
    expect(store.isIssueResource(second)).toBe(true);
  });

  it("reads Issues trackers in a collection listing through the Issues model", async () => {
    const { store } = await issuesFixture();
    const listed = await store.listProjects(undefined, {
      collection: `${storage}issue-tracker/`,
    });
    expect(listed.map((project) => project.url)).toEqual([trackerUrl]);
    expect(listed[0]?.tracker).toBeInstanceOf(IssuesTracker);
    expect(listed[0]?.tracker.stateStore).toBe(containerUrl);
  });

  it("fails a strict listing closed when a registered tracker container cannot be listed", async () => {
    const { pod, store } = await issuesFixture();
    await store.bootstrapInbox();
    const index = new TypeIndex(store.issuesIO, storage, webId, pod.ensurePrivateIndexAccess);
    await index.register([
      { forClass: `${NS.WF}Tracker`, location: `${storage}gone/`, kind: "instanceContainer" },
    ]);
    pod.intercept = (request) =>
      request.url === `${storage}gone/` ? new Response(null, { status: 503 }) : undefined;
    await expect(store.listProjects(undefined, { strict: true })).rejects.toMatchObject({
      status: 503,
    });
    // The lenient listing still returns the readable trackers.
    expect((await store.listProjects()).map((project) => project.url)).toContain(trackerUrl);
  });

  it("skips a missing registered tracker leniently but fails a strict listing on it", async () => {
    const { pod, store } = await issuesFixture();
    await store.bootstrapInbox();
    const missing = `${storage}missing.ttl`;
    const index = new TypeIndex(store.issuesIO, storage, webId, pod.ensurePrivateIndexAccess);
    await index.register([{ forClass: `${NS.WF}Tracker`, location: missing, kind: "instance" }]);
    const lenient = await store.listProjects();
    expect(lenient.map((project) => project.url)).toContain(trackerUrl);
    expect(lenient.map((project) => project.url)).not.toContain(missing);
    // A registered (not merely conventional) tracker that vanished is an incomplete listing.
    const strict = store.listProjects(undefined, { strict: true });
    await expect(strict).rejects.toBeInstanceOf(ModelError);
    await expect(strict).rejects.toMatchObject({ status: 404 });
  });
});
