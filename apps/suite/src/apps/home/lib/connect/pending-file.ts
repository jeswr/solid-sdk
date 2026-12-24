// AUTHORED-BY Claude Opus 5.6
import type { ExportMatch } from "@jeswr/pod-connectors";

export interface PendingFile {
  readonly file: File;
  readonly match: ExportMatch;
}

let pending: PendingFile | undefined;

/**
 * Hands a file the person confirmed on the Connect page to that service's page. It is kept in
 * this tab's memory only: a file is never stored on the device or put in an address.
 */
export function setPendingFile(value: PendingFile): void {
  pending = value;
}

/** Take the file meant for this service, once. A file for another service is dropped. */
export function takePendingFile(service: string): PendingFile | undefined {
  const value = pending;
  pending = undefined;
  return value?.match.adapterId === service ? value : undefined;
}
