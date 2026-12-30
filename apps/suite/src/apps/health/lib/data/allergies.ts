// AUTHORED-BY GPT-6.3 Astra
import { HealthAllergy, NoKnownAllergies } from "@jeswr/solid-health";
import { DataFactory } from "n3";
import { mapConcurrent } from "@/lib/parallel";
import { emptyHealthDocument, type HealthDocument, HealthIoError } from "../model";
import { Details } from "../model/metrics";
import type { HealthStore } from "./metrics";
import { isRecordDate } from "./records";

export interface AllergyDraft {
  name: string;
  kind: "allergy" | "intolerance" | "unsure" | "none";
  reaction: string;
  severity: string;
  date: string;
  confirmedBy: string;
  status: string;
  verification: string;
  note: string;
}
export interface Allergy extends AllergyDraft {
  id: string;
  etag: string | null;
}
export const blankAllergy: AllergyDraft = {
  name: "",
  kind: "unsure",
  reaction: "",
  severity: "",
  date: "",
  confirmedBy: "",
  status: "active",
  verification: "unconfirmed",
  note: "",
};
export const noneName = "No known allergies";
const prefix = "records/allergy-";
const filename = (id: string) => {
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(id)) throw new TypeError("Invalid allergy ID");
  return `${prefix}${id}.ttl`;
};
export function allergyIn(
  url: string,
  document: HealthDocument,
  etag: string | null = null,
): Allergy | undefined {
  const id = /\/records\/allergy-([a-zA-Z0-9_-]{1,128})\.ttl$/.exec(url)?.[1];
  if (!id) return;
  const iri = `${url}#it`;
  const statement = NoKnownAllergies.parse(iri, document);
  if (statement?.statedOn)
    return {
      ...blankAllergy,
      id,
      etag,
      kind: "none",
      name: noneName,
      date: statement.statedOn.toISOString().slice(0, 10),
    };
  const data = HealthAllergy.parse(iri, document);
  const details = new Details(iri, document, DataFactory);
  if (
    !data ||
    !details.name ||
    !["confirmed", "unconfirmed", "presumed"].includes(data.verificationStatus as string)
  )
    return;
  return {
    id,
    etag,
    name: details.name,
    kind:
      data.allergyKind === "intolerance" || data.allergyKind === "allergy"
        ? data.allergyKind
        : "unsure",
    note: details.note ?? "",
    date: data.noticedOn?.toISOString().slice(0, 10) ?? "",
    reaction: data.reactionText ?? "",
    severity: data.reactionSeverity ?? "",
    confirmedBy: data.confirmedBy ?? "",
    status: data.clinicalStatus ?? "unknown",
    verification: data.verificationStatus as string,
  };
}
export async function loadAllergies(store: HealthStore) {
  const urls = (await store.listing("records/")).filter(
    (url) =>
      url.startsWith(store.base + prefix) &&
      /^[a-zA-Z0-9_-]{1,128}\.ttl$/.test(url.slice((store.base + prefix).length)),
  );
  const found = await mapConcurrent(urls, async (url) => {
    const { document, etag } = await store.read(url);
    return allergyIn(url, document, etag);
  });
  return found
    .filter((item): item is Allergy => !!item)
    .sort((a, b) => a.name.localeCompare(b.name));
}
/** Absence is a dated statement, never a conclusion from an empty or partial list.
 * Keep all documents editable, including those superseded on another device. */
export function currentAllergies<T extends AllergyDraft>(list: readonly T[]): T[] {
  const reported = list.filter((item) => item.kind !== "none");
  if (reported.length) return reported;
  const latest = list.reduce<T | undefined>(
    (kept, item) => (!kept || item.date > kept.date ? item : kept),
    undefined,
  );
  return latest ? [latest] : [];
}
const key = (value: string) => value.trim().normalize("NFC").toLowerCase().replace(/\s+/gu, " ");
export const statementName = (name: string) => key(name) === key(noneName);
export function matchAllergy(list: readonly Allergy[], name: string) {
  return list.find(
    (entry) => entry.kind !== "none" && entry.status === "active" && key(entry.name) === key(name),
  );
}
export function allergyText(item: AllergyDraft, notes = false) {
  if (item.kind === "none") return `${noneName} · stated ${item.date}`;
  return [
    item.name,
    item.kind === "unsure" ? "kind not sure" : item.kind,
    item.status,
    item.reaction,
    item.severity,
    item.date,
    item.confirmedBy && `Confirmed by ${item.confirmedBy}`,
    notes && item.note,
  ]
    .filter(Boolean)
    .join(" · ");
}
/** Include the degree of certainty when showing a record or sharing it with someone. */
export function allergySummary(item: AllergyDraft, notes = false) {
  const text = allergyText(item, notes);
  return item.kind === "none" ? text : `${text} · ${item.verification}`;
}
async function existing(store: HealthStore, id: string, old: Allergy) {
  const result = await store.read(filename(id));
  if (!old.etag || old.id !== id || result.etag !== old.etag)
    throw new HealthIoError(412, "allergy changed");
  return result.document;
}
export async function saveAllergy(
  store: HealthStore,
  id: string,
  draft: AllergyDraft,
  old?: Allergy,
) {
  const path = filename(id);
  const iri = `${store.base}${path}#it`;
  const document = old ? await existing(store, id, old) : emptyHealthDocument();
  if ((draft.date || draft.kind === "none") && !isRecordDate(draft.date))
    throw new TypeError("Choose a date");
  if (draft.kind === "none") {
    new NoKnownAllergies.Wrapper(iri, document, DataFactory).mark().statedOn = new Date(draft.date);
  } else {
    if (!draft.name.trim()) throw new TypeError("Enter a name");
    if (statementName(draft.name)) throw new TypeError("Use a dated statement");
    const details = new Details(iri, document, DataFactory);
    details.name = draft.name.trim();
    details.note = draft.note;
    Object.assign(new HealthAllergy.Wrapper(iri, document, DataFactory).mark(), {
      allergyKind: draft.kind,
      clinicalStatus: draft.status,
      verificationStatus: draft.verification,
      reactionText: draft.reaction,
      reactionSeverity: draft.severity,
      confirmedBy: draft.confirmedBy,
      noticedOn: draft.date ? new Date(draft.date) : undefined,
    });
  }
  await store.initialize();
  await store.write(path, document, old ? { etag: old.etag as string } : { create: true });
}
export async function removeAllergy(store: HealthStore, old: Allergy) {
  const document = await existing(store, old.id, old);
  const path = filename(old.id);
  await store.remove(path, old.etag as string);
  return async () => {
    await store.initialize();
    await store.write(path, document, { create: true });
  };
}
