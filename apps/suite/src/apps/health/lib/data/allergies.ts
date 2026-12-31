// AUTHORED-BY GPT-6.3 Astra
import { RdfFetchError } from "@jeswr/fetch-rdf";
import { HealthAllergy, NoKnownAllergies } from "@jeswr/solid-health";
import { NS } from "@jeswr/suite-vocab";
import { DataFactory } from "n3";
import { mapConcurrent } from "@/lib/parallel";
import { emptyHealthDocument, type HealthDocument, HealthIoError } from "../model";
import { Details } from "../model/metrics";
import { HealthPrivacyError } from "../model/privacy";
import type { HealthStore } from "./metrics";
import { isRecordDate } from "./records";

export interface AllergyDraft {
  name: string;
  kind: "allergy" | "intolerance" | "unsure" | "none";
  reaction: string;
  severity: string;
  date: string;
  confirmedBy: string;
  /** The source of a report can be different from the person who verified it. */
  reportedBy?: string;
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
// The generated parser omits an invalid optional value. Compare field
// presence so it cannot turn a malformed status or date into a missing one.
const profile = "https://jeswr.org/ns/profiles/health#";
const fields = [
  "allergyKind",
  "clinicalStatus",
  "verificationStatus",
  "reactionSeverity",
  "reactionText",
  "confirmedBy",
  "noticedOn",
] as const;
const excluded = new Set(["refuted", "entered-in-error"]);
const verificationCodes = new Set(["confirmed", "presumed", "unconfirmed"]);
const clinicalCodes = new Set(["active", "inactive", "resolved", "unknown"]);
const severities = new Set(["", "mild", "moderate", "severe"]);
const kinds = new Set(["allergy", "intolerance", "unsure"]);

/** Null is an explicitly withdrawn record. Undefined means we couldn't read it. */
function parsedAllergy(
  url: string,
  document: HealthDocument,
  etag: string | null = null,
): Allergy | null | undefined {
  const id = /\/records\/allergy-([a-zA-Z0-9_-]{1,128})\.ttl$/.exec(url)?.[1];
  if (!id) return;
  const iri = `${url}#it`;
  const subject = DataFactory.namedNode(iri);
  const count = (predicate: string) =>
    document.match(subject, DataFactory.namedNode(predicate)).size;
  const statement = NoKnownAllergies.parse(iri, document);
  const data = HealthAllergy.parse(iri, document);
  const details = new Details(iri, document, DataFactory);
  if (statement) {
    if (
      data ||
      !statement.statedOn ||
      count(`${profile}statedOn`) !== 1 ||
      count(`${NS.SCHEMA}name`) ||
      count(`${NS.SCHEMA}description`) ||
      fields.some((field) => count(profile + field))
    )
      return;
    return {
      ...blankAllergy,
      id,
      etag,
      kind: "none",
      name: noneName,
      date: statement.statedOn.toISOString().slice(0, 10),
    };
  }
  if (
    !data ||
    count(`${profile}statedOn`) ||
    fields.some((field) => count(profile + field) !== Number(data[field] !== undefined))
  )
    return;
  const verification = data.verificationStatus ?? "unconfirmed";
  if (excluded.has(verification)) return null;
  if (
    !details.name?.trim() ||
    statementName(details.name) ||
    count(`${NS.SCHEMA}name`) !== 1 ||
    count(`${NS.SCHEMA}description`) !== Number(details.note !== undefined) ||
    !verificationCodes.has(verification) ||
    !clinicalCodes.has(data.clinicalStatus ?? "unknown") ||
    !severities.has(data.reactionSeverity ?? "") ||
    !kinds.has(data.allergyKind ?? "unsure")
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
    ...(details.source ? { reportedBy: details.source } : {}),
    status: data.clinicalStatus ?? "unknown",
    verification,
  };
}
export function allergyIn(url: string, document: HealthDocument, etag: string | null = null) {
  return parsedAllergy(url, document, etag) ?? undefined;
}

export interface AllergyList {
  items: Allergy[];
  incomplete: boolean;
}
export async function readAllergies(store: HealthStore): Promise<AllergyList> {
  const start = store.base + prefix;
  const listing = await store.listing("records/").catch(() => {
    throw new IncompleteAllergies();
  });
  const urls = new Set(listing.filter((url) => url.startsWith(start) && url.endsWith(".ttl")));
  const found = await mapConcurrent([...urls], async (url) => {
    if (!/^[a-zA-Z0-9_-]{1,128}\.ttl$/.test(url.slice(start.length))) return;
    try {
      const { document, etag } = await store.read(url);
      return parsedAllergy(url, document, etag);
    } catch {
      return undefined;
    }
  });
  const incomplete = found.includes(undefined);
  const items = found
    .filter((item): item is Allergy => !!item && (!incomplete || item.kind !== "none"))
    .sort((a, b) => a.name.localeCompare(b.name));
  return { items, incomplete };
}

export class IncompleteAllergies extends Error {
  constructor() {
    super("Couldn't read every allergy record");
  }
}

/** Sharing a partial list could conceal a reaction. Require every read. */
export async function loadAllergies(store: HealthStore) {
  const { items, incomplete } = await readAllergies(store);
  if (incomplete) throw new IncompleteAllergies();
  return items;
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
/** This is a literal name comparison. Never infer ingredients or clinical significance. */
export function allergyWarnings(list: readonly AllergyDraft[], names: readonly string[]) {
  const selected = new Set(names.map(key));
  const warnings = new Set<string>();
  for (const entry of list) {
    if (
      entry.kind === "none" ||
      !selected.has(key(entry.name)) ||
      (entry.status !== "active" && entry.status !== "unknown")
    )
      continue;
    const label = entry.kind === "unsure" ? "allergy or intolerance" : entry.kind;
    const description = entry.status === "active" ? `active ${label}` : `${label} (status unknown)`;
    const detail = [entry.reaction, entry.severity, entry.verification].filter(Boolean).join(" · ");
    warnings.add(`${entry.name} matches your ${description}. ${detail}`);
  }
  return [...warnings];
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
    item.reportedBy && `Reported by ${item.reportedBy}`,
    item.confirmedBy &&
      (item.verification === "confirmed"
        ? `Confirmed by ${item.confirmedBy}`
        : `Name on record · ${item.confirmedBy}`),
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
async function confirmAttempt(
  store: HealthStore,
  path: string,
  draft: AllergyDraft,
  error: unknown,
) {
  const read = await store.read(path).catch(() => undefined);
  if (!read?.etag) throw error;
  const stored = allergyIn(read.url, read.document);
  const desired =
    draft.kind === "none"
      ? { ...blankAllergy, kind: "none", name: noneName, date: draft.date }
      : { ...draft, name: draft.name.trim() };
  if (
    !stored ||
    stored.reportedBy !== desired.reportedBy ||
    (Object.keys(blankAllergy) as (keyof AllergyDraft)[]).some(
      (key) => stored[key] !== desired[key],
    )
  )
    throw error;
  // Reconciliation must pass the same owner-only check as a normal write.
  await store.confirm(read.url, undefined);
}

export async function saveAllergy(
  store: HealthStore,
  id: string,
  draft: AllergyDraft,
  old?: Allergy,
) {
  if (old && (old.kind === "none") !== (draft.kind === "none"))
    throw new TypeError("Changed record kind");
  const path = filename(id);
  const iri = `${store.base}${path}#it`;
  let document: HealthDocument;
  try {
    document = old ? await existing(store, id, old) : emptyHealthDocument();
  } catch (error) {
    if (old?.etag && old.id === id && error instanceof HealthIoError && error.status === 412)
      return confirmAttempt(store, path, draft, error);
    throw error;
  }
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
    if (draft.reportedBy !== undefined) details.source = draft.reportedBy;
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
  if (!allergyIn(store.base + path, document)) throw new TypeError("Invalid allergy record");
  await store.initialize();
  try {
    await store.write(path, document, old ? { etag: old.etag as string } : { create: true });
  } catch (error) {
    if (
      error instanceof HealthPrivacyError ||
      (error instanceof HealthIoError && error.status < 500)
    )
      throw error;
    await confirmAttempt(store, path, draft, error);
  }
}
export class UnconfirmedAllergyRemoval extends Error {
  constructor(readonly undo: () => Promise<void>) {
    super("Couldn't confirm deletion. Undo is available if the record was deleted.");
  }
}
export async function removeAllergy(store: HealthStore, old: Allergy) {
  const document = await existing(store, old.id, old);
  const path = filename(old.id);
  const iri = `${store.base}${path}#it`;
  if (
    document.match(DataFactory.namedNode(iri)).size !== document.size ||
    !allergyIn(store.base + path, document)
  )
    throw new TypeError("This file contains other data");
  const undo = async () => {
    await store.initialize();
    await store.write(path, document, { create: true });
  };
  try {
    await store.remove(path, old.etag as string);
  } catch (error) {
    if (error instanceof HealthIoError && error.status === 202)
      throw new UnconfirmedAllergyRemoval(undo);
    if (error instanceof HealthIoError && error.status < 500) throw error;
    try {
      await store.read(path);
    } catch (readError) {
      if (readError instanceof RdfFetchError && readError.status === 404) return undo;
      throw new UnconfirmedAllergyRemoval(undo);
    }
    throw error;
  }
  return undo;
}
