// AUTHORED-BY Claude Opus 5.6
import { readFile } from "node:fs/promises";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type ColumnChoice,
  chooseColumn,
  guessColumns,
  missingColumn,
  unitIn,
} from "../src/apps/health/lib/csv/columns";
import {
  type CsvMapping,
  type CsvReadings,
  readReadings,
  toMeasurements,
} from "../src/apps/health/lib/csv/read";
import {
  type CsvTable,
  csvRecords,
  findDelimiter,
  readTables,
} from "../src/apps/health/lib/csv/table";
import { readWhen } from "../src/apps/health/lib/csv/when";
import { toFhirRecords } from "../src/apps/health/lib/data/export";
import { isImported, startsAsleep } from "../src/apps/health/lib/data/metrics";

const NOW = new Date("2026-11-01T12:00:00Z");
const fixture = (name: string) =>
  readFile(new URL(`../e2e/health/fixtures/csv/${name}`, import.meta.url), "utf8");
async function tableOf(text: string) {
  return (await readTables(text))[0] as CsvTable;
}
const guessed = (table: CsvTable) => guessColumns(table.header, table.rows);
async function readText(text: string, mapping: Partial<CsvMapping> = {}): Promise<CsvReadings> {
  const table = await tableOf(text);
  return readReadings(table, { columns: guessed(table), ...mapping }, NOW);
}
const values = ({ readings }: CsvReadings) =>
  readings.map((entry) => entry.values.map(({ value }) => value));
const roles = (columns: readonly ColumnChoice[]) => columns.map(({ role }) => role);
afterEach(() => vi.unstubAllEnvs());

describe("finding the rows", () => {
  it("counts lines as an editor does, past quoted line breaks, stray quotes and blank rows", () => {
    const rows = [...csvRecords('\uFEFFa,"b ""x""\r\nc"\r\n\r\n , \r1,2" tall\n3,"4', ",")];
    expect(rows).toEqual([
      { line: 1, cells: ["a", 'b "x"\r\nc'] },
      { line: 5, cells: ["1", "2 tall"] },
      { line: 6, cells: ["3", "4"] },
    ]);
  });
  it.each([
    [",", "Date,Weight\n2026-04-03,72.5"],
    [";", "Date;Weight\n03/04/2026;72,5"],
    ["\t", "Date\tWeight\n03/04/2026\t72,5"],
    ["|", "03/04/2026|72,5\n04/04/2026|72,1"],
    [",", "nothing here"],
  ])("finds the delimiter %j", (delimiter, text) => {
    expect(findDelimiter(text)).toBe(delimiter);
  });
  it("skips what an app prints above the names, and takes names it doesn't know", async () => {
    const table = await tableOf("com.maker.pressure,63,4\nstart_time,systolic\n2026-04-03,120");
    expect(table).toMatchObject({ title: "", header: ["start_time", "systolic"] });
    expect(table.rows).toHaveLength(1);
    expect(await tableOf("Quando,Quanto\n2026-04-03,72")).toMatchObject({
      header: ["Quando", "Quanto"],
      rows: [{ line: 2 }],
    });
    expect(await tableOf("2026-04-03,72")).toMatchObject({ header: [], rows: [{ line: 1 }] });
    expect(await readTables("\n")).toEqual([]);
    // Dates but nothing Health knows is still a table, for a person to say what it holds.
    expect(await tableOf("Date,Mood\n2026-04-03,3")).toMatchObject({ header: ["Date", "Mood"] });
  });
  it("lets the page breathe in a long file, and stops when it is no longer wanted", async () => {
    const text = `Date,Steps\n${Array.from({ length: 5000 }, (_, row) => `2026-04-03,${row + 1}\n`).join("")}`;
    let turns = 0;
    const timer = setInterval(() => turns++, 0);
    const table = await tableOf(text);
    const read = await readReadings(table, { columns: guessed(table) }, NOW);
    clearInterval(timer);
    expect(read.readings).toHaveLength(5000);
    expect(turns).toBeGreaterThan(3);
    const stopped = AbortSignal.abort();
    await expect(readTables(text, stopped)).rejects.toThrow();
    await expect(readReadings(table, { columns: guessed(table) }, NOW, stopped)).rejects.toThrow();
  });
});

