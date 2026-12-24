// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button, toast } from "@jeswr/suite-ui";
import { Upload } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef } from "react";
import { fileDelimiter, importTitle, readDelimitedText } from "../lib/csv/import";
import { painted } from "../lib/pause";
import { workbookHref } from "../lib/routes";
import { csvImportFailure } from "../lib/univer-spike/csv";
import { LIMITS, XlsxImportError } from "../lib/xlsx/common";
import { useWorkbookService } from "../state/service";

/** Upload a CSV or Excel file as a new spreadsheet and open it. */
export function UploadSpreadsheet() {
  const service = useWorkbookService();
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const working = useRef(false);
  return (
    <>
      <Button variant="outline" onClick={() => working.current || input.current?.click()}>
        <Upload aria-hidden="true" size={18} />
        Upload
      </Button>
      <input
        className="sr-only"
        tabIndex={-1}
        ref={input}
        type="file"
        accept=".csv,.tsv,.tab,.xlsx,text/csv,text/tab-separated-values,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        aria-label="Spreadsheet file to upload"
        onChange={async (event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (!file || working.current) return;
          const excel =
            /\.xlsx$/i.test(file.name) ||
            file.type === "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
          const leftOut: string[] = [];
          working.current = true;
          // A large file takes seconds, and the page can do nothing else while it is read.
          const progress = toast.loading(`Opening ${file.name}…`);
          try {
            await painted();
            // Read as text, one of these would open as a sheet of nonsense.
            if (/\.(?:xls|xlsb|ods|numbers)$/i.test(file.name))
              throw new XlsxImportError(
                "Sheets opens .xlsx and .csv files. Save this file as .xlsx, then upload it again.",
              );
            if (/\.xlsm$/i.test(file.name))
              throw new XlsxImportError(
                "Sheets can't open Excel files with macros (.xlsm). Save this file as .xlsx, then upload it again.",
              );
            if (excel && file.size > LIMITS.compressedBytes)
              throw new XlsxImportError("Excel files must be 50 MiB or smaller");
            const opened = excel
              ? await service.createFromXlsx({
                  title: file.name.replace(/\.xlsx$/i, ""),
                  data: new Uint8Array(await file.arrayBuffer()),
                  leftOut,
                })
              : await service.createFromCsv({
                  title: importTitle(file.name),
                  csv: await readDelimitedText(file),
                  delimiter: fileDelimiter(file.name, file.type),
                });
            router.push(workbookHref(opened.container));
            if (leftOut.length)
              toast.info("Some of this Excel file was left out", {
                description: (
                  <ul className="list-disc pl-4">
                    {leftOut.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                ),
                // Until it is closed: nothing else says what is missing.
                duration: Number.POSITIVE_INFINITY,
              });
          } catch (error) {
            // An Excel file's own problem (too large, a password, macros) says what's wrong.
            toast.error(
              error instanceof XlsxImportError
                ? error.message
                : excel
                  ? "Couldn't import this Excel file"
                  : (csvImportFailure(error) ?? "Couldn't import this CSV"),
            );
          } finally {
            working.current = false;
            toast.dismiss(progress);
          }
        }}
      />
    </>
  );
}
