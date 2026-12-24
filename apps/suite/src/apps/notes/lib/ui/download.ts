// AUTHORED-BY Claude Opus 5.6
import { downloadBlobUrl } from "@jeswr/suite-ui/blob-url";

/** Hands the person a file made on this page. */
export function downloadFile(name: string, type: string, text: string): void {
  const url = downloadBlobUrl(new Blob([text], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}
