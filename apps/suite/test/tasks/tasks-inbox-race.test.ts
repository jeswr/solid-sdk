// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import { DataFactory, NS, node, parse, serialize } from "../../src/apps/tasks/lib/model/rdf";
import { TaskTracker } from "../../src/apps/tasks/lib/model/tracker";
import { Pod, storage } from "./pod";
import { frameCache, frameStore } from "./tasks-frame-fixtures";

const url = `${storage}tasks/projects/inbox.ttl`;

/** Save the Inbox as another client would. */
async function saveElsewhere(pod: Pod, change: (tracker: TaskTracker) => void, state?: string) {
  const dataset = await parse(url, pod.files.get(url)?.body ?? "");
  const tracker = new TaskTracker(`${url}#this`, dataset, DataFactory);
  change(tracker);
  tracker.modified = new Date("2026-10-25T12:00:01Z");
  if (state) node(tracker.id, dataset).setText(`${NS.SCHEDULING}initializationState`, state);
  pod.seed(url, await serialize(dataset));
}

describe("two tabs open a new pod at once", () => {
  it("adds a label after another tab claimed the Inbox, without a false conflict", async () => {
    // It used to say "Changed elsewhere — refreshed" though nobody had changed anything.
    const { cache, failures, inbox, pod, store } = await frameCache();
    await saveElsewhere(pod, () => {});
    const saved = await cache.ensureLabels(inbox, ["shopping"]);
    expect(failures).not.toHaveBeenCalled();
    expect(saved?.tracker.labels.map((label) => label.name)).toEqual(["shopping"]);
    expect((await store.readProject(url)).tracker.labels).toHaveLength(1);
  });

  it("still refuses to write over an edit, a cleanup or a deleted tracker", async () => {
    const { inbox, pod, store } = await frameCache();
    const label = () =>
      store.updateProject(inbox, (tracker) => void tracker.defineCategory("Label", "shopping"));
    await saveElsewhere(pod, (tracker) => {
      tracker.title = "Renamed elsewhere";
    });
    await expect(label()).rejects.toMatchObject({ status: 412 });
    await saveElsewhere(
      pod,
      (tracker) => {
        tracker.title = "Inbox";
      },
      "cleanup",
    );
    await expect(label()).rejects.toMatchObject({ status: 412 });
    pod.files.delete(url);
    await expect(label()).rejects.toMatchObject({ status: 412 });
  });

  it("uses the Inbox the other tab finished instead of claiming it again", async () => {
    const pod = new Pod();
    let raced = false;
    let other: string | null | undefined;
    pod.intercept = async (request) => {
      if (request.url === url && request.method === "PUT" && !raced) {
        raced = true;
        other = (await frameStore(pod).bootstrapInbox()).etag;
      }
      return undefined;
    };
    const mine = await frameStore(pod).bootstrapInbox();
    expect(other).toBeTruthy();
    expect(mine.etag).toBe(other);
  });
});
