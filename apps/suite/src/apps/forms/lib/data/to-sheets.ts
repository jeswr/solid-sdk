// AUTHORED-BY Claude Opus 5.6
import { appFolderFetch } from "@/lib/app-folder";
import { encodeRef } from "@/lib/refs";
import type { PodSession } from "@/lib/session/pod-session";
import type { Answer } from "../answers";
import { answersCsv } from "../csv";
import type { FormModel } from "../questions";

/** Make a private spreadsheet of these answers as they are now, and give the page that opens it. */
export async function answersToSheets(
  session: PodSession,
  form: FormModel,
  answers: readonly Answer[],
): Promise<string> {
  const { createWorkbookService } = await import("@/apps/sheets/lib/workbook");
  const service = createWorkbookService({
    fetch: appFolderFetch(session, "sheets"),
    podRoot: session.storageUrl,
    webId: session.webId,
  });
  const { container } = await service.createFromCsv({
    title: `${form.label?.trim() || "Untitled form"} (answers)`,
    csv: answersCsv(form, answers, { asWritten: true }),
    sheetName: "Answers",
    delimiter: ",",
  });
  return `/sheets/s/${encodeRef(container)}`;
}
