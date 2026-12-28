// AUTHORED-BY Claude Opus 5.6
/**
 * A document made into its Office file, for the picker. Each app's own export does the work, and
 * is loaded only when a document of that app is chosen.
 */
import type { DriveClient } from "@/apps/drive/lib/client/client";
import type { PodSession } from "@/lib/session/pod-session";
import { type Choice, ChoiceError, officeName } from "./choices";

interface Made {
  readonly title: string | undefined;
  readonly blob: Blob;
  /** Pictures or drawings of it are not in the file. */
  readonly incomplete?: boolean;
}

async function word(client: DriveClient, session: PodSession, url: string): Promise<Made> {
  const [{ makeDocx, rowExport }, { readDocumentText }] = await Promise.all([
    import("@/apps/docs/editor/export-document"),
    import("@/apps/drive/lib/documents/documents"),
  ]);
  const { json, page } = await rowExport(url, session);
  const { title } = await readDocumentText(client, { url, name: "", kind: "file" });
  const { blob, leftOut } = await makeDocx(json, session, url, undefined, page);
  return { title, blob, incomplete: leftOut > 0 };
}

async function excel(session: PodSession, url: string): Promise<Made> {
  const [{ sheetsService }, { sendPending }, { lacksFilled }, { makeXlsx }] = await Promise.all([
    import("@/apps/drive/state/document-work"),
    import("@/apps/sheets/components/row-actions"),
    import("@/apps/sheets/lib/data/spills"),
    import("@/apps/sheets/lib/download"),
  ]);
  const service = await sheetsService(session);
  await sendPending(service, url);
  const { metadata, snapshot } = await service.open(url);
  if (lacksFilled(snapshot)) throw new ChoiceError("open");
  return { title: metadata.title, blob: await makeXlsx(snapshot) };
}

async function powerPoint(session: PodSession, url: string): Promise<Made> {
  const [{ connectSlides }, { makePptx }] = await Promise.all([
    import("@/apps/slides/lib/data/connect"),
    import("@/apps/slides/lib/export"),
  ]);
  const { deck } = await (await connectSlides(session)).read(url);
  const { blob, warning } = await makePptx(deck, session, url);
  return { title: deck.name, blob, incomplete: warning !== undefined };
}

export async function officeFile(
  client: DriveClient,
  session: PodSession,
  { app, url, name, type = "" }: Choice,
  { limit, signal }: { limit: number; signal: AbortSignal },
): Promise<{ file: File; incomplete: boolean }> {
  if (app !== "docs" && app !== "sheets" && app !== "slides") throw new ChoiceError("type");
  const {
    title,
    blob,
    incomplete = false,
  } = await (app === "docs"
    ? word(client, session, url)
    : app === "sheets"
      ? excel(session, url)
      : powerPoint(session, url));
  signal.throwIfAborted();
  if (blob.size > limit) throw new ChoiceError("large");
  // The list may show only what the document's own file is called.
  return { file: new File([blob], title ? officeName(title, app) : name, { type }), incomplete };
}
