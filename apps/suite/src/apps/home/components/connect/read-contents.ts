// AUTHORED-BY Claude Opus 5.6
import {
  type ExportMatch,
  type FilePreview,
  fileAdapterById,
  IntegrationSyncError,
  previewFileImport,
} from "@jeswr/pod-connectors";
import { connectorErrorCopy } from "../../lib/connect/copy";
import { openMatched } from "./import-service";

export interface ContentsRequest {
  readonly file: File;
  readonly match: ExportMatch;
  /** The service's name, for the reason it can't be added. */
  readonly service: string;
}
/** What the file holds, or why adding it would fail. Neither when that is left for the import. */
export interface ContentsAnswer {
  readonly preview?: FilePreview;
  readonly reason?: string;
}

/** Nothing is saved. This reads the file as an import would, so it belongs in a worker. */
export async function readContents({
  file,
  match,
  service,
}: ContentsRequest): Promise<ContentsAnswer> {
  try {
    const adapter = fileAdapterById(match.adapterId);
    if (!adapter) return {};
    const signal = new AbortController().signal;
    const files = (await openMatched(file, match, signal)).map((opened) => opened.file);
    const preview = await previewFileImport({ adapter, files });
    return preview ? { preview } : {};
  } catch (error) {
    // The importer would refuse it in the same words. Anything else is left for it to say.
    return error instanceof IntegrationSyncError
      ? { reason: connectorErrorCopy(error, service) }
      : {};
  }
}
