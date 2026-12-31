// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
"use client";
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import type { ReactNode, Ref } from "react";
import { formatDateTime, formatDay, formatDays, formatTime } from "@/lib/dates";
import { allergySummary } from "../lib/data/allergies";
import {
  type Appointment,
  type DailySummary,
  type DoseCount,
  EVENING_FROM,
  type MedicineRow,
  NOON,
  type OccasionalSummary,
  type PressureRow,
  type PressureSummary,
  type Span,
  type SymptomSummary,
  type WeightSummary,
} from "../lib/data/appointment";
import { CATALOGUE } from "../lib/data/metrics";
import { type ClinicalRecord, currentScheduleStart } from "../lib/data/records";
import { diaryDay } from "../lib/diary-time";
import { capital, chartValueText, gapText, readingText } from "../lib/format";
import { scheduleText } from "./medication-detail";

function directions(record: ClinicalRecord) {
  if (record.frequency === "other") return scheduleText(record);
  const first = currentScheduleStart(record);
  if (!first) return `Last recorded directions (${scheduleText(record)})`;
  if (first === record.date) return scheduleText(record);
  const time = first.length > 10 ? ` at ${first.slice(11, 16)} (${record.timeZone})` : "";
  return `${scheduleText(record)}. Current schedule from ${formatDay(first.slice(0, 10))}${time}`;
}

export const PARTS = [
  ["allergies", "Allergies and intolerances"],
  ["allergyNotes", "My allergy notes"],
  ["medicines", "Medicines"],
  ["conditions", "Conditions"],
  ["immunisations", "Immunisations"],
  ["pressure", "Blood pressure"],
  ["weight", "Weight"],
  ["heartRate", "Heart rate"],
  ["sleep", "Sleep"],
  ["steps", "Steps"],
  ["occasional", "Blood glucose, temperature, oxygen and height"],
  ["symptoms", "Symptoms from my diary"],
  ["notes", "My notes on medicines, conditions and immunisations"],
] as const;
export type Part = (typeof PARTS)[number][0];

const plural = (count: number, noun: string) =>
  `${count.toLocaleString()} ${noun}${count === 1 ? "" : "s"}`;
function dosesText(doses: DoseCount | null): string {
  if (!doses) return "None logged";
  const { taken, skipped, expected, since, more } = doses;
  return [
    expected === null
      ? `Taken ${plural(taken, "time")}`
      : `${taken.toLocaleString()} of ${expected.toLocaleString()} taken`,
    skipped ? `${skipped.toLocaleString()} skipped` : "",
    since ? `counted from ${formatDay(since)}` : "",
    more?.taken ? `and ${more.taken.toLocaleString()} more logged as taken` : "",
    more?.skipped ? `and ${more.skipped.toLocaleString()} more logged as skipped` : "",
  ]
    .filter(Boolean)
    .join(", ");
}
const pressure = (high: number, low: number) => `${Math.round(high)}/${Math.round(low)}`;
const between = ({ least, most }: Span) =>
  least === most ? `${Math.round(least)}` : `${Math.round(least)} to ${Math.round(most)}`;
const hour = (value: number) => formatTime(new Date(2001, 0, 1, value));
const partOfDay = (part: PressureRow["part"]) =>
  part === "all"
    ? "All readings"
    : part === "morning"
      ? `Morning, before ${hour(NOON)}`
      : `Evening, from ${hour(EVENING_FROM)}`;

