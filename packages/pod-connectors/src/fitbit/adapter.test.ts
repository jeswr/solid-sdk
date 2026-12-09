import { DataFactory, Store } from "n3";
import { describe, expect, it } from "vitest";
import { RunBudget } from "../core/budget.js";
import { asStore } from "../core/dataset.js";
import { fixtureFetch } from "../core/fixture-fetch.js";
import { demoImport, TEST_POD_ROOT } from "../core/testing.js";
import type { ImportContext, NormalisedDoc } from "../core/types.js";
import { CLASSES, ExerciseAction } from "../core/vocab.js";
import { fitbitAdapter } from "./adapter.js";

const ROOT = `${TEST_POD_ROOT}integrations/fitbit/`;
const ACT_DOC = `${ROOT}health/activities.ttl`;

describe("fitbit adapter contract", () => {
  it("writes logged activities as typed schema:ExerciseAction into Health", async () => {
    const { pod, report } = await demoImport(fitbitAdapter);

    expect(report.written.map((w) => w.url)).toEqual([ACT_DOC]);
    expect(report.categories).toEqual(["health"]);

    const ds = pod.dataset(ACT_DOC);
    const run = new ExerciseAction(`${ACT_DOC}#activity-51817963271`, ds, DataFactory);
    expect(run.types.has(CLASSES.ExerciseAction)).toBe(true);
    expect(run.name).toBe("Run");
    expect(run.exerciseType).toBe("Run");
    expect(run.distance).toBe("5.2 km");
    expect(run.duration).toBe("PT31M");
    expect(run.startTime?.toISOString()).toBe("2026-06-08T07:12:00.000Z");
  });

  it("registers ExerciseAction for the health container", async () => {
    const { pod, report } = await demoImport(fitbitAdapter);
    const index = pod.get(report.indexUrl) ?? "";
    expect(index).toContain(CLASSES.ExerciseAction);
    expect(index).toContain(`${ROOT}health/`);
  });

  it("is tier B with proxy token exchange", () => {
    expect(fitbitAdapter.metadata.tier).toBe("B");
    expect(fitbitAdapter.oauth?.tokenExchange).toBe("proxy");
  });

  it("re-import is idempotent", async () => {
    const { pod } = await demoImport(fitbitAdapter);
    const before = pod.urls();
    const sizeBefore = pod.dataset(ACT_DOC).size;
    await demoImport(fitbitAdapter, { pod });
    expect(pod.urls()).toEqual(before);
    expect(pod.dataset(ACT_DOC).size).toBe(sizeBefore);
  });
});

// AUTHORED-BY Claude Fable 5.2
describe("fitbit activity fields", () => {
  it("keeps second-precision start times, omits an absent distance and renders every duration part", async () => {
    const activity = (logId: number, duration: number, extra: Record<string, unknown> = {}) => ({
      logId,
      activityName: "Hike",
      startDate: "2026-06-11",
      startTime: "09:30:15",
      duration,
      ...extra,
    });
    // The retired adapter refuses live runs, so its mapping is driven directly.
    const written: NormalisedDoc[] = [];
    await fitbitAdapter.import({
      budget: new RunBudget("fitbit"),
      api: fixtureFetch("fitbit", [
        {
          url: "https://api.fitbit.com/1/user/-/activities/list.json",
          json: {
            activities: [
              activity(1, 3_723_000),
              activity(2, 3_600_000, { distance: 0 }),
              activity(3, 45_000),
              activity(4, 0),
            ],
          },
        },
      ]),
      resolve: () => ACT_DOC,
      read: async () => undefined,
      write: async (doc) => {
        written.push(doc);
        return { url: ACT_DOC, category: doc.category, forClass: doc.forClass };
      },
      progress: () => {},
    } as unknown as ImportContext);
    expect(written.map((doc) => doc.slug)).toEqual(["health/activities.ttl"]);
    const ds = asStore(written[0]?.dataset ?? new Store());
    const read = (id: number) => new ExerciseAction(`${ACT_DOC}#activity-${id}`, ds, DataFactory);
    expect(read(1).startTime?.toISOString()).toBe("2026-06-11T09:30:15.000Z");
    expect(read(1).distance).toBeUndefined();
    expect(read(2).distance).toBe("0 km");
    expect([1, 2, 3, 4].map((id) => read(id).duration)).toEqual([
      "PT1H2M3S",
      "PT1H",
      "PT45S",
      "PT0S",
    ]);
  });
});
