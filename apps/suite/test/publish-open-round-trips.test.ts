// AUTHORED-BY Claude Opus 5.6
import { expect, it } from "vitest";
import { connectPublish } from "../src/apps/publish/lib/data/connect";
import { createPublishWorkspace } from "../src/apps/publish/state/workspace";
import { DEMO_ROOT } from "../src/lib/demo-pod/seed";
import { countedPod, repeatedReads } from "./open-round-trips";

it("reopens Publish in eight round trips, reading nothing twice and writing nothing", async () => {
  const { counted, session } = await countedPod();
  await connectPublish(session());
  counted.reset();

  const repository = await connectPublish(session());
  const workspace = createPublishWorkspace(repository, DEMO_ROOT, () => {});
  await workspace.load();

  const { status, sites, pages, invalid } = workspace.getSnapshot();
  expect({ status, invalid }).toEqual({ status: "ready", invalid: [] });
  expect(Object.values(pages).flat()).toHaveLength(4);
  expect(sites).toHaveLength(1);
  expect(counted.trips.length).toBeLessThanOrEqual(8);
  expect(repeatedReads(counted.trips)).toEqual([]);
  expect(counted.trips.flat().filter((request) => !/^(GET|HEAD) /.test(request))).toEqual([]);
});
