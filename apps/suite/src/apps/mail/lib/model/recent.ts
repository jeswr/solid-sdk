// AUTHORED-BY Claude Opus 5.6
import { Store } from "n3";
import { accountDocument } from "./account.js";
import type { MailStore } from "./io.js";
import type { MailboxDataset } from "./mailbox.js";
import { loadFiled } from "./operations.js";
import { documentOf } from "./paths.js";
import { serialiseToTurtle } from "./serialise.js";

/** Part of an account's mail, enough to read it without the pod. */
export interface RecentMail {
  /** What is in each container that a reader lists. */
  children: Record<string, string[]>;
  /** Documents as Turtle. Folders and conversations name only the messages that are here. */
  documents: Record<string, string>;
}

/**
 * The account's messages sent since `since`, the newest first until `limit` characters are used,
 * with their folders and conversations. For a store that keeps what it has read (`keep`), this
 * asks the pod for little more than the list of folders.
 */
export async function recentMail(
  store: MailStore,
  root: string,
  since: Date,
  limit: number,
): Promise<RecentMail> {
  const { folders, messages } = await loadFiled(store, root);
  const documents: Record<string, string> = {};
  const copy = async (url: string, change?: (mailbox: MailboxDataset) => void) => {
    const { mailbox, exists } = await store.recall(url, true);
    if (!exists) return undefined;
    change?.(mailbox);
    return serialiseToTurtle(new Store([...mailbox]));
  };
  const recent = [...messages.messages]
    .map((message) => ({ message, sent: message.dateSent?.getTime() ?? 0 }))
    .filter(({ sent }) => sent >= since.getTime())
    .sort((a, b) => b.sent - a.sent);
  const kept = new Set<string>();
  const threads = new Set<string>();
  let size = 0;
  for (const { message } of recent) {
    const url = documentOf(message.value);
    // One message that is too long for what is left doesn't keep the older ones out.
    if (size + (message.body?.length ?? 0) > limit) continue;
    const text = await copy(url);
    if (text === undefined || size + text.length > limit) continue;
    size += text.length;
    documents[url] = text;
    kept.add(message.value);
    if (message.partOfThread) threads.add(documentOf(message.partOfThread));
  }
  const only = (iris: Set<string>) => {
    for (const iri of [...iris]) if (!kept.has(iri)) iris.delete(iri);
  };
  const names = [...folders.folders].map((folder) => documentOf(folder.value));
  const around: [string, ((mailbox: MailboxDataset) => void)?][] = [
    ...names.map((url): [string, (mailbox: MailboxDataset) => void] => [
      url,
      (mailbox) => {
        for (const folder of mailbox.folders) only(folder.messageIris);
      },
    ]),
    ...[...threads]
      .filter((url) => !(url in documents))
      .map((url): [string, (mailbox: MailboxDataset) => void] => [
        url,
        (mailbox) => {
          for (const thread of mailbox.threads) only(thread.messageIris);
        },
      ]),
    [accountDocument(root)],
  ];
  for (const [url, change] of around) {
    const text = await copy(url, change);
    if (text !== undefined) documents[url] = text;
  }
  return {
    children: { [new URL("folders/", root).href]: names, [new URL("..", root).href]: [root] },
    documents,
  };
}
