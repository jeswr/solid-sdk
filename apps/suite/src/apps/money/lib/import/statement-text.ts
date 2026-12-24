// AUTHORED-BY Claude Opus 5.6
import type { ImportFile } from "@jeswr/pod-connectors";
import { fileText } from "@jeswr/pod-connectors/core/file-stream";

export const MAX_STATEMENT_BYTES = 10 * 1024 * 1024;

/**
 * A statement's text. Banks still write windows-1252 and UTF-16; read as UTF-8, their names would
 * lose every accent. Money and Connect both read files here, so the same file gives the same
 * payments in both.
 */
export async function readStatementText(file: ImportFile): Promise<string> {
  let text = "";
  for await (const chunk of fileText(file, MAX_STATEMENT_BYTES)) text += chunk;
  return text;
}