/** Every table here is small enough to read cell by cell: a caption, column and row headings. */
function Table({
  caption,
  columns,
  rows,
}: {
  caption: string;
  columns: readonly string[];
  rows: readonly { key: string; cells: readonly ReactNode[] }[];
}) {
  return (
    <table>
      <caption>{caption}</caption>
      <thead>
        <tr>
          {columns.map((column) => (
            <th key={column} scope="col">
              {column}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map(({ key, cells: [first, ...rest] }) => (
          <tr key={key}>
            <th scope="row">{first}</th>
            {rest.map((cell, index) => (
              <td key={columns[index + 1]}>{cell}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h3>{title}</h3>
      {children}
    </section>
  );
}
function Named({ record, notes }: { record: ClinicalRecord; notes: boolean }) {
  return (
    <>
      {record.name}
      {notes && record.note && <span className="hlt-visit-note">{record.note}</span>}
    </>
  );
}
function BloodPressure({ value }: { value: PressureSummary }) {
  const reading = ({ systolic, diastolic, timed }: PressureSummary["listed"][number]) => ({
    key: systolic.iri,
    cells: [
      timed ? formatDateTime(systolic.at) : `${formatDay(systolic.at)}, time not recorded`,
      pressure(systolic.value, diastolic.value),
    ],
  });
  return (
    <Block title="Blood pressure">
      {value.rows.length > 0 && (
        <Table
          caption="Averages and ranges, in mmHg"
          columns={["Time of day", "Readings", "Average", "Upper (systolic)", "Lower (diastolic)"]}
          rows={value.rows.map((row) => ({
            key: row.part,
            cells: [
              partOfDay(row.part),
              row.count.toLocaleString(),
              pressure(row.systolic.average, row.diastolic.average),
              between(row.systolic),
              between(row.diastolic),
            ],
          }))}
        />
      )}
      {value.listed.length > 0 && (
        <Table
          caption={
            value.total > value.listed.length
              ? `The latest ${value.listed.length} of ${value.total.toLocaleString()} readings, in mmHg. The averages and ranges use all of them.`
              : "Each reading, in mmHg"
          }
          columns={["When", "Reading"]}
          rows={value.listed.map(reading)}
        />
      )}
      {value.unpaired > 0 && (
        <p>Left out: {plural(value.unpaired, "value")} without a matching upper or lower number.</p>
      )}
    </Block>
  );
}
function Weight({ value }: { value: WeightSummary }) {
  const { first, last, count, least, most } = value;
  const weight = (amount: number) => readingText("weight", amount);
  const on = (entry: typeof first) => `${weight(entry.value)} on ${formatDay(entry.at)}`;
  const change = gapText("weight", first.value, last.value);
  return (
    <Block title="Weight">
      {count === 1 ? (
        <p>{on(last)}, the only reading.</p>
      ) : (
        <p>
          {on(first)}, then {on(last)}:{" "}
          {change ? `${change} ${last.value > first.value ? "more" : "less"}` : "no change"}. Lowest{" "}
          {weight(least)}, highest {weight(most)}, from {plural(count, "reading")}.
        </p>
      )}
    </Block>
  );
}
function Daily({ rows }: { rows: readonly DailySummary[] }) {
  const has = (kind: DailySummary["kind"]) => rows.some((row) => row.kind === kind);
  const totals = [has("sleep") && "sleep", has("steps") && "steps"].filter(Boolean).join(" and ");
  const overlapping = rows.flatMap(({ kind, overlapping: days }) =>
    days ? [`${kind} on ${plural(days, "day")}`] : [],
  );
  return (
    <Block title="Daily averages">
      <Table
        caption="Averages over the days with something recorded"
        columns={["Measurement", "Average", "Lowest to highest", "Days"]}
        rows={rows.map(({ kind, average, least, most, days }) => ({
          key: kind,
          cells: [
            CATALOGUE.find(({ id }) => id === kind)?.label,
            chartValueText(kind, average),
            `${chartValueText(kind, least)} to ${chartValueText(kind, most)}`,
            days.toLocaleString(),
          ],
        }))}
      />
      <p>
        {has("heartRate") &&
          "Heart rate is every reading, at rest or not: the average of each day's average, and the lowest and highest single reading. "}
        {totals && `For ${totals}, the lowest and highest are whole days.`}
        {overlapping.length > 0 &&
          ` More than one device, app or file recorded ${overlapping.join(" and ")}. On those days the one with the highest total is used, and they aren't added together.`}
      </p>
    </Block>
  );
}
function Occasional({ rows }: { rows: readonly OccasionalSummary[] }) {
  return (
    <Block title="Other readings">
      <Table
        caption="Averages and ranges of every reading, and the latest one"
        columns={["Measurement", "Average", "Lowest to highest", "Readings", "Latest"]}
        rows={rows.map(({ kind, average, least, most, count, last }) => ({
          key: kind,
          cells: [
            CATALOGUE.find(({ id }) => id === kind)?.label,
            readingText(kind, average),
            least === most
              ? readingText(kind, least)
              : `${readingText(kind, least)} to ${readingText(kind, most)}`,
            count.toLocaleString(),
            `${readingText(kind, last.value)} on ${formatDay(last.at)}`,
          ],
        }))}
      />
    </Block>
  );
}
function Symptoms({ rows }: { rows: readonly SymptomSummary[] }) {
  return (
    <Block title="Symptoms">
      <Table
        caption="From my diary. Severity is from 0 (none) to 10 (worst)."
        columns={["Symptom", "Times", "Usual severity", "Last"]}
        rows={rows.map(({ type, count, usual, worst, last }) => ({
          key: type,
          cells: [
            capital(type.replaceAll("-", " ")),
            count.toLocaleString(),
            usual === null
              ? "Not recorded"
              : usual === worst
                ? usual
                : `${usual}, highest ${worst}`,
            formatDay(last),
          ],
        }))}
      />
    </Block>
  );
}

/** What the reader chose but has nothing recorded for, so it is left out of the page. */
export function emptyParts(
  include: ReadonlySet<Part>,
  data: Appointment,
  symptoms: readonly SymptomSummary[],
): string[] {
  const filled: Record<Part, boolean> = {
    allergies: true,
    allergyNotes: true,
    medicines: data.medicines.length > 0 || data.stopped.length > 0,
    conditions: data.conditions.length > 0,
    immunisations: data.immunisations.length > 0,
    pressure: data.pressure !== null,
    weight: data.weight !== null,
    heartRate: data.daily.some(({ kind }) => kind === "heartRate"),
    sleep: data.daily.some(({ kind }) => kind === "sleep"),
    steps: data.daily.some(({ kind }) => kind === "steps"),
    // Most people never measure these, so nobody needs telling that they aren't there.
    occasional: true,
    symptoms: symptoms.length > 0,
    notes: true,
  };
  return PARTS.filter(([part]) => include.has(part) && !filled[part]).map(([, label]) => label);
}

/** The page itself, on screen as it will be printed. */
export function AppointmentSheet({
  sheetRef,
  data,
  symptoms,
  unreadDiary,
  include,
  name,
  dates,
  questions,
  now,
}: {
  sheetRef?: Ref<HTMLElement>;
  data: Appointment;
  symptoms: readonly SymptomSummary[];
  unreadDiary: number;
  include: ReadonlySet<Part>;
  name: string | undefined;
  dates: { from: string; to: string };
  questions: string;
  now: Date;
}) {
  const notes = include.has("notes");
  const daily = data.daily.filter(({ kind }) => include.has(kind));
  const medicines = (title: string, rows: readonly MedicineRow[]) => (
    <Block title={title}>
      <Table
        caption="Doses taken are the ones I logged in these dates"
        columns={["Medicine", "Dose and times", "Doses taken"]}
        rows={rows.map(({ record, doses }) => ({
          key: record.iri,
          cells: [
            <Named key="name" record={record} notes={notes} />,
            [
              record.dose,
              directions(record),
              record.date &&
                `${record.date > diaryDay(now) ? "medicine starts" : "medicine since"} ${formatDay(record.date)}`,
              record.endDate && `until ${formatDay(record.endDate)}`,
            ]
              .filter(Boolean)
              .join(", "),
            dosesText(doses),
          ],
        }))}
      />
    </Block>
  );
  const dated = (title: string, records: readonly ClinicalRecord[], column: string) => (
    <Block title={title}>
      <Table
        caption={`All ${title.toLowerCase()}, whatever their date`}
        columns={["Name", column]}
        rows={records.map((record) => ({
          key: record.iri,
          cells: [
            <Named key="name" record={record} notes={notes} />,
            record.date ? formatDay(record.date) : "No date",
          ],
        }))}
      />
    </Block>
  );
  return (
    <section ref={sheetRef} className="hlt-panel hlt-visit" aria-labelledby="hlt-visit-title">
      <header>
        <h2 id="hlt-visit-title">Health summary{name ? ` for ${name}` : ""}</h2>
        <p>{formatDays(dates.from, dates.to)}</p>
        <p className="hlt-muted hlt-small">
          Made on {formatDay(now)} from records I keep myself in Health.
        </p>
      </header>
      {include.has("allergies") && data.allergies?.length && (
        <Block title="Allergies and intolerances">
          {data.allergies.map((item) => (
            <p key={item.id}>{allergySummary(item, include.has("allergyNotes"))}</p>
          ))}
        </Block>
      )}
      {include.has("medicines") &&
        data.medicines.length > 0 &&
        medicines("Current medicines", data.medicines)}
      {include.has("medicines") &&
        data.stopped.length > 0 &&
        medicines(`Medicines stopped since ${formatDay(dates.from)}`, data.stopped)}
      {include.has("conditions") &&
        data.conditions.length > 0 &&
        dated("Conditions", data.conditions, "Recorded")}
      {include.has("immunisations") &&
        data.immunisations.length > 0 &&
        dated("Immunisations", data.immunisations, "Received")}
      {include.has("pressure") && data.pressure && <BloodPressure value={data.pressure} />}
      {include.has("weight") && data.weight && <Weight value={data.weight} />}
      {daily.length > 0 && <Daily rows={daily} />}
      {include.has("occasional") && data.occasional.length > 0 && (
        <Occasional rows={data.occasional} />
      )}
      {data.foreign > 0 && (
        <p>Left out: {plural(data.foreign, "reading")} in a unit that Health doesn't use.</p>
      )}
      {include.has("symptoms") && symptoms.length > 0 && <Symptoms rows={symptoms} />}
      {include.has("symptoms") && unreadDiary > 0 && (
        <p>
          {plural(unreadDiary, "part")} of the diary couldn't be read, so some symptoms may be
          missing.
        </p>
      )}
      {questions.trim() && (
        <Block title="Things I want to ask">
          <p className="hlt-visit-questions">{questions.trim()}</p>
        </Block>
      )}
    </section>
  );
}
