// AUTHORED-BY Claude Opus 5.6
import { appFolderFetch } from "@/lib/app-folder";
import { formatDay } from "@/lib/dates";
import type { PodSession } from "@/lib/session/pod-session";
import { workbookHref } from "../../sheets/lib/routes";
import type { Answer } from "../lib/answers";
import { answersCsv } from "../lib/csv";
import type { FormModel } from "../lib/questions";

/**
 * Put the answers in a new spreadsheet, and say where it opens. It is a copy as they are now: it
 * goes to the person's Sheets folder, and later answers are not added to it.
 */
export async function answersWorkbook(
  session: PodSession,
  form: FormModel,
  answers: readonly Answer[],
  now = new Date(),
): Promise<string> {
  const { createWorkbookService } = await import("../../sheets/lib/workbook");
  const service = createWorkbookService({
    fetch: appFolderFetch(session, "sheets"),
    podRoot: session.storageUrl,
    webId: session.webId,
  });
  const name = form.label?.trim() || "Untitled form";
  const book = await service.createFromCsv({
    title: `${name}: answers on ${formatDay(now)}`,
    csv: answersCsv(form, answers, { forSheets: true }),
    sheetName: "Answers",
    delimiter: ",",
  });
  return workbookHref(book.container);
}
