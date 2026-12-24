// AUTHORED-BY Claude Opus 5.6
/**
 * What this device keeps of other people's spreadsheets: the list of those opened, and for each
 * one that could be edited, a copy of its cells with any edit its owner's pod has not received.
 */
import type { Doc } from "yjs";
import type { SuiteAccount } from "@/shell/session/types";
import { forgetWorkbook, openedWorkbooks } from "../opened-shared";
import { workbookMirrorName } from "./mirror-name";

const NAME = /^suite\.sheets\.workbook:(\[.*\])(?::retired)?$/;

/** The names of this device's databases; undefined in a browser that can't list them. */
async function databases(): Promise<string[] | undefined> {
  if (typeof indexedDB === "undefined") return [];
  const found = await indexedDB.databases?.().catch(() => undefined);
  return found?.flatMap(({ name }) => name ?? []);
}

/** The workbooks an account has copies of on this device, or undefined as above. */
async function copied(webId: string): Promise<string[] | undefined> {
  return (await databases())?.flatMap((name) => {
    try {
      const [account, workbook] = JSON.parse(NAME.exec(name)?.[1] ?? "[]") as unknown[];
      return account === webId && typeof workbook === "string" ? [workbook] : [];
    } catch {
      return [];
    }
  });
}

/**
 * Put the edits this device still holds for a workbook that is now view only into `doc`, so the
 * person sees them and can keep them. `confirmed` is the edit log, when all of it could be read.
 * Answers whether there were any.
 */
export async function showUnsentEdits(
  webId: string,
  workbook: string,
  instanceId: string,
  doc: Doc,
  origin: unknown,
  confirmed?: Uint8Array,
): Promise<boolean> {
  const name = workbookMirrorName(webId, workbook, instanceId);
  if ((await databases())?.includes(name) === false) return false;
  const [{ applyUpdate, Doc, encodeStateAsUpdate }, local] = await Promise.all([
    import("yjs"),
    import("@jeswr/y-solid/local"),
  ]);
  const copy = new Doc();
  try {
    const mirror = await local.openLocalMirror(name, copy);
    try {
      if (!(await local.hasUnconfirmedLocalState(mirror, async () => confirmed))) return false;
      applyUpdate(doc, encodeStateAsUpdate(copy), origin);
      return true;
    } finally {
      await mirror.destroy();
    }
  } catch {
    // Unreadable, or kept by a newer version of the app: the workbook itself still opens.
    return false;
  } finally {
    copy.destroy();
  }
}

/** Remove this device's copy of a workbook, unless it holds edits that were never sent. */
export async function clearSentCopy(webId: string, workbook: string): Promise<boolean> {
  const { clearLocalMirrors, hasUnconfirmedLocalState, openLocalMirror } = await import(
    "@jeswr/y-solid/local"
  );
  const { Doc } = await import("yjs");
  const inspect = async <T>(
    name: string,
    look: (mirror: Awaited<ReturnType<typeof openLocalMirror>>) => Promise<T>,
  ) => {
    const doc = new Doc();
    try {
      const mirror = await openLocalMirror(name, doc);
      return await look(mirror).finally(() => mirror.destroy());
    } finally {
      doc.destroy();
    }
  };
  const namespace = workbookMirrorName(webId, workbook);
  const { active, retired, unsent } = await inspect(namespace, async (registry) => ({
    active: await registry.get("activeMirror"),
    // Copies of earlier incarnations are kept only for the unsent edits in them.
    retired: String((await registry.get("retiredMirrors")) ?? "[]") !== "[]",
    unsent: await hasUnconfirmedLocalState(registry),
  }));
  if (retired || unsent) return false;
  if (typeof active === "string" && (await inspect(active, (it) => hasUnconfirmedLocalState(it))))
    return false;
  await clearLocalMirrors(namespace);
  return true;
}

/**
 * At sign-out, forget the other people's spreadsheets this account opened here. One with edits
 * that were never sent stays, listed and stored, for the next time this account signs in: this
 * device has the only copy of them.
 */
export async function forgetOthersWorkbooks({
  webId,
  storageUrl,
}: Pick<SuiteAccount, "webId" | "storageUrl">): Promise<void> {
  const listed = openedWorkbooks(webId).map(({ container }) => container);
  const stored = (await copied(webId)) ?? listed;
  for (const workbook of new Set([...listed, ...stored])) {
    if (workbook.startsWith(storageUrl)) continue;
    // Not listed as stored: most were only ever read, and leave no copy.
    const kept =
      stored.includes(workbook) && !(await clearSentCopy(webId, workbook).catch(() => false));
    if (!kept) forgetWorkbook(webId, workbook);
  }
}
