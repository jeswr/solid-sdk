import { allergyResource } from "./allergy";
// AUTHORED-BY GPT-6.3 Astra

// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
import { CATEGORY_SYSTEM, concept, METRIC_CODES, quantity } from "./codes";
import { readTiming } from "./timing";
import {
  type FhirBundle,
  FhirExportError,
  type FhirExportOptions,
  type FhirResource,
  type HealthRecords,
  type ObservationResource,
  type Subject,
} from "./types";
import {
  array,
  arrayLength,
  checkCount,
  date,
  id,
  markdown,
  numeric,
  patientReference,
  periodOrdered,
  record,
  requireValid,
  text,
  uuid,
} from "./validation";

function subject(patientUrl: string | undefined): Subject {
  return patientUrl === undefined ? { display: "Patient not supplied" } : { reference: patientUrl };
}

function observation(input: unknown, patientUrl: string | undefined): ObservationResource {
  const value = record(input, ["id", "metric", "value", "unit", "effective", "source"], ["detail"]);
  const described = Object.hasOwn(value, "detail");
  requireValid(
    id(value.id) &&
      date(value.effective) &&
      markdown(value.source, "Source: ".length) &&
      (!described || markdown(value.detail, `Source: ${value.source}\n`.length)),
    "INVALID_INPUT",
    "Invalid observation fields",
  );
  requireValid(
    typeof value.metric === "string" && Object.hasOwn(METRIC_CODES, value.metric),
    "UNSUPPORTED_METRIC",
    "Unsupported health metric",
  );
  const metric = value.metric as keyof typeof METRIC_CODES;
  const mapping = METRIC_CODES[metric];
  requireValid(
    value.unit === mapping.unit,
    "UNIT_MISMATCH",
    "Convert the value to the required UCUM unit first",
  );
  const resource: ObservationResource = {
    resourceType: "Observation",
    id: value.id,
    status: "final",
    category: [concept(mapping.category, CATEGORY_SYSTEM)],
    code: concept(mapping.code),
    ...(patientUrl === undefined ? {} : { subject: subject(patientUrl) }),
    effectiveDateTime: value.effective,
    note: [{ text: `Source: ${value.source}${described ? `\n${value.detail}` : ""}` }],
  };
  if (metric === "bloodPressure") {
    const pressure = record(value.value, ["systolic", "diastolic"]);
    requireValid(
      numeric(pressure.systolic) && numeric(pressure.diastolic),
      "INVALID_INPUT",
      "Invalid blood pressure values",
    );
    resource.component = [
      { code: concept("8480-6"), valueQuantity: quantity(pressure.systolic, mapping.unit) },
      { code: concept("8462-4"), valueQuantity: quantity(pressure.diastolic, mapping.unit) },
    ];
  } else {
    requireValid(numeric(value.value), "INVALID_INPUT", "Invalid observation value");
    resource.valueQuantity = quantity(value.value, mapping.unit);
  }
  return resource;
}

function compare(a: string, b: string): number {
  return a < b ? -1 : Number(a > b);
}

function effective(resource: FhirResource): string {
  if (
    resource.resourceType === "Observation" ||
    resource.resourceType === "MedicationAdministration"
  )
    return resource.effectiveDateTime;
  if (resource.resourceType === "MedicationStatement") return resource.effectivePeriod.start;
  if (resource.resourceType === "Immunization") return resource.occurrenceDateTime;
  if (resource.resourceType === "AllergyIntolerance")
    return resource.onsetDateTime ?? resource.recordedDate ?? "0001-01-01";
  return resource.onsetDateTime;
}

