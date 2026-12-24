// AUTHORED-BY Claude Opus 5.6
import { toast } from "@jeswr/suite-ui";
import { saveBlob } from "@/lib/native/save-file";

/**
 * Saves a file for a person. `missing` says that it may leave something out, when that couldn't be
 * read, and `note` what else to know about it.
 */
export async function saveCsv(csv: string, name: string, missing: boolean, note?: string) {
  try {
    const saved = await saveBlob(
      new Blob([csv], { type: "text/csv;charset=utf-8" }),
      name,
      "text/csv",
    );
    if (saved && note) toast.message(note);
    if (saved && missing)
      toast.message(
        "Some of your data couldn't be read just now, so this file may leave transactions out",
      );
  } catch {
    toast.error("Couldn't save the file. Try again.");
  }
}
