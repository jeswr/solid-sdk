// AUTHORED-BY Claude Opus 5.6
"use client";
import { useEffect, useState } from "react";
import { useDisplayNames } from "@/lib/profile/use-display-names";
import type { PodSession } from "@/lib/session/pod-session";
import type { NoteArrival } from "../state/use-note-draft";

/** How long the sentence stays after the last change that came in. */
export const NEWS_SHOWN = 10_000;

const listed = (names: readonly string[]) =>
  names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;

/** Who else has the note: up to three names, then how many more. */
export function sharedWith(names: readonly string[]): string {
  if (!names.length) return "Shared";
  const more = names.length - 3;
  return `Shared with ${listed(more > 0 ? [...names.slice(0, 3), `${more} more`] : names)}`;
}

/** Who has this note of the person's own, where that is known. */
export function NotePeople({
  webIds,
  session,
}: {
  webIds: readonly string[];
  session: PodSession;
}) {
  const nameOf = useDisplayNames([...webIds], session);
  return <span className="notes-dialog-people">{sharedWith(webIds.map(nameOf))}</span>;
}

/**
 * Says that somebody's change came in. The sentence appears once and stays while more of them
 * follow, so a screen reader hears of a person at work and not of each of their keystrokes.
 */
export function NoteNews({
  arrival,
  session,
}: {
  arrival: NoteArrival;
  session?: PodSession | undefined;
}) {
  const { count, by } = arrival;
  const nameOf = useDisplayNames([by], session);
  const [news, setNews] = useState<{ by: string | undefined }>();
  useEffect(() => {
    if (!count) return;
    // The name stays with the first change: another sentence for each would be read out again.
    setNews((shown) => shown ?? { by });
    const timer = setTimeout(() => setNews(undefined), NEWS_SHOWN);
    return () => clearTimeout(timer);
  }, [count, by]);
  return (
    <span className="notes-news" aria-live="polite">
      {news &&
        (news.by === undefined
          ? "New changes came in"
          : news.by === session?.webId
            ? "You changed this note somewhere else"
            : `${nameOf(news.by)} changed this note`)}
    </span>
  );
}
