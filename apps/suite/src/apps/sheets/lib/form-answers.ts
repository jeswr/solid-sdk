// AUTHORED-BY GPT-6.3 Astra
import type { ICellData, IWorkbookData, IWorksheetData } from "@univerjs/core";
import { appFolderFetch } from "@/lib/app-folder";
import { formatDay } from "@/lib/dates";
import { mapConcurrent } from "@/lib/parallel";
import type { PodSession } from "@/lib/session/pod-session";
import type { Answer } from "../../forms/lib/answers";
import { formCandidates, readCandidate } from "../../forms/lib/data/browse";
import { formReader, openForms } from "../../forms/lib/data/open-store";
import {
  createFormsStore,
  type FormsStore,
  type ReceivedAnswers,
} from "../../forms/lib/data/store";
import {
  asked,
  cellsOf,
  type FieldDescriptor,
  type FormModel,
  OTHER,
  otherKey,
} from "../../forms/lib/questions";
import { score } from "../../forms/lib/quiz";
import { formFile } from "./answer-source";
import type { Snapshot } from "./contract";
import { checkCopyDestination } from "./private-copy";
import { workbookHref } from "./routes";
import { csvToWorkbook } from "./univer-spike/workbook";
import { LIMITS } from "./xlsx/common";

export class FormAnswersError extends Error {}

export { answerSource } from "./answer-source";

function ownFile(folder: string, form: FormModel) {
  const file = form.shape.slice(folder.length, -"#form".length);
  if (!formFile(file) || form.shape !== `${folder + file}#form` || form.deleted)
    throw new FormAnswersError("Choose a form from your own Forms folder.");
  return file;
}

const time = (date: Date) => date.toISOString().slice(0, 19).replace("T", " ");
/** Display lists in one cell, including answers longer than the summaries in Forms. */
function answerCell(field: FieldDescriptor, { values, files }: Answer): string | number {
  const fieldValue = (key: string) => (Object.hasOwn(values, key) ? values[key] : undefined);
  const value = fieldValue(field.key);
  if (value === undefined) return "";
  const items = Array.isArray(value) ? value : [value];
  const [only] = items;
  if (items.length === 1 && typeof only === "number" && Number.isFinite(only) && !field.options)
    return only;
  return items
    .map((item) => {
      if (field.files) return files?.get(String(item)) ?? "A file that is no longer here";
      if (item instanceof Date)
        return field.kind === "date" ? item.toISOString().slice(0, 10) : `${time(item)} UTC`;
      if (typeof item === "boolean") return item ? "Yes" : "No";
      if (typeof item === "object") return JSON.stringify(item);
      const words = fieldValue(otherKey(field));
      const other = Array.isArray(words) ? words[0] : words;
      if (item === OTHER && typeof other === "string" && other.trim()) return other;
      return field.options?.find((option) => option.value === String(item))?.label ?? String(item);
    })
    .join("; ");
}

/** No CSV type guessing: a string is always a string, even a formula, date or reference number. */
export function answerSnapshot(
  folder: string,
  form: FormModel,
  answers: readonly Answer[],
  title: string,
): Snapshot {
  const file = ownFile(folder, form);
  const fields = asked(form).flatMap(cellsOf);
  const marks = answers.map((answer) => score(form, answer.values));
  const marked = marks.some(Boolean);
  const headings = [
    "Sent (UTC)",
    "Says they are (not checked)",
    ...(marked ? ["Marks", "Out of"] : []),
    ...fields.map((field) => field.label?.trim() || "Question"),
  ];
  if (
    headings.length > LIMITS.columns ||
    (answers.length + 1) * headings.length > LIMITS.cells ||
    answers.length >= LIMITS.rows
  )
    throw new FormAnswersError("These answers need more cells than a spreadsheet can hold.");
  let text = 0;
  const data: Record<number, Record<number, ICellData>> = {};
  const row = (r: number, values: (string | number)[]) => {
    const cells: Record<number, ICellData> = {};
    for (const [column, value] of values.entries()) {
      if (typeof value === "string") text += value.length;
      if (text > LIMITS.text)
        throw new FormAnswersError("These answers contain too much text for one sheet.");
      cells[column] = {
        v: value,
        t: typeof value === "number" ? 2 : 1,
        ...(r === 0 && { s: { bl: 1 } }),
      };
    }
    data[r] = cells;
  };
  row(0, headings);
  for (const [i, answer] of answers.entries()) {
    const mark = marks[i];
    row(i + 1, [
      answer.sent ? time(answer.sent) : "",
      answer.sender ?? "",
      ...(marked ? [mark?.got ?? "", mark?.of ?? ""] : []),
      ...fields.map((field) => answerCell(field, answer)),
    ]);
  }
  const book = csvToWorkbook("new", title, [{ id: "sheet1", name: "Answers", csv: "" }]);
  Object.assign(book.sheets.sheet1 as object, {
    rowCount: answers.length + 1,
    columnCount: headings.length,
    cellData: data,
    rowData: { 0: { h: 32 } },
    columnData: Object.fromEntries(
      headings.map((label, i) => [
        i,
        { w: i === 0 ? 172 : Math.max(140, Math.min(300, label.length * 9 + 22)) },
      ]),
    ),
    freeze: { xSplit: 0, ySplit: 1, startRow: 1, startColumn: -1 },
    custom: { formAnswers: { version: 1, file } },
  });
  return book as unknown as Snapshot;
}

