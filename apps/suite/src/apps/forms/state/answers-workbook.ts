// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
import type { PodSession } from "@/lib/session/pod-session";
import type { Answer } from "../lib/answers";
import type { FormModel } from "../lib/questions";

/** Sheets creates the workbook and keeps the form reference for an explicit refresh. */
export async function answersWorkbook(
  session: PodSession,
  form: FormModel,
  answers: readonly Answer[],
  now = new Date(),
): Promise<string> {
  const { createAnswersWorkbook } = await import("../../sheets/lib/form-answers");
  return createAnswersWorkbook(session, form, answers, now);
}
