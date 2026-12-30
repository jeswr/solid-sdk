// AUTHORED-BY GPT-6.3 Astra
import { describe, expect, it } from "vitest";
import {
  type Allergy,
  type AllergyDraft,
  loadAllergies,
  matchAllergy,
  removeAllergy,
  saveAllergy,
} from "../src/apps/health/lib/data/allergies";
import { createHealthDataStore } from "../src/apps/health/lib/data/store";
import { createDemoPod } from "../src/lib/demo-pod/pod";

const root = "https://clinical.example/";
const setup = () => createHealthDataStore(createDemoPod({ root }).fetch, root, `${root}me`);
const sample: AllergyDraft = {
  name: "Example",
  kind: "intolerance",
  reaction: "Nausea",
  severity: "moderate",
  date: "2024-02-29",
  confirmedBy: "Clinic",
  status: "active",
  verification: "confirmed",
  note: "Original",
};
describe("private allergy records", () => {
  it("round trips, warns only for plain active matches and refuses stale edits and deletion", async () => {
    const store = setup();
    await store.initialize();
    expect(await loadAllergies(store)).toEqual([]);
    await saveAllergy(store, "one", sample);
    const before = await loadAllergies(store);
    expect(before).toMatchObject([sample]);
    expect(matchAllergy(before, "  EXAMPLE  ")).toBeTruthy();
    expect(matchAllergy(before, "Other example")).toBeFalsy();
    const old = before[0] as Allergy;
    await saveAllergy(store, "one", { ...sample, status: "resolved" }, old);
    expect(matchAllergy(await loadAllergies(store), "Example")).toBeFalsy();
    await expect(saveAllergy(store, "one", sample, old)).rejects.toThrow();
    await expect(removeAllergy(store, old)).rejects.toThrow();
    const undo = await removeAllergy(store, (await loadAllergies(store))[0] as Allergy);
    expect(await loadAllergies(store)).toEqual([]);
    await undo();
    expect(await loadAllergies(store)).toMatchObject([{ ...sample, status: "resolved" }]);
  });
  it("keeps a dated statement separate and never overwrites another edit on Undo", async () => {
    const store = setup();
    await saveAllergy(store, "none", { ...sample, kind: "none", date: "2026-01-01" });
    const [statement] = await loadAllergies(store);
    expect(statement).toMatchObject({
      name: "No known allergies",
      kind: "none",
      date: "2026-01-01",
    });
    const undo = await removeAllergy(store, statement as Allergy);
    await saveAllergy(store, "none", sample);
    await expect(undo()).rejects.toThrow();
    expect(await loadAllergies(store)).toMatchObject([sample]);
  });
});
