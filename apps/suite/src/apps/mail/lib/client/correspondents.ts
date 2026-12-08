// AUTHORED-BY Claude Opus 5.5
import { AddressError, type RecentRecipient } from "../address";
import { recipient } from "../address/format";
import { mailAddressName } from "../model/client-support";
import type { MailClient } from "./client";
import { bareAddress } from "./owner";

/** At most this many message documents are read for recipient suggestions. */
export const CORRESPONDENT_WINDOW = 500;
/** People one wrote to come first, then people who wrote. */
const CORRESPONDENT_FOLDERS = ["sent", "inbox"] as const;

/**
 * People from the account's mail, for recipient suggestions: everyone who wrote or was
 * addressed in up to {@link CORRESPONDENT_WINDOW} messages from Sent and Inbox, with how often
 * and when last, leaving out the owner's own addresses. Only those documents are read.
 */
export async function recentCorrespondents(
  client: MailClient,
  account: string,
): Promise<RecentRecipient[]> {
  const [messages, own] = await Promise.all([
    client.folderSample(account, CORRESPONDENT_FOLDERS, CORRESPONDENT_WINDOW),
    client.ownerAddresses(account),
  ]);
  const skip = new Set(own);
  const people = new Map<string, RecentRecipient>();
  for (const message of messages) {
    const when = Math.max(0, message.dateSent?.getTime() ?? 0);
    const iris = new Set(
      [message.sender, ...message.to, ...message.cc].filter(
        (iri): iri is string => iri?.toLowerCase().startsWith("mailto:") === true,
      ),
    );
    for (const iri of iris) {
      const email = bareAddress(iri);
      if (skip.has(email) || !email.includes("@")) continue;
      const known = people.get(email);
      const name = mailAddressName(message, iri)?.trim();
      if (known) {
        known.frequency++;
        known.lastUsed = Math.max(known.lastUsed, when);
        if (!known.name && name) known.name = name;
      } else people.set(email, { email, frequency: 1, lastUsed: when, ...(name ? { name } : {}) });
    }
  }
  // Suggestions rank only addresses the address library accepts; a bad name is dropped alone.
  return [...people.values()].flatMap(({ email, name, frequency, lastUsed }) => {
    for (const candidate of name ? [{ email, name }, { email }] : [{ email }]) {
      try {
        const valid = recipient(candidate);
        return [
          { email: valid.email, frequency, lastUsed, ...(valid.name ? { name: valid.name } : {}) },
        ];
      } catch (error) {
        if (!(error instanceof AddressError)) throw error;
      }
    }
    return [];
  });
}
