// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { expect, it, vi } from "vitest";
import { loadRecords } from "../src/apps/health/lib/data/records";
import { serialiseFhirBundle } from "../src/apps/health/lib/fhir";
import { act, click, deferred, h } from "./drive-ui-dom";
import { control, eventually, field, healthUi, says } from "./health-ui-harness";

vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
const { ImportView } = await import("../src/apps/health/components/import-view");
const choose = async (file: File) => {
  const input = field("Choose a Health FHIR file");
  Object.defineProperty(input, "files", { value: [file], configurable: true });
  await act(async () => input.dispatchEvent(new Event("change", { bubbles: true })));
};
const exported = () =>
  new File(
    [
      serialiseFhirBundle(
        {
          observations: [],
          medications: [
            {
              id: "m",
              name: "Example",
              dosageText: "One, Daily at 09:00 (UTC)",
              start: "2026-11-01",
            },
          ],
          conditions: [{ id: "c", name: "Example condition", onset: "2026-11-01" }],
          immunizations: [{ id: "v", name: "Example vaccine", occurrence: "2026-11-01" }],
          administrations: [
            { id: "a", name: "Example", taken: true, effective: "2026-11-01T09:00:00Z" },
          ],
        },
        { clock: () => new Date(), uuid: () => crypto.randomUUID() },
      ),
    ],
    "health.json",
  );
it("shows both conflicting prescriptions before import and only offers the unambiguous medicine", async () => {
  const { show, store } = await healthUi("https://fhir-collision.test/");
  const { host, unmount } = await show(h(ImportView));
  await says(host, "Apple Health");
  const first = {
    id: "first",
    name: "Example",
    start: "2026-01-01",
    dosageText: "One pill, Daily at 08:00 (UTC)",
  };
  const second = {
    ...first,
    id: "second",
    dosageText: "Two pills, Daily at 20:00 (UTC)",
    end: "2026-03-01",
  };
  const makeFile = (other: boolean) =>
    new File(
      [
        serialiseFhirBundle(
          {
            observations: [],
            conditions: [],
            medications: [
              first,
              second,
              ...(other ? [{ ...first, id: "safe", name: "Other" }] : []),
            ],
          },
          { clock: () => new Date(), uuid: () => crypto.randomUUID() },
        ),
      ],
      "medications.json",
    );
  await choose(makeFile(false));
  await says(host, "Two pills, Daily at 20:00 (UTC)");
  expect(host.textContent).toContain("2 prescriptions left out for review.");
  expect(host.textContent).toContain("same name and start date");
  expect(host.textContent).toContain("One pill, Daily at 08:00 (UTC)");
  expect(host.textContent).not.toContain("Include these medicines and dose times");
  expect(await loadRecords(store, "medications")).toEqual([]);
  await choose(makeFile(true));
  await says(host, "Other");
  await click(field("Include these medicines and dose times"));
  await click(control("Import 1 item"));
  await says(host, "Added 1 item. 2 prescriptions left out for review.");
  expect(host.textContent).not.toContain("left unchanged");
  expect(await loadRecords(store, "medications")).toMatchObject([{ name: "Other" }]);
  await unmount();
});
it("previews Health records locally and leaves medicines out until the person has checked them", async () => {
  const { show, store } = await healthUi("https://fhir-restore.test/");
  const { host, unmount } = await show(h(ImportView));
  await says(host, "Apple Health");
  await choose(exported());
  await says(host, "One, Daily at 09:00 (UTC)");
  expect(host.textContent).toContain("1 logged dose");
  expect(await loadRecords(store, "conditions")).toEqual([]);
  await click(control("Import 2 items"));
  await says(host, "Added 2 items.");
  expect(await loadRecords(store, "medications")).toEqual([]);
  expect((await loadRecords(store, "immunisations"))[0]?.name).toBe("Example vaccine");
  await choose(exported());
  await eventually(() => control("Import 2 items"));
  await click(field("Include these medicines and dose times"));
  await click(control("Import 3 items"));
  await says(host, "Added 1 item. 2 left unchanged.");
  expect(document.activeElement?.textContent).toContain("Added 1 item.");
  expect((await loadRecords(store, "medications"))[0]?.name).toBe("Example");
  await unmount();
});
it("explains a bad file, caps file size, and reports an unconfirmed save with a retry", async () => {
  let fail = false;
  const { show, store } = await healthUi(
    "https://fhir-retry.test/",
    (pod) => async (input, init) => {
      if (fail && init?.method === "PUT" && String(input).includes("/conditions/"))
        throw new Error("offline");
      return pod(input, init);
    },
  );
  const { host, unmount } = await show(h(ImportView));
  await says(host, "Apple Health");
  await choose(new File(["{}"], "bad.json"));
  await says(host, "Choose a JSON file exported by Health");
  const large = exported();
  Object.defineProperty(large, "size", { value: 80 * 1024 * 1024 });
  await choose(large);
  await says(host, "64 MB");
  await choose(exported());
  await eventually(() => control("Import 2 items"));
  fail = true;
  await click(control("Import 2 items"));
  await says(host, "Couldn’t confirm the last save");
  expect(await loadRecords(store, "conditions")).toEqual([]);
  fail = false;
  await click(control("Retry import"));
  await says(host, "Added 2 items.");
  expect(await loadRecords(store, "conditions")).toHaveLength(1);
  await unmount();
});

