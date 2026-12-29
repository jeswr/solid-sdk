// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 4.8
/** Shared test helpers: build a dataset from Turtle via the sanctioned parser. */
import { parseRdf } from "@jeswr/fetch-rdf";
import { DataFactory, Store } from "n3";
import { vi } from "vitest";
import { Folder } from "../../src/apps/mail/lib/model/folder.js";
import { MailboxDataset } from "../../src/apps/mail/lib/model/mailbox.js";

export { DataFactory };

/** Files these messages in Archive alone, for `MailClient.file`. */
export function inArchive(iris: string[]) {
  return iris.map((iri) => ({ iri, places: ["archive" as const] }));
}

/** An empty mailbox over a fresh n3 Store. */
export function emptyMailbox(): MailboxDataset {
  return new MailboxDataset(new Store(), DataFactory);
}

/** Parse Turtle into a MailboxDataset (round-trip read path). */
export async function mailboxFromTurtle(
  turtle: string,
  baseIRI = "https://pod.example/mail/inbox.ttl",
): Promise<MailboxDataset> {
  const store = await parseRdf(turtle, "text/turtle", { baseIRI });
  return new MailboxDataset(store, DataFactory);
}

/** The prototype in the chain that declares `name` (generated accessors live on a base class). */
export function accessorOwner(proto: object, name: string): object {
  let owner: object | null = proto;
  while (owner && !Object.getOwnPropertyDescriptor(owner, name))
    owner = Object.getPrototypeOf(owner);
  if (!owner) throw new Error(`No accessor ${name}`);
  return owner;
}

/**
 * Counts reads of `Folder.messageIris` and `has` probes on the live sets it returns. Generated
 * live sets revalidate every member on `has`, so a per-message `has` is quadratic: these counts
 * catch that regression deterministically, where a wall-clock limit only catches it on a fast
 * machine. Call `restore()` when done.
 */
export function countFolderAccess(): { reads: number; liveHas: number; restore(): void } {
  const owner = accessorOwner(Folder.prototype, "messageIris");
  const getter = Object.getOwnPropertyDescriptor(owner, "messageIris")?.get as () => Set<string>;
  const counts = { reads: 0, liveHas: 0, restore: () => spy.mockRestore() };
  const spy = vi.spyOn(owner as Folder, "messageIris", "get").mockImplementation(function (
    this: Folder,
  ) {
    counts.reads++;
    const live = getter.call(this);
    return new Proxy(live, {
      get(target, prop) {
        const value = Reflect.get(target, prop, target);
        if (typeof value !== "function") return value;
        return (...args: unknown[]) => {
          if (prop === "has") counts.liveHas++;
          return (value as (...a: unknown[]) => unknown).apply(target, args);
        };
      },
    });
  });
  return counts;
}