describe("guessing the columns", () => {
  const guess = (header: string, row = "") =>
    guessColumns(header.split(","), [{ cells: row.split(",") }]);
  it("takes the day's average rather than its extremes and what else a scale says", () => {
    expect(
      guess(
        "Date,Average heart rate (bpm),Max heart rate (bpm),Step count,Average weight (kg),Min weight (kg),Fat mass (kg)",
        "2026-04-03,61,90,8000,72.5,72,20",
      ),
    ).toEqual([
      { role: "date" },
      { role: "heartRate" },
      { role: "skip" },
      { role: "steps" },
      { role: "weight", unit: "kg" },
      { role: "skip" },
      { role: "skip" },
    ]);
  });
  it("reads technical names, other languages and both values in one cell", () => {
    expect(
      roles(guess("com.maker.start_time,com.maker.systolic,com.maker.diastolic", "2026-04-03,1,2")),
    ).toEqual(["date", "systolic", "diastolic"]);
    expect(roles(guess("Datum,Uhrzeit,Gewicht,Puls", "03.04.2026,07:24,72,60"))).toEqual([
      "date",
      "time",
      "weight",
      "heartRate",
    ]);
    expect(roles(guess("Time,Reading,Notes", "2026-04-03 07:24,130 Sys / 87 Dia,"))).toEqual([
      "date",
      "pressure",
      "skip",
    ]);
    // A reading of something else, and a pair that already has its own columns.
    expect(roles(guess("Date,Reading", "2026-04-03,5.4"))).toEqual(["date", "skip"]);
    expect(roles(guess("Date,BP,Sys,Dia", "2026-04-03,120/80,120,80"))).toEqual([
      "date",
      "skip",
      "systolic",
      "diastolic",
    ]);
  });
  it("without names goes by what the cells look like", () => {
    const rows = [{ cells: ["x", "2026-04-03", "07:24", "120/80", "72.5"] }];
    expect(roles(guessColumns([], rows))).toEqual(["skip", "date", "time", "pressure", "skip"]);
  });
  it("offers a column for cells beyond the names, and reads rows that stop short", async () => {
    const rows = [{ cells: ["2026-04-03", "72"] }, { cells: ["2026-04-04", "71", "tired"] }];
    expect(roles(guessColumns(["Date", "Weight"], rows))).toEqual(["date", "weight", "skip"]);
    const read = await readText("Notes,Pulse,Date\nwell,61,2026-04-03\nforgot,62");
    expect(values(read)).toEqual([[61]]);
    expect(read.problems).toEqual([{ line: 3, reason: "There is no date." }]);
  });
  it("gives a role to one column, and says what is missing", () => {
    const start = guess("Date,Sys,Dia,BP,Weight (lb)", "2026-04-03,120,80,120/80,160");
    expect(missingColumn(start)).toBeUndefined();
    const both = chooseColumn(start, 3, "pressure", "BP");
    expect(roles(both)).toEqual(["date", "skip", "skip", "pressure", "weight"]);
    expect(roles(chooseColumn(both, 1, "systolic", "Sys"))[3]).toBe("skip");
    expect(roles(chooseColumn(both, 2, "diastolic", "Dia"))[3]).toBe("skip");
    expect(chooseColumn(start, 1, "weight", "Sys")[4]).toEqual({ role: "skip" });
    expect(missingColumn(chooseColumn(start, 1, "skip", "Sys"))).toMatch(/systolic and diastolic/);
    expect(missingColumn(chooseColumn(start, 0, "skip", "Date"))).toMatch(/dates/);
    expect(missingColumn([{ role: "date" }, { role: "time" }])).toMatch(/at least one/);
    expect(unitIn("steps", "kg")).toBeUndefined();
  });
});

