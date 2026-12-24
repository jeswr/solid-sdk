// AUTHORED-BY Claude Opus 5.6
import type { Invitation, InviteeData, Reply } from "@jeswr/solid-events";
import { cleanName, shortWebId } from "@/lib/profile/display-name";
import { count, period, zone } from "./format";
import { peopleIn, type ReplyOverview } from "./overview";

const line = (reply: Reply) => {
  // Whoever has the link chooses it, so it could hold lines that look like other people's.
  const name = cleanName(reply.displayName ?? "") ?? "Guest";
  const extra = reply.additionalGuests > 0 ? ` +${reply.additionalGuests}` : "";
  // A note can hold anything, over many lines: one person stays one line.
  const note = reply.comment?.replace(/\s+/g, " ").trim();
  return `- ${name}${extra}${note ? `: ${note}` : ""}`;
};
const guestLine = ({ displayName, webId }: InviteeData) => `- ${displayName ?? shortWebId(webId)}`;

/** Who is coming, as plain text to paste into a message or a note. */
export function guestListText(
  event: Pick<Invitation, "name" | "startDate" | "endDate">,
  { groups, waiting }: ReplyOverview,
  complete: boolean,
): string {
  const sections = groups.flatMap(({ response, label, verified, unverified }) => {
    const replies = [...verified, ...unverified];
    if (!replies.length) return [];
    const { extra, people } = peopleIn(response, replies);
    const heading = extra
      ? `${label} (${people}, including ${count(extra, "extra guest")})`
      : `${label} (${people})`;
    return [[heading, ...replies.map(line)].join("\n")];
  });
  if (waiting?.length)
    sections.push([`No answer yet (${waiting.length})`, ...waiting.map(guestLine)].join("\n"));
  if (!sections.length) sections.push("Nobody has replied yet.");
  if (!complete) sections.push("Some replies couldn't be read, so this list isn't complete.");
  return [`${event.name}\n${period(event)} (${zone(event.startDate)})`, ...sections].join("\n\n");
}
