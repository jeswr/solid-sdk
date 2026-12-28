// AUTHORED-BY Claude Opus 5.6

import { roomContainer } from "../model/paths";
import type { Opening } from "../model/room-access";

/** People named before the rest are counted. */
const NAMED = 3;

function folderName(folder: string, chat: string): string {
  if (chat.startsWith(folder)) return folder === chat ? "your Chat folder" : "your whole pod";
  if (folder === `${chat}rooms/`) return "the rooms folder in your Chat folder";
  return /\/members\/(?:[^/]+\/)?$/.test(folder) ? "a folder in this room" : "this room's folder";
}
/** "Alice, Bob and 2 other people". */
export function namePeople(webIds: readonly string[], name: (webId: string) => string): string {
  const named = webIds.slice(0, NAMED).map(name);
  const more = webIds.length - named.length;
  if (more) named.push(more === 1 ? "1 other person" : `${more} other people`);
  const last = named.pop() as string;
  return named.length ? `${named.join(", ")} and ${last}` : last;
}
/**
 * Who can open which folder, as the middle of a sentence: "anyone on the web can open your Chat
 * folder". Rules on several folders of one kind are said once.
 */
export function describeOpenings(
  openings: readonly Opening[],
  storage: string,
  name: (webId: string) => string,
): string {
  const chat = `${roomContainer(storage)}chat/`;
  const parts = openings.map((opening) => {
    const folder = folderName(opening.folder, chat);
    switch (opening.to) {
      case "anyone":
        return `anyone on the web can open ${folder}`;
      case "signed-in":
        return `anyone signed in to a Solid account can open ${folder}`;
      case "group":
        return `a group of people can open ${folder}`;
      case "people":
        return `${namePeople(opening.people, name)} can open ${folder}`;
      default:
        return `Chat can't tell who can open ${folder}`;
    }
  });
  return [...new Set(parts)].join(", and ");
}
/**
 * The folders to make private so that nobody else gets in, when they are all Chat's own; empty
 * when a folder that holds other things too, such as the whole pod, is one of them.
 */
export function closableFolders(openings: readonly Opening[], storage: string): string[] {
  const chat = `${roomContainer(storage)}chat/`;
  const folders = [...new Set(openings.map(({ folder }) => folder))];
  return folders.every((folder) => folder === chat || folder === `${chat}rooms/`) ? folders : [];
}