describe("reading dates", () => {
  const iso = (date: string, time = "", order: "day-first" | "month-first" = "day-first") => {
    const when = readWhen(date, time, order, NOW);
    return "problem" in when ? when.problem : when.at.toISOString();
  };
  it.each([
    ["2026-04-03", "07:24", "2026-04-03T06:24:00.000Z"],
    ["2026-04-03 07:24:05.000", "", "2026-04-03T06:24:05.000Z"],
    ["2026-04-03T07:24:00Z", "", "2026-04-03T07:24:00.000Z"],
    ["2026-04-03 07:24 +05:30", "", "2026-04-03T01:54:00.000Z"],
    ["2026-04-03 07:24 -0100", "", "2026-04-03T08:24:00.000Z"],
    ["20260403", "7.24", "2026-04-03T06:24:00.000Z"],
    ["3/4/26", "12:05 am", "2026-04-02T23:05:00.000Z"],
    ["3 Apr 2026, 7:24 p.m.", "", "2026-04-03T18:24:00.000Z"],
    ["Fri 3rd April 2026", "7 pm", "2026-04-03T18:00:00.000Z"],
    ["Sept 3, 2026", "", "2026-09-03T11:00:00.000Z"],
    // As in the form: a day is that day, and today is now.
    ["2026-04-03", "", "2026-04-03T11:00:00.000Z"],
    ["2026-11-01", "", "2026-11-01T12:00:00.000Z"],
  ])("reads %s %s", (date, time, expected) => {
    vi.stubEnv("TZ", "Europe/London");
    expect(iso(date, time)).toBe(expected);
  });
  it("says why one can't be used", () => {
    expect(iso("")).toBe("There is no date.");
    for (const date of ["soon", "31/02/2026", "13/13/2026", "3 Smarch 2026"])
      expect(iso(date)).toBe(`“${date}” isn't a date Health can read.`);
    for (const time of ["7", "25:00", "7:61", "13 pm", "7:10:75", "late"])
      expect(iso("2026-04-03", time)).toBe(`“${time}” isn't a time Health can read.`);
    expect(iso("2026-12-24")).toBe("2026-12-24 is still to come.");
  });
});

