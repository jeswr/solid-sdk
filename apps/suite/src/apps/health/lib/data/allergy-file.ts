// AUTHORED-BY GPT-6.3 Astra
import { type AllergyInput, type AllergyResource, CLINICAL, VERIFICATION } from "../fhir/allergy";
import { type AllergyDraft, blankAllergy, noneName } from "./allergies";

const coding = (system: string, code: string) => ({
  coding: [{ system, code }] as [{ system: string; code: string }],
});
const unspecified = "Reaction not recorded";
export function allergyFile(entry: AllergyDraft, index: number): AllergyInput {
  const { name, kind, date, verification, status, confirmedBy, reaction, severity, note } = entry;
  const base = {
    id: `allergy-${index + 1}`,
    resourceType: "AllergyIntolerance" as const,
    code: { text: name },
  };
  if (kind === "none")
    return {
      ...base,
      recordedDate: date,
      clinicalStatus: coding(CLINICAL, "active"),
      verificationStatus: coding(VERIFICATION, "confirmed"),
    };
  return {
    ...base,
    ...(kind === "unsure" ? {} : { type: kind }),
    ...(date ? { onsetDateTime: date } : {}),
    ...(status === "unknown" ? {} : { clinicalStatus: coding(CLINICAL, status) }),
    verificationStatus: coding(VERIFICATION, verification),
    ...(confirmedBy.trim() ? { asserter: { display: confirmedBy } } : {}),
    ...(reaction.trim() || severity
      ? {
          reaction: [
            {
              manifestation: [{ text: reaction.trim() ? reaction : unspecified }],
              ...(severity ? { severity } : {}),
            },
          ],
        }
      : {}),
    ...(note.trim() ? { note: [{ text: note }] } : {}),
  };
}
export function allergyDraft(resource: AllergyResource): AllergyDraft | undefined {
  const verification = resource.verificationStatus?.coding[0].code ?? "unconfirmed";
  if (verification === "entered-in-error" || verification === "refuted") return;
  const name = resource.code.text;
  if (name === noneName) {
    if (!resource.recordedDate || resource.clinicalStatus?.coding[0].code !== "active") return;
    return { ...blankAllergy, name, kind: "none", date: resource.recordedDate.slice(0, 10) };
  }
  const reaction = resource.reaction?.[0];
  const words = reaction?.manifestation[0].text;
  return {
    name,
    kind: resource.type ?? "unsure",
    status: resource.clinicalStatus?.coding[0].code ?? "unknown",
    verification,
    date: resource.onsetDateTime?.slice(0, 10) ?? "",
    note: resource.note?.[0].text ?? "",
    confirmedBy: resource.asserter?.display ?? "",
    reaction: words === unspecified ? "" : (words ?? ""),
    severity: reaction?.severity ?? "",
  };
}
