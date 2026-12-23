// AUTHORED-BY Claude Opus 5.6
import { expect, it } from "vitest";
import { openDemoFormsStore } from "../src/apps/forms/lib/data/demo-store";
import { FormsController } from "../src/apps/forms/state/controller";
import { countedPod } from "./open-round-trips";

it("reopens Forms with one request", async () => {
  const { counted, session } = await countedPod();
  await openDemoFormsStore(session());
  counted.reset();

  const controller = new FormsController(await openDemoFormsStore(session()), () => {});
  await controller.load();

  expect(controller.getSnapshot()).toMatchObject({ status: "ready", skipped: [] });
  expect(controller.getSnapshot().forms.length).toBeGreaterThan(0);
  expect(counted.trips).toHaveLength(1);
  expect(counted.trips.flat()).toHaveLength(1);
});
