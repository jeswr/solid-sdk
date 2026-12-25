// AUTHORED-BY Claude Opus 5.6
import { downloadBlobUrl } from "@jeswr/suite-ui/blob-url";

/** Hands the person a file made on this page. */
export function downloadFile(name: string, type: string, text: string): void {
  downloadBlob(name, new Blob([text], { type }));
}

export function downloadBlob(name: string, file: Blob): void {
  const url = downloadBlobUrl(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}