/** Build fresh JSON data. All records validate before clock/UUID callbacks run. */
export function buildFhirBundle(input: HealthRecords, options: FhirExportOptions): FhirBundle {
  const data = record(
    input,
    ["observations", "medications", "conditions"],
    ["administrations", "immunizations", "allergies"],
  );
  const reported = Object.hasOwn(data, "allergies") ? data.allergies : [];
  const allergyCount = arrayLength(reported, "INVALID_INPUT");
  const given = Object.hasOwn(data, "administrations") ? data.administrations : [];
  const vaccines = Object.hasOwn(data, "immunizations") ? data.immunizations : [];
  const observationCount = arrayLength(data.observations, "INVALID_INPUT");
  const medicationCount = arrayLength(data.medications, "INVALID_INPUT");
  const conditionCount = arrayLength(data.conditions, "INVALID_INPUT");
  const administrationCount = arrayLength(given, "INVALID_INPUT");
  const immunizationCount = arrayLength(vaccines, "INVALID_INPUT");
  checkCount(
    observationCount +
      medicationCount +
      conditionCount +
      administrationCount +
      immunizationCount +
      allergyCount,
  );
  const injected = record(options, ["uuid", "clock"], ["patientReference"], "INVALID_OPTIONS");
  const { uuid: generateUuid, clock } = injected;
  requireValid(
    typeof generateUuid === "function" && typeof clock === "function",
    "INVALID_OPTIONS",
    "Clock and UUID generator are required",
  );
  requireValid(
    !Object.hasOwn(injected, "patientReference") || patientReference(injected.patientReference),
    "INVALID_OPTIONS",
    "Expected an absolute HTTP(S) Patient reference",
  );
  const patientUrl = injected.patientReference as string | undefined;
  const observations = array(data.observations, "INVALID_INPUT", observationCount);
  const medications = array(data.medications, "INVALID_INPUT", medicationCount);
  const conditions = array(data.conditions, "INVALID_INPUT", conditionCount);
  const administrations = array(given, "INVALID_INPUT", administrationCount);
  const immunizations = array(vaccines, "INVALID_INPUT", immunizationCount);
  const allergies = array(reported, "INVALID_INPUT", allergyCount);
  const resources: FhirResource[] = [];
  for (const value of observations) resources.push(observation(value, patientUrl));
  for (const item of medications) {
    const value = record(item, ["id", "name", "dosageText", "start"], ["end", "timing"]);
    requireValid(
      id(value.id) && text(value.name) && text(value.dosageText) && date(value.start),
      "INVALID_INPUT",
      "Invalid medication fields",
    );
    const effectivePeriod: { start: string; end?: string } = { start: value.start };
    if (Object.hasOwn(value, "end")) {
      requireValid(
        date(value.end) && periodOrdered(value.start, value.end),
        "INVALID_INPUT",
        "Invalid medication end date",
      );
      effectivePeriod.end = value.end;
    }
    resources.push({
      resourceType: "MedicationStatement",
      id: value.id,
      status: "unknown",
      medicationCodeableConcept: { text: value.name },
      subject: subject(patientUrl),
      effectivePeriod,
      dosage: [
        {
          text: value.dosageText,
          ...(value.timing !== undefined ? { timing: readTiming(value.timing) } : {}),
        },
      ],
    });
  }
  for (const item of conditions) {
    const value = record(item, ["id", "name", "onset"]);
    requireValid(
      id(value.id) && text(value.name) && date(value.onset),
      "INVALID_INPUT",
      "Invalid condition fields",
    );
    resources.push({
      resourceType: "Condition",
      id: value.id,
      code: { text: value.name },
      subject: subject(patientUrl),
      onsetDateTime: value.onset,
    });
  }
  for (const item of administrations) {
    const value = record(item, ["id", "name", "effective", "taken"]);
    requireValid(
      id(value.id) &&
        text(value.name) &&
        date(value.effective, false) &&
        typeof value.taken === "boolean",
      "INVALID_INPUT",
      "Invalid medication administration fields",
    );
    resources.push({
      resourceType: "MedicationAdministration",
      id: value.id,
      status: value.taken ? "completed" : "not-done",
      medicationCodeableConcept: { text: value.name },
      subject: subject(patientUrl),
      effectiveDateTime: value.effective,
    });
  }
  for (const item of immunizations) {
    const value = record(item, ["id", "name", "occurrence"]);
    requireValid(
      id(value.id) && text(value.name) && date(value.occurrence),
      "INVALID_INPUT",
      "Invalid immunization fields",
    );
    resources.push({
      resourceType: "Immunization",
      id: value.id,
      status: "completed",
      vaccineCode: { text: value.name },
      patient: subject(patientUrl),
      occurrenceDateTime: value.occurrence,
    });
  }
  for (const entry of allergies)
    resources.push(allergyResource(entry, subject(patientUrl), "build"));
  const ids = new Set<string>();
  for (const resource of resources) {
    const key = `${resource.resourceType}/${resource.id}`;
    requireValid(!ids.has(key), "INVALID_INPUT", "Duplicate resource ID within a kind");
    ids.add(key);
  }
  resources.sort(
    (a, b) =>
      compare(a.resourceType, b.resourceType) ||
      Date.parse(effective(a)) - Date.parse(effective(b)) ||
      compare(a.id, b.id),
  );
  let timestamp: string;
  try {
    const now: unknown = Reflect.apply(clock, options, []);
    requireValid(now instanceof Date, "INVALID_OPTIONS", "Clock must return a Date");
    // Format the Date value itself, without invoking callback-supplied methods.
    timestamp = Date.prototype.toISOString.call(now);
  } catch {
    throw new FhirExportError("INVALID_OPTIONS", "Clock must return a valid Date");
  }
  requireValid(date(timestamp, false), "INVALID_OPTIONS", "Clock is outside the FHIR date range");
  const urls = new Set<string>();
  const entry = resources.map((resource) => {
    let generated: unknown;
    try {
      generated = Reflect.apply(generateUuid, options, []);
    } catch {
      throw new FhirExportError("INVALID_OPTIONS", "UUID generator failed");
    }
    requireValid(uuid(generated), "INVALID_OPTIONS", "UUID generator must return a UUID");
    const fullUrl = `urn:uuid:${generated.toLowerCase()}`;
    requireValid(!urls.has(fullUrl), "INVALID_OPTIONS", "UUID generator returned a duplicate");
    urls.add(fullUrl);
    return { fullUrl, resource };
  });
  return {
    resourceType: "Bundle",
    type: "collection",
    timestamp,
    ...(entry.length === 0 ? {} : { entry }),
  };
}

/** Stable key order comes from the explicit resource builders, never input key order. */
export function serialiseFhirBundle(input: HealthRecords, options: FhirExportOptions): string {
  return JSON.stringify(buildFhirBundle(input, options));
}