/** Called only from the form owner's Open in Sheets action. */
export async function createAnswersWorkbook(
  session: PodSession,
  form: FormModel,
  answers: readonly Answer[],
  now: Date,
) {
  const title = `${form.label?.trim() || "Untitled form"}: answers on ${formatDay(now)}`;
  const snapshot = answerSnapshot(new URL("forms/", session.storageUrl).href, form, answers, title);
  const { createWorkbookService } = await import("./workbook");
  const service = createWorkbookService({
    fetch: appFolderFetch(session, "sheets"),
    checkCopy: () => checkCopyDestination(session),
    podRoot: session.storageUrl,
    webId: session.webId,
  });
  const book = await service.create({ title, snapshot, copy: true });
  return workbookHref(book.container);
}

/** Only forms with their own answers folder can supply rows. Browsing a person's
 * pod must not set up folders or read quiz keys and answers before they choose. */
export async function listAnswerForms(session: PodSession, signal: AbortSignal) {
  if (session.mode === "demo") {
    const { store } = await openForms(session);
    const { forms, skipped } = await store.list();
    return { formsFolder: store.formsFolder, forms, skipped };
  }
  const { storage, urls } = await formCandidates(session);
  const skipped: string[] = [];
  const listed = await mapConcurrent(
    urls,
    async (url) => {
      signal.throwIfAborted();
      try {
        return { url, model: await readCandidate(storage, url) };
      } catch {
        skipped.push(url);
        return undefined;
      }
    },
    3,
  );
  return {
    formsFolder: new URL("forms/", session.storageUrl).href,
    forms: listed.filter((item) => item !== undefined),
    skipped,
  };
}

/** Keep the same reader as Forms for marks, files and multi-page answers.
 * Only the demo prepares sample data. A refresh uses a fresh read cache. */
export async function answerReader(
  session: PodSession,
): Promise<Pick<FormsStore, "read" | "answers" | "formsFolder">> {
  if (session.mode === "demo") return (await openForms(session)).store;
  const { storage } = await formReader(session);
  const readOnly = async () => {
    throw new Error("Sheets can only read form answers.");
  };
  return createFormsStore({
    storage,
    formsFolder: new URL("forms/", session.storageUrl).href,
    copiesFolder: readOnly,
    keysFolder: readOnly,
  });
}

export interface AnswerPreview {
  file: string;
  label: string;
  count: number;
  skipped: number;
  unmarked: boolean;
  snapshot: Snapshot;
}

