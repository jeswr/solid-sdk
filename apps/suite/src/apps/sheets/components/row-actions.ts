// AUTHORED-BY Claude Opus 5.6
import { toast } from "@jeswr/suite-ui";
import type { OpenedWorkbook, WorkbookService } from "../lib/contract";
import { downloadAsExcel } from "../lib/download";
import { pendingSaves } from "../lib/pending-saves";

interface Row {
  container: string;
  title: string;
}

/** What the list does with a spreadsheet's contents starts from everything typed in this tab. */
async function sendPending(service: WorkbookService, container: string) {
  const pending = pendingSaves.get(container, service.webId);
  await pending?.retry();
  if (pending?.dirty) throw new Error("Unsaved changes");
}

/** Download a spreadsheet as an Excel file without opening it. */
export async function downloadRow(service: WorkbookService, { container, title }: Row) {
  const note = toast.loading(`Preparing “${title}”…`);
  try {
    await sendPending(service, container);
    await downloadAsExcel(title, (await service.open(container)).snapshot);
  } catch {
    toast.error(`Couldn't download “${title}”. Try again.`);
  } finally {
    toast.dismiss(note);
  }
}

/** Copy a spreadsheet and stay on the list. */
export async function copyRow(
  service: WorkbookService,
  { container, title }: Row,
  show: (copy: OpenedWorkbook) => void,
): Promise<OpenedWorkbook | undefined> {
  const note = toast.loading(`Copying “${title}”…`);
  const name = `${title} (copy)`;
  try {
    await sendPending(service, container);
    const copy = await service.copy(container, name);
    toast.success(`Made “${name}”`, { action: { label: "Open", onClick: () => show(copy) } });
    return copy;
  } catch {
    toast.error(`Couldn't copy “${title}”. Try again.`);
    return undefined;
  } finally {
    toast.dismiss(note);
  }
}