it("checks medicine names against the file and the pod before importing", async () => {
  const { show, store } = await healthUi("https://fhir-allergy.test/");
  const { saveAllergy, blankAllergy } = await import("../src/apps/health/lib/data/allergies");
  const { allergyFile } = await import("../src/apps/health/lib/data/allergy-file");
  await saveAllergy(store, "existing", {
    ...blankAllergy,
    name: "Milk",
    kind: "intolerance",
    reaction: "Sick",
    note: "Private",
  });
  const { host } = await show(h(ImportView));
  await says(host, "Apple Health");
  const json = serialiseFhirBundle(
    {
      allergies: [
        allergyFile({ ...blankAllergy, name: "Penicillin", kind: "allergy", reaction: "Hives" }, 0),
      ],
      medications: ["Penicillin", "Milk"].map((name, i) => ({
        id: `m${i}`,
        name,
        dosageText: "Daily at 09:00 (UTC)",
        start: "2026-11-01",
      })),
      conditions: [],
      observations: [],
    },
    { clock: () => new Date(), uuid: () => crypto.randomUUID() },
  );
  await choose(new File([json], "health.json"));
  await says(host, "matches your active allergy");
  await says(host, "matches your active intolerance");
  expect(host.textContent).not.toContain("Private");
});

it.each([
  true,
  false,
])("only offers the last file selected if the earlier read settles late (success %s)", async (success) => {
  const { show } = await healthUi("https://fhir-last.test/");
  const { host } = await show(h(ImportView));
  await says(host, "Apple Health");
  const first = exported();
  const hold = deferred<string>();
  vi.spyOn(first, "text").mockReturnValueOnce(hold.promise);
  await choose(first);
  await choose(exported());
  await says(host, "Example vaccine");
  await act(async () => {
    if (success)
      hold.resolve((await exported().text()).replace("Example vaccine", "Earlier vaccine"));
    else hold.reject(new Error("First file unavailable"));
  });
  expect(host.textContent).toContain("Example vaccine");
  expect(host.textContent).not.toContain("Earlier vaccine");
  expect(host.textContent).not.toContain("Choose a JSON file exported");
});
it.each([
  false,
  true,
])("leaves a file's absence statement out while there are reactions or a read failure (failure %s)", async (fail) => {
  const { show, store } = await healthUi(
    "https://fhir-absence.test/",
    (pod) => async (input, init) =>
      fail && String(input).includes("allergy-existing.ttl")
        ? new Response(null, { status: 403 })
        : pod(input, init),
  );
  const { saveAllergy, blankAllergy, noneName } = await import(
    "../src/apps/health/lib/data/allergies"
  );
  const { allergyFile } = await import("../src/apps/health/lib/data/allergy-file");
  await saveAllergy(store, "existing", {
    ...blankAllergy,
    name: "Milk",
    kind: "allergy",
    reaction: "Rash",
  });
  const { host } = await show(h(ImportView));
  await says(host, "Apple Health");
  const json = serialiseFhirBundle(
    {
      allergies: [
        allergyFile({ ...blankAllergy, kind: "none", name: noneName, date: "2026-04-14" }, 0),
      ],
      medications: [],
      conditions: [],
      observations: [],
    },
    { clock: () => new Date(), uuid: () => crypto.randomUUID() },
  );
  await choose(new File([json], "older.json"));
  await says(host, "In this file");
  expect.soft(host.textContent).not.toContain("No known allergies");
  await eventually(() =>
    expect(host.textContent).toContain(
      fail ? "Couldn't check every allergy" : "You have recorded reactions",
    ),
  );
  expect(host.textContent).not.toContain("No known allergies");
  expect(host.textContent).not.toContain("Import 1 item");
});
it("explains which medicine needs review instead of promising dose times", async () => {
  const { show } = await healthUi("https://fhir-words.test/");
  const { host } = await show(h(ImportView));
  await says(host, "Apple Health");
  const json = serialiseFhirBundle(
    {
      medications: [
        {
          id: "m",
          name: "One",
          start: "2026-11-09",
          dosageText: "Weekly at 09:00 (UTC)",
          timing: { repeat: { dayOfWeek: ["tue"], timeOfDay: ["09:00:00"] } },
        },
      ],
      conditions: [],
      observations: [],
    },
    { clock: () => new Date(), uuid: () => crypto.randomUUID() },
  );
  await choose(new File([json], "uncertain.json"));
  await says(host, "Weekly at 09:00 (UTC)");
  expect(host.textContent).toContain("No dose times will be set");
});