/** Read all pages when explicitly asked. Refuse a moving list instead of silently missing rows. */
export async function readFormAnswers(
  store: Pick<FormsStore, "read" | "answers" | "formsFolder">,
  file: string,
  signal?: AbortSignal,
  progress?: (page: number, pages: number) => void,
): Promise<AnswerPreview> {
  if (!formFile(file)) throw new FormAnswersError("Choose a form from your own Forms folder.");
  signal?.throwIfAborted();
  const stored = await store.read(store.formsFolder + file);
  const { model } = stored;
  if (ownFile(store.formsFolder, model) !== file)
    throw new FormAnswersError("The form has changed. Choose it again.");
  const answers: Answer[] = [];
  const skipped = new Set<string>();
  const seen = new Set<string>();
  const submissions = new Set<string>();
  const changed = () =>
    new FormAnswersError("The answers changed while Sheets was reading them. Try again.");
  const read = async (index: number) => {
    signal?.throwIfAborted();
    const result = await store.answers(model, index);
    signal?.throwIfAborted();
    if (result.vanished) throw changed();
    return result;
  };
  const first = await read(0);
  const agrees = (current: ReceivedAnswers) =>
    current.pages === first.pages &&
    current.total === first.total &&
    current.newest?.getTime() === first.newest?.getTime();
  let size = 0;
  for (let i = 0; i < first.pages; i++) {
    const result = i === 0 ? first : await read(i);
    if (result.page !== i || !agrees(result)) throw changed();
    progress?.(i + 1, first.pages);
    for (const url of result.unreadable) skipped.add(url);
    for (const [index, answer] of result.answers.entries()) {
      for (const url of answer.urls) {
        if (seen.has(url)) throw changed();
        seen.add(url);
      }
      // Count every file for the consistency check, but keep only the newest
      // copy of a submission. Forms compares the subject, sender and all values.
      const key = result.retryKeys?.[index];
      if (key !== undefined) {
        if (submissions.has(key)) continue;
        submissions.add(key);
      }
      size += JSON.stringify(answer.values).length;
      if (size > 2 * LIMITS.text)
        throw new FormAnswersError("These answers contain too much text for one sheet.");
      answers.push(answer);
    }
  }
  // A form may have lost an answer between listing and reading it. Files
  // reported as unreadable are accounted for separately and shown in the preview.
  if (seen.size + skipped.size < first.total) throw changed();
  if (first.pages > 1) {
    // New answers arrive at the front. Recheck the first page as well as the counts.
    const last = await read(0);
    const files = (result: ReceivedAnswers) =>
      JSON.stringify(result.answers.map((answer) => answer.urls));
    if (
      !agrees(last) ||
      files(last) !== files(first) ||
      first.retryKeys?.some((key, index) => key !== last.retryKeys?.[index])
    )
      throw changed();
  }
  const label = model.label?.trim() || "Untitled form";
  return {
    file,
    label,
    count: answers.length,
    skipped: skipped.size,
    unmarked: !!model.quiz?.unread,
    snapshot: answerSnapshot(store.formsFolder, model, answers, label),
  };
}

/** Exact comparison with the live cells, never a potentially stale flag stored by a peer. */
export function matchingAnswers(snapshot: Snapshot, preview: AnswerPreview): string | undefined {
  const book = snapshot as unknown as IWorkbookData;
  const source = (preview.snapshot as unknown as IWorkbookData).sheets.sheet1;
  const expected = source?.cellData;
  if (!expected) return;
  const same = (sheet: Partial<IWorksheetData>) => {
    for (const row of Object.keys(expected)) {
      const fields = expected[Number(row)];
      if (!fields) return false;
      for (const col of Object.keys(fields)) {
        const cell = fields[Number(col)];
        const live = sheet.cellData?.[Number(row)]?.[Number(col)];
        if (!cell || live?.f || live?.si || live?.p || (live?.v ?? "") !== cell.v) return false;
      }
    }
    // A shorter new table might be the prefix of the old one after a deletion.
    for (const row of Object.keys(sheet.cellData ?? {})) {
      const fields = sheet.cellData?.[Number(row)];
      for (const col of Object.keys(fields ?? {})) {
        const cell = fields?.[Number(col)];
        if (
          !expected[Number(row)]?.[Number(col)] &&
          (cell?.f || cell?.si || cell?.p || (cell?.v ?? "") !== "")
        )
          return false;
      }
    }
    return true;
  };
  for (const [id, sheet] of Object.entries(book.sheets)) {
    const link = sheet?.custom?.formAnswers;
    if (sheet && !sheet.hidden && link?.version === 1 && link.file === preview.file && same(sheet))
      return id;
  }
}