describe("reading the rows", () => {
  it("reads a home-made file with decimal commas, once told which way its dates go", async () => {
    vi.stubEnv("TZ", "UTC");
    const text = await fixture("home-made.csv");
    const asked = await readText(text);
    expect(asked.unclearDate).toMatchObject({ written: "03/04/2026" });
    expect(asked.readings).toEqual([]);
    const read = await readText(text, { order: "day-first" });
    expect(read.readings[0]).toMatchObject({ line: 2, at: new Date("2026-04-03T07:24:00Z") });
    expect(values(read)).toEqual([
      [61],
      [72.5],
      [128, 82],
      [64],
      [70],
      [300, 90],
      [58],
      [72.1],
      [119, 79],
    ]);
    expect(read.readings.filter(({ unusual }) => unusual).map(({ line }) => line)).toEqual([5]);
    expect(read.problems).toEqual([
      { line: 4, reason: "Blood pressure needs a systolic and a diastolic value." },
      { line: 6, reason: "“yesterday” isn't a date Health can read." },
    ]);
    const american = await readText(text, { order: "month-first" });
    expect(american.readings[0]?.at).toEqual(new Date("2026-03-04T07:24:00Z"));
  });
  it("doesn't ask when any date in the file settles the order", async () => {
    vi.stubEnv("TZ", "UTC");
    const read = await readText("Date,Steps\n03/04/2026,1\n25/04/2026,2");
    expect(read.readings.map(({ at }) => at.toISOString().slice(0, 10))).toEqual([
      "2026-04-03",
      "2026-04-25",
    ]);
    // Dates that disagree with each other settle nothing.
    const mixed = await readText("Date,Steps\n03/04/2026,1\n25/04/2026,2\n04/25/2026,3");
    expect(mixed.unclearDate?.written).toBe("03/04/2026");
    expect((await readText("Date,Steps\n02/02/2026,1")).readings).toHaveLength(1);
  });
  it("reads each table of a Fitbit export", async () => {
    vi.stubEnv("TZ", "UTC");
    const tables = await readTables(await fixture("fitbit.csv"));
    // Food has nothing for Health, and isn't mistaken for more weights.
    expect(tables.map(({ title, rows }) => [title, rows.length])).toEqual([
      ["Body", 2],
      ["Activities", 2],
      ["Sleep", 2],
    ]);
    const [body, activities, sleep] = tables as [CsvTable, CsvTable, CsvTable];
    const read = (table: CsvTable, columns = guessed(table)) =>
      readReadings(table, { columns }, NOW);
    // The file doesn't say whether a weight is in kilograms or pounds.
    expect(await read(body)).toMatchObject({
      needsUnit: [1],
      readings: [],
      problems: [],
      empty: 0,
    });
    const pounds = guessed(body).map((column) =>
      column.role === "weight" ? { ...column, unit: "lb" as const } : column,
    );
    expect((await read(body, pounds)).readings[0]?.values[0]?.value).toBeCloseTo(63.562, 3);
    expect(values(await read(activities))).toEqual([[13845], [15389]]);
    const nights = await read(sleep);
    expect(values(nights)).toEqual([[350 * 60], [332 * 60]]);
    // Noted when somebody woke, like a night typed in.
    expect(nights.readings[0]?.at).toEqual(new Date("2026-10-30T09:55:00Z"));
  });
  it.each([
    ["Weight", "11 st 4 lb", 71.668],
    ["Weight", "11st 4", 71.668],
    ["Weight", "72,5 kg", 72.5],
    ["Weight (lbs)", "160", 72.575],
    ["Weight (stone)", "11.5", 73.028],
    ["Sleep", "7:30", 27000],
    ["Sleep", "7h 30m", 27000],
    ["Sleep", "7 h", 25200],
    ["Sleep", "7:30:15", 27015],
    ["Sleep", "45 min", 2700],
    ["Sleep (hours)", "7,5", 27000],
    ["Sleep (s)", "27,000", 27000],
    ["Steps", "12.345", 12345],
    ["Pulse", "61 bpm", 61],
    ["Blood pressure", "128/82 mmHg", 128],
    ["Blood pressure", "130 Sys / 87 Dia", 130],
  ])("reads a %s of %s", async (name, cell, expected) => {
    const read = await readText(`Date;${name}\n2026-04-03;${cell}`);
    expect(read.problems).toEqual([]);
    expect(values(read)[0]?.[0]).toBeCloseTo(expected, 2);
  });
  it.each([
    ["Weight (kg)", "heavy", "Weight “heavy” isn't a number Health can read."],
    ["Weight (kg)", "72 apples", "Weight “72 apples” isn't a number Health can read."],
    ["Weight (kg)", "72 kg!", "Weight “72 kg!” isn't a number Health can read."],
    ["Weight (kg)", "-72", "Weight “-72” isn't a number Health can read."],
    ["Pulse", "6l", "Heart rate “6l” isn't a number Health can read."],
    ["Steps", "12.5", "Steps “12.5” isn't a whole number."],
  ])("says why a %s of %s is left out", async (name, cell, reason) => {
    const read = await readText(`Date;${name}\n2026-04-03;${cell}`);
    expect(read).toMatchObject({ readings: [], problems: [{ line: 2, reason }], empty: 0 });
  });
  it("keeps the other rows of a blood pressure column when one has a slip in it", async () => {
    const read = await readText(
      "Date;Blood pressure\n2026-04-02;12O/8O\n2026-04-03;120/8O\n2026-04-04;118/79",
    );
    expect(values(read)).toEqual([[118, 79]]);
    expect(read.problems.at(-1)).toEqual({
      line: 3,
      reason: "Diastolic “8O” isn't a number Health can read.",
    });
  });
  it("leaves out rows with nothing measured and rows that repeat, and keeps a day's parts", async () => {
    const read = await readText(
      "Date,Steps,Pulse\n2026-04-03,0,\n2026-04-04,N/A,--\n2026-04-05,,60\n2026-04-05,,60\n2026-04-06,500,\n2026-04-06,700,\n2026-04-06,500,",
    );
    // The same total twice is one day's total written twice, not two parts of it.
    expect(read).toMatchObject({ empty: 2, repeated: 2 });
    expect(values(read)).toEqual([[60], [500], [700]]);
    expect(new Set(read.readings.map(({ identity }) => identity)).size).toBe(3);
  });
});

