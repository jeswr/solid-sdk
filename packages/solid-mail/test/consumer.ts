// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import type { DatasetCore } from "@rdfjs/types";
import type { TermWrapper } from "@rdfjs/wrapper";
import { DataFactory, Store } from "n3";
import {
  Attachment,
  Folder,
  MailboxDataset,
  type MailSettings,
  Message,
  parseMailbox,
  serialiseToTurtle,
  Thread,
  type WellKnownFolder,
} from "../dist/index.js";
import type { MailSettings as SettingsEntry } from "../dist/settings.js";

const mailbox = new MailboxDataset(new Store(), DataFactory);
const message = new Message("urn:mail:one", mailbox, DataFactory);
const originalBase: TermWrapper = message;
const date: Date | undefined = message.dateSent;
message.subjectLine = undefined;
message.body = undefined;
message.bodyHtml = undefined;
message.sender = undefined;
message.encoding = undefined;
message.identifier = undefined;
message.partOfThread = undefined;
message.inReplyTo = undefined;
message.dateSent = undefined;
message.dateReceived = undefined;
message.dateRead = undefined;
const snooze: Date | undefined = message.snoozedUntil;
message.snoozedUntil = new Date();
message.snoozedUntil = undefined;
message.setRead(false);
const recipients: Set<string> = message.to;
const replies: Set<string> = message.replyTo;
// @ts-expect-error reply addresses are a live set, like to.
message.replyTo = new Set<string>();
const markMessage: () => void = message.markMessage.bind(message);
markMessage();
// @ts-expect-error recipient properties have no setter in the original API.
message.to = new Set<string>();
const thread = new Thread("urn:thread:one", mailbox, DataFactory);
thread.title = undefined;
thread.created = undefined;
thread.modified = undefined;
thread.addMessage(message.value);
const folder = new Folder("urn:folder:one", mailbox, DataFactory);
folder.title = undefined;
folder.modified = undefined;
const slug: WellKnownFolder = "inbox";
const attachment = new Attachment("urn:attachment:one", mailbox, DataFactory);
attachment.size = undefined;
attachment.name = undefined;
attachment.contentType = undefined;
const url = "https://pod.example/mail/work/settings.ttl";
const settings: SettingsEntry = mailbox.createSettings(url);
const existing: MailSettings | undefined = mailbox.findSettings(url);
const signature: string | undefined = mailbox.settings(url).signature;
settings.signature = "Regards";
settings.signature = undefined;
// @ts-expect-error the signature must be text.
settings.signature = 1;
const dataset: DatasetCore = mailbox;
const parsed: Promise<MailboxDataset> = parseMailbox("", "https://pod.example/mail.ttl");
const turtle: string = serialiseToTurtle(dataset);
void [originalBase, date, recipients, markMessage, slug, parsed, turtle];
void [snooze, replies, existing, signature];
