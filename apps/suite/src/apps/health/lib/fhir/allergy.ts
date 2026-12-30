// AUTHORED-BY GPT-6.3 Astra
import type { CodedConcept, Subject } from "./types";
import { array, date, id, markdown, record, requireValid, text } from "./validation";

export const CLINICAL = "http://terminology.hl7.org/CodeSystem/allergyintolerance-clinical";
export const VERIFICATION = "http://terminology.hl7.org/CodeSystem/allergyintolerance-verification";

export interface AllergyResource {
  resourceType: "AllergyIntolerance";
  id: string;
  patient: Subject;
  subject?: never;
  code: { text: string };
  clinicalStatus?: CodedConcept;
  verificationStatus?: CodedConcept & { text?: string };
  type?: "allergy" | "intolerance";
  onsetDateTime?: string;
  recordedDate?: string;
  asserter?: { display: string };
  note?: [{ text: string }];
  reaction?: [{ manifestation: [{ text: string }]; severity?: string }];
}
export type AllergyInput = Omit<AllergyResource, "patient">;
export const allergyKeys = [
  "clinicalStatus",
  "verificationStatus",
  "type",
  "recordedDate",
  "asserter",
  "reaction",
];
const invalid = "INVALID_BUNDLE";
const check = (ok: boolean) => requireValid(ok, invalid, "Invalid allergy record");
function words(value: unknown) {
  const item = record(value, ["text"], [], invalid);
  check(text(item.text));
  return { text: item.text as string };
}
function single(value: unknown) {
  const items = array(value, invalid);
  check(items.length === 1);
  return items[0];
}
function status(
  value: unknown,
  system: string,
  allowed: string[],
): CodedConcept & { text?: string } {
  const concept = record(value, ["coding"], system === VERIFICATION ? ["text"] : [], invalid);
  const coding = single(concept.coding);
  const item = record(coding, ["system", "code"], ["display"], invalid);
  check(item.system === system && allowed.includes(item.code as string));
  check(item.display === undefined || text(item.display));
  check(concept.text === undefined || text(concept.text));
  return {
    coding: [{ system, code: item.code as string }],
    ...(concept.text ? { text: concept.text as string } : {}),
  };
}
export function allergyResource(
  value: unknown,
  patient: Subject,
  mode: "build" | "check" | "restore" = "restore",
): AllergyResource {
  const item = record(
    value,
    ["id", "resourceType", "code"],
    [...allergyKeys, "note", "onsetDateTime", ...(mode === "build" ? [] : ["patient"])],
    invalid,
  );
  check(item.resourceType === "AllergyIntolerance" && id(item.id));
  const result: AllergyResource = {
    resourceType: "AllergyIntolerance",
    id: item.id as string,
    patient,
    code: words(item.code),
  };
  if (item.type !== undefined) {
    check(item.type === "allergy" || item.type === "intolerance");
    result.type = item.type as "allergy" | "intolerance";
  }
  if (item.clinicalStatus !== undefined)
    result.clinicalStatus = status(item.clinicalStatus, CLINICAL, [
      "active",
      "inactive",
      "resolved",
    ]);
  if (item.verificationStatus !== undefined)
    result.verificationStatus = status(item.verificationStatus, VERIFICATION, [
      "confirmed",
      "unconfirmed",
      ...(mode === "restore" ? ["presumed"] : []),
      "refuted",
      "entered-in-error",
    ]);
  // R4 ait-1/ait-2. Earlier Health backups allowed missing status and
  // retained clinicalStatus on withdrawn entries. Recover them for review
  // without admitting those combinations to the writer or strict checker.
  if (mode !== "restore")
    check(
      (result.verificationStatus?.coding[0].code === "entered-in-error") === !result.clinicalStatus,
    );
  for (const key of ["onsetDateTime", "recordedDate"] as const)
    if (item[key] !== undefined) {
      check(date(item[key]));
      result[key] = item[key] as string;
    }
  if (item.asserter !== undefined) {
    const { display } = record(item.asserter, ["display"], [], invalid);
    check(text(display));
    result.asserter = { display: display as string };
  }
  if (item.note !== undefined) {
    const note = words(single(item.note));
    check(markdown(note.text));
    result.note = [note];
  }
  if (item.reaction !== undefined) {
    const { manifestation, severity } = record(
      single(item.reaction),
      ["manifestation"],
      ["severity"],
      invalid,
    );
    check(severity === undefined || ["mild", "moderate", "severe"].includes(severity as string));
    result.reaction = [
      {
        manifestation: [words(single(manifestation))],
        ...(severity ? { severity: severity as string } : {}),
      },
    ];
  }
  return result;
}