describe("rows that could be read wrongly", () => {
  it("refuses a row that a comma without quotes cut in two", async () => {
    const read = await readText(
      'Date,Steps,Notes\n2026-04-01,980,\n2026-04-02,9,876,\n2026-04-03,9,876,far\n2026-04-04,"9,876",',
    );
    expect(values(read)).toEqual([[980], [9876]]);
    expect(read.problems.map(({ line }) => line)).toEqual([3, 4]);
    expect(read.problems[0]?.reason).toContain("more cells than there are columns");
    const weights = await readText("Date,Weight (kg)\n2026-04-01,72,5\n2026-04-02,71,9");
    expect(weights).toMatchObject({ readings: [], problems: [{ line: 2 }, { line: 3 }] });
    // Without names, the narrowest row says how many cells there should be.
    const bare = await readText("2026-04-01,980\n2026-04-02,9,876", {
      columns: [{ role: "date" }, { role: "steps" }, { role: "skip" }],
    });
    expect(values(bare)).toEqual([[980]]);
    expect(bare.problems).toHaveLength(1);
  });
  it("still reads a file whose every row ends with a comma, and a cell somebody gave a role", async () => {
    const trailing = await readText("Date,Steps\n2026-04-01,980,\n2026-04-02,870,");
    expect(values(trailing)).toEqual([[980], [870]]);
    const extra = await readText("Date,Steps\n2026-04-01,980,61", {
      columns: [{ role: "date" }, { role: "steps" }, { role: "heartRate" }],
    });
    expect(values(extra)).toEqual([[980], [61]]);
  });
  it("reads times in UTC when there is an offset column, unless a time names its own zone", async () => {
    vi.stubEnv("TZ", "Asia/Tokyo");
    const text =
      "start_time,systolic,diastolic,time_offset\n2026-04-03 22:24,120,80,UTC+0900\n2026-04-03 22:24+01:00,121,80,UTC+0900";
    const read = await readText(text);
    expect(read.readings.map(({ at }) => at.toISOString())).toEqual([
      "2026-04-03T22:24:00.000Z",
      "2026-04-03T21:24:00.000Z",
    ]);
    const table = await tableOf(text);
    expect(roles(guessed(table))).toEqual(["date", "systolic", "diastolic", "offset"]);
    const local = await readText(text, {
      columns: chooseColumn(guessed(table), 3, "skip", "time_offset"),
    });
    expect(local.readings[0]?.at.toISOString()).toBe("2026-04-03T13:24:00.000Z");
  });
  it("takes the time from its own column when the date is written as midnight", async () => {
    vi.stubEnv("TZ", "UTC");
    const read = await readText(
      "Date,Time,Pulse\n2026-04-03 00:00:00,07:24,61\n2026-04-03 00:00:00,19:24,61\n2026-04-03 00:00:00,,62\n2026-04-03 06:00,07:24,63",
    );
    expect(read.readings.map(({ at }) => at.toISOString().slice(11, 16))).toEqual([
      "07:24",
      "19:24",
      "00:00",
      "06:00",
    ]);
  });
  it("asks about what a slip or another habit would explain", async () => {
    const swapped = await readText("Date,Sys,Dia\n2026-04-03,80,120\n2026-04-04,120,80");
    expect(swapped.readings.map(({ unusual }) => unusual)).toEqual([true, false]);
    const stones = await readText(
      "Date,Weight (stone)\n2026-04-03,11.10\n2026-04-04,11.75\n2026-04-05,11\n2026-04-06,11.0",
    );
    expect(stones.readings.map(({ unusual }) => unusual)).toEqual([true, false, false, false]);
    expect(stones.readings[0]?.doubt).toBe("“11.10” read as a decimal");
    const columns = guessColumns(
      ["Date", "Minutes to fall asleep", "Minutes asleep", "Sleep_hr", "HR"],
      [],
    );
    expect(roles(columns)).toEqual(["date", "skip", "sleep", "skip", "heartRate"]);
  });
  it("keeps a day without a time at the same moment all day, and says it has none", async () => {
    vi.stubEnv("TZ", "America/New_York");
    const at = (now: string) => {
      const when = readWhen("2026-10-31", "", "day-first", new Date(now));
      return "at" in when ? when.at.toISOString() : when.problem;
    };
    // Eight in the evening there is November in UTC, where the month is decided.
    expect(at("2026-11-01T00:30:00Z")).toBe("2026-10-31T16:00:00.000Z");
    expect(at("2026-11-02T00:30:00Z")).toBe("2026-10-31T16:00:00.000Z");
    expect(at("2026-10-31T12:00:00Z")).toBe("2026-10-31T12:00:00.000Z");
    expect(at("2026-10-30T12:00:00Z")).toBe("2026-10-31 is still to come.");
    const read = await readText("Date,Time,Pulse,Steps\n2026-04-03,,61,500\n2026-04-04,07:24,62,");
    expect(read.readings.map(({ timed }) => timed)).toEqual([false, false, true]);
    const saved = await toMeasurements(read.readings, {
      base: "https://a.test/health/",
      source: "a.csv",
      fingerprint: async (text) => btoa(text).replace(/\W/g, ""),
    });
    expect(saved.map(({ kind, note }) => [kind, note])).toEqual([
      ["heartRate", "Time not recorded"],
      ["steps", undefined],
      ["heartRate", undefined],
    ]);
  });
});

