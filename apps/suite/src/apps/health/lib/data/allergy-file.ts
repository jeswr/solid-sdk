// AUTHORED-BY GPT-6.3 Astra
import { fingerprint } from "../browser/chunks";
import { type AllergyInput, type AllergyResource, CLINICAL, VERIFICATION } from "../fhir/allergy";
import { type AllergyDraft, blankAllergy, noneName, statementName } from "./allergies";

/** The export ID is opaque and stable across changes to clinical fields and
 * notes. Neither the pod address nor its private document name goes into the file. */
export const allergySource = (id: string) => (/^health-a-[a-f0-9]{48}$/.test(id) ? id : undefined);
export async function allergyExportId(base: string, id: string) {
  return (
    allergySource(id) ?? `health-a-${(await fingerprint(JSON.stringify([base, id]))).slice(0, 48)}`
  );
}

const coding = (system: string, code: string) => ({
  coding: [{ system, code }] as [{ system: string; code: string }],
});
const unspecified = "Reaction not recorded";
const presumed = "Presumed (unconfirmed)";
const verifier = "Confirmed by ";
const unverifiedName = "Name on record · ";
// A severity with no description still needs a manifestation in R4. Quote
// that exact placeholder if it was the person's own reaction text.
const reserved = /^(?:Reported: )*Reaction not recorded$/u;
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
      verificationStatus: coding(VERIFICATION, "unconfirmed"),
    };
  const qualifier = [
    verification === "presumed" ? presumed : "",
    confirmedBy.trim()
      ? (verification === "confirmed" ? verifier : unverifiedName) + confirmedBy
      : "",
  ]
    .filter(Boolean)
    .join("\n");
  return {
    ...base,
    ...(kind === "unsure" ? {} : { type: kind }),
    ...(date ? { onsetDateTime: date } : {}),
    ...(status === "unknown" ? {} : { clinicalStatus: coding(CLINICAL, status) }),
    verificationStatus: {
      ...coding(VERIFICATION, verification === "presumed" ? "unconfirmed" : verification),
      ...(qualifier ? { text: qualifier } : {}),
    },
    ...(entry.reportedBy ? { asserter: { display: entry.reportedBy } } : {}),
    ...(reaction.trim() || severity
      ? {
          reaction: [
            {
              manifestation: [
                {
                  text: !reaction.trim()
                    ? unspecified
                    : reserved.test(reaction)
                      ? `Reported: ${reaction}`
                      : reaction,
                },
              ],
              ...(severity ? { severity } : {}),
            },
          ],
        }
      : {}),
    ...(note.trim() ? { note: [{ text: note }] } : {}),
  };
}
export function allergyDraft(resource: AllergyResource): AllergyDraft | undefined {
  const code = resource.verificationStatus?.coding[0].code ?? "unconfirmed";
  const description = resource.verificationStatus?.text ?? "";
  const verification =
    code === "unconfirmed" && (description === presumed || description.startsWith(`${presumed}\n`))
      ? "presumed"
      : code;
  if (verification === "entered-in-error" || verification === "refuted") return;
  const name = resource.code.text;
  if (statementName(name)) {
    // Accept our earlier "confirmed" files as well as self-reported statements.
    // Never reinterpret a named intolerance or a reaction as an absence.
    if (
      name !== noneName ||
      !resource.recordedDate ||
      resource.clinicalStatus?.coding[0].code !== "active" ||
      !resource.verificationStatus ||
      verification === "presumed" ||
      description ||
      resource.type ||
      resource.onsetDateTime ||
      resource.reaction ||
      resource.asserter ||
      resource.note
    )
      return;
    return { ...blankAllergy, name, kind: "none", date: resource.recordedDate.slice(0, 10) };
  }
  const label = verification === "confirmed" ? verifier : unverifiedName;
  const who = description.replace(`${presumed}\n`, "");
  const reaction = resource.reaction?.[0];
  const words = reaction?.manifestation[0].text;
  return {
    name,
    kind: resource.type ?? "unsure",
    status: resource.clinicalStatus?.coding[0].code ?? "unknown",
    verification,
    date: resource.onsetDateTime?.slice(0, 10) ?? "",
    note: resource.note?.[0].text ?? "",
    confirmedBy: who.startsWith(label) ? who.slice(label.length) : "",
    ...(resource.asserter ? { reportedBy: resource.asserter.display } : {}),
    reaction:
      words && reserved.test(words)
        ? words === unspecified
          ? ""
          : words.slice("Reported: ".length)
        : (words ?? ""),
    severity: reaction?.severity ?? "",
  };
}
