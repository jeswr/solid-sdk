// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
import { toast } from "@jeswr/suite-ui";
import { PrivateContainerError } from "@/lib/private-container-error";
import type { OpenedWorkbook, WorkbookService } from "../lib/contract";
import { lacksFilled } from "../lib/data/spills";
import { downloadAsExcel } from "../lib/download";
import { pendingSaves } from "../lib/pending-saves";

interface Row {
  container: string;
  title: string;
}

/** What the list does with a spreadsheet's contents starts from everything typed in this tab. */
export async function sendPending(service: WorkbookService, container: string) {
  const pending = pendingSaves.get(container, service.webId);
  await pending?.retry();
  if (pending?.dirty) throw new Error("Unsaved changes");
}

/**
 * Download a spreadsheet as an Excel file without opening it. The stored workbook holds only the
 * first cell of a pivot table or another formula that fills several, and only the open spreadsheet
 * can work the others out, so the person is sent there.
 */
export async function downloadRow(
  service: WorkbookService,
  { container, title }: Row,
  open?: (container: string) => void,
) {
  const note = toast.loading(`Preparing “${title}”…`);
  try {
    await sendPending(service, container);
    const { snapshot } = await service.open(container);
    if (lacksFilled(snapshot)) {
      toast(
        `Open “${title}” to download it. It has a pivot table or formula that is worked out only while it is open. Then choose File > Download as Excel.`,
        {
          duration: 12_000,
          ...(open && { action: { label: "Open", onClick: () => open(container) } }),
        },
      );
      return;
    }
    await downloadAsExcel(title, snapshot);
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
  } catch (error) {
    toast.error(
      error instanceof PrivateContainerError
        ? error.message
        : `Couldn't copy “${title}”. Try again.`,
    );
    return undefined;
  } finally {
    toast.dismiss(note);
  }
}