describe("where the readings are saved", () => {
  const options = {
    base: "https://a.test/health/",
    source: "bp.csv",
    fingerprint: async (t: string) => btoa(t).replace(/\W/g, ""),
  };
  it("is the same for the same reading, in another file, date style and time zone", async () => {
    const saved = async (text: string, zone: string) => {
      vi.stubEnv("TZ", zone);
      return (await toMeasurements((await readText(text)).readings, options)).map(({ iri }) => iri);
    };
    const first = await saved("Date,Time,Pulse\n2026-04-13,07:24,61", "UTC");
    expect(await saved("Datum;Puls\n13.04.2026 07:24;61", "Asia/Tokyo")).toEqual(first);
    expect(first[0]).toMatch(/#csv-\w+$/);
    // A total that grew is the same reading; another weight is another one.
    const steps = (count: number) => saved(`Date,Steps\n2026-04-13,${count}`, "UTC");
    expect(await steps(9000)).toEqual(await steps(4000));
    const weight = (kg: number) => saved(`Date,Weight (kg)\n2026-04-13,${kg}`, "UTC");
    expect(await weight(72)).not.toEqual(await weight(73));
  });
  it("keeps blood pressure pairs together for the FHIR export, even two at one time", async () => {
    const read = await readText("Date,Sys,Dia\n2026-04-13 07:24,128,82\n2026-04-13 07:24,125,80");
    const entries = await toMeasurements(read.readings, options);
    expect(entries.every((entry) => isImported(entry) && !startsAsleep(entry))).toBe(true);
    const { records, skipped } = toFhirRecords(entries, [], []);
    expect(skipped.unpairedBloodPressure).toBe(0);
    expect(records.observations.map(({ value }) => value)).toEqual(
      expect.arrayContaining([
        { systolic: 128, diastolic: 82 },
        { systolic: 125, diastolic: 80 },
      ]),
    );
  });
});
