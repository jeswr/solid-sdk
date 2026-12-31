// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
/** What the person reads before an assistant may use their pod. */
import { type ConsentContext, consentDisplay } from "@jeswr/mcp-oauth";
import { escapeHtml } from "./security.js";

const READS = [
  "Read your calendar, tasks, contacts, notes and saved links",
  "Read files kept by your other apps, including Money, and conversations saved in your pod",
];
/** Reading a health fact must be recorded in the pod, so a read-only server always refuses it. */
const facts = (readOnly: boolean) =>
  `Read your profile, and facts assistants have saved about you, such as your address${readOnly ? "" : " or health"}, but only where your pod's rules allow it`;
/**
 * Raise this whenever CHANGES comes to allow something new. A connection approved under an older
 * list, or under a read-only page, is asked for again before it can change anything.
 */
export const CHANGES_VERSION = 3;
const CHANGES = [
  "Add, change and remove calendar events, tasks, contacts, notes and saved links. Notes and contacts it removes go to the Trash, but removed events, tasks and links can't be brought back",
  "Create files in your pod, and replace what is in an existing file",
  "Save conversations, and remember or forget facts about you",
  "Put text where other people can see it, if you share the place it saves to",
];
const list = (items: readonly string[]) =>
  `<ul>${items.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>`;
/** Values chosen by the app are isolated, so they can't reorder the words around them. */
const isolated = (value: string) => `<strong><bdi>${escapeHtml(value)}</bdi></strong>`;

export function consentContent(context: ConsentContext, readOnly: boolean): string {
  const { client, authorization } = context;
  const name = client.client_name?.replace(/[\p{Cc}\p{Cf}]/gu, "").trim();
  // A client identified by its own web address has shown that it controls that address.
  const who = client.client_id.startsWith("https://")
    ? `<p>The app at ${isolated(new URL(client.client_id).host)} wants to use your pod.${name ? ` It calls itself ${isolated(name)}.` : ""}</p>`
    : `<p>${name ? `An app that calls itself ${isolated(name)}` : "An app that gave no name"} wants to use your pod. Anyone can use any name, so only allow this if you have just asked to connect it.</p>`;
  return `${who}
<p>Whatever you choose, you go back to ${isolated(new URL(authorization.redirectUri).host)}. If you don't recognise that address, choose Don't allow.</p>
<h2>It will be able to</h2>
${list([...READS, facts(readOnly), ...(readOnly ? [] : CHANGES)])}
<h2>It won't be able to</h2>
${list([
  ...(readOnly
    ? ["Add, change or remove your events, tasks, contacts, notes, links or files"]
    : []),
  ...(readOnly ? [] : ["Delete any other files"]),
  "Open the files your Health app keeps, or health readings and workouts imported from services such as Fitbit, Garmin or Apple Health",
  "Change who can see your files to give someone access, or invite anyone",
])}
<h2>Who else could see the records?</h2>
<p>Even for read-only access, this server saves a connection record in your pod with the app’s name, its permissions and when it was last used. On a pod using WAC, it may restrict access to the folder that holds these records.</p>
${readOnly ? "" : "<p>The server checks access to saved chats, remembered facts and the audit log of sensitive reads. On pods using WAC it can remove existing access to keep these records private.</p>"}
<p>On Community Solid Server with ACP, rules above your pod can let other signed-in users or named people read these records. The server’s public check can’t detect those rules. Ask your provider before allowing access if you’re unsure.</p>
<p>If the rules change during a save, even for a moment, someone else could read a record. The server may be unable to remove the copy. Removing it can’t undo a disclosure.</p>
<p>What it reads is sent to the company that runs the assistant. You can disconnect it at any time in your suite, under Settings › Assistants.</p>`;
}

/** The exact values being approved, for anyone who wants to check them. */
export const consentDetails = (context: ConsentContext) =>
  `<details><summary>Technical details</summary>${consentDisplay(context)}</details>`;
