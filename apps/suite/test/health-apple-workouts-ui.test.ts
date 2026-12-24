// AUTHORED-BY Claude Opus 5.6
import { readFile } from "node:fs/promises";
import { zipSync } from "fflate";
import { expect, it, vi } from "vitest";
import { act, click, h } from "./drive-ui-dom";
import { control, eventually, healthUi, says } from "./health-ui-harness";

vi.mock("@jeswr/suite-ui", async (original) => ({
  ...(await original<typeof import("@jeswr/suite-ui")>()),
  toast: { error: vi.fn(), success: vi.fn() },
}));
const { ImportView } = await import("../src/apps/health/components/import-view");

const fixture = readFile(
  new URL("../e2e/health/fixtures/export-workouts.xml", import.meta.url),
  "utf8",
);
const choose = async (file: File) => {
  const input = document.querySelector("#hlt-apple-file") as HTMLInputElement;
  Object.defineProperty(input, "files", { value: [file], configurable: true });
  await act(async () => input.dispatchEvent(new Event("change", { bubbles: true })));
};
const exported = async (xml?: string) =>
  new File([xml ?? (await fixture)], "export.xml", { type: "text/xml" });
const BOTH = "Import 1 measurement and 3 workouts";
const ready = (name: string) => eventually(() => control(name));

it("shows the workouts of an export, saves them or not, and undoes them", async () => {
  const { store, show } = await healthUi("https://apple-ui.test/");
  const { host, unmount } = await show(h(ImportView));
  await choose(await exported());
  await ready(BOTH);
  const [readings, workouts] = [...host.querySelectorAll(".hlt-import-total")];
  expect(readings?.textContent).toBe("1 measurement");
  expect(workouts?.textContent).toBe("3 workouts");
  expect(workouts?.nextElementSibling?.textContent).toMatch(/15.*29/);
  expect(host.textContent).toContain("Routes aren't imported.");
  const too = host.querySelector("input[type=checkbox]") as HTMLInputElement;
  await click(too);
  await click(control("Import 1 measurement"));
  await says(host, "Import complete");
  expect(host.textContent).not.toContain("workouts saved");
  expect(await store.loadWorkouts()).toEqual([]);

  await choose(await exported());
  await ready(BOTH);
  await click(control(BOTH));
  await says(host, "3 workouts saved.");
  expect(await store.loadWorkouts()).toHaveLength(3);
  await click(control("Undo the workouts"));
  await says(host, "The workouts from this import are gone again.");
  expect(await store.loadWorkouts()).toEqual([]);
  expect(() => control("Undo the workouts")).toThrow();
  await unmount();
});

it("reads the ZIP, and imports workouts that come without readings", async () => {
  const { store, show } = await healthUi("https://apple-zip.test/");
  const { host, unmount } = await show(h(ImportView));
  const xml = (await fixture).replace(/<Record[^>]*>/, "<Workout/>");
  const bytes = zipSync({ "apple_health_export/export.xml": new TextEncoder().encode(xml) });
  await choose(new File([bytes as Uint8Array<ArrayBuffer>], "export.zip"));
  await ready("Import 3 workouts");
  expect(host.textContent).toContain("1 workout left out because its time can't be read.");
  await click(control("Import 3 workouts"));
  await says(host, "3 workouts saved.");
  expect(await store.loadWorkouts()).toHaveLength(3);
  await choose(new File(["zip"], "export.zip"));
  await says(host, "Couldn't read this ZIP file. Export it from the Health app again.");
  await choose(new File(["?"], "export.pdf"));
  await says(host, "Choose your Apple Health export, usually named export.zip or export.xml.");
  await unmount();
});

it("offers to undo what an import saved before it stopped, and to try that again", async () => {
  let refuse = "";
  const { store, show } = await healthUi(
    "https://apple-stops.test/",
    (pod) => async (input, init) =>
      init?.method === "PUT" && refuse && String(input).endsWith(refuse)
        ? new Response(null, { status: 503 })
        : pod(input, init),
  );
  const { host, unmount } = await show(h(ImportView));
  const older = (await fixture).replaceAll("2026-10-15", "2024-10-15");
  await choose(await exported(older));
  await ready(BOTH);
  // The years are saved in the order of the file: 2026 first.
  refuse = "apple-2024.ttl";
  await click(control(BOTH));
  await says(host, "Import stopped. 1 measurement and 2 workouts saved.");
  refuse = "apple-2026.ttl";
  await click(control("Undo the workouts"));
  await says(host, "Undo didn't finish.");
  refuse = "";
  await click(control("Undo the workouts"));
  await says(host, "The workouts from this import are gone again.");
  expect(await store.loadWorkouts()).toEqual([]);
  await unmount();
});
