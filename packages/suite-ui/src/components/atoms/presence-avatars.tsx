// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
"use client";

import { useFormatters } from "@jeswr/suite-i18n/react";
import type { CSSProperties } from "react";
import { cn } from "../../lib/utils.js";
import { Avatar, AvatarFallback, AvatarImage } from "../ui/avatar.js";

/**
 * 01-design-system §2.2: collaborator colours use the 15 original app hues at
 * `L 0.60 C 0.14`, exposed as `--presence-<slug>`, assigned by hashing the WebID.
 */
export const PRESENCE_HUES = [
  "home",
  "drive",
  "docs",
  "tasks",
  "calendar",
  "contacts",
  "notes",
  "photos",
  "chat",
  "sheets",
  "mail",
  "music",
  "money",
  "health",
  "permissions",
] as const;
export type PresenceHue = (typeof PRESENCE_HUES)[number];

export type PresenceActivity = "viewing" | "editing";

export type PresencePerson = {
  /** The person's WebID; it keys the list and picks the colour. */
  id: string;
  name: string;
  image?: string;
  activity?: PresenceActivity;
};

export type PresenceAvatarsLabels = {
  /** Accessible name of the whole list. */
  group?: (count: number) => string;
  activity?: (activity: PresenceActivity) => string;
  /** Accessible text for the "+N" entry, given the people it hides. */
  overflow?: (count: number, names: readonly string[]) => string;
};

export type PresenceAvatarsProps = {
  people: readonly PresencePerson[];
  /** Most avatars drawn, counting the "+N" entry; at least 1. */
  max?: number;
  size?: "sm" | "default";
  labels?: PresenceAvatarsLabels;
  className?: string;
};

/** FNV-1a over UTF-16 code units: stable across sessions and runtimes. */
export function presenceHue(webId: string): PresenceHue {
  let hash = 0x811c9dc5;
  for (let index = 0; index < webId.length; index += 1) {
    hash ^= webId.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return PRESENCE_HUES[(hash >>> 0) % PRESENCE_HUES.length] as PresenceHue;
}

/** The token-backed colour for a collaborator, for cursors and selection marks. */
export function presenceColour(webId: string): string {
  return `var(--presence-${presenceHue(webId)})`;
}

export function presenceInitials(name: string): string {
  const words = name.trim().split(/\s+/u).filter(Boolean);
  const first = words[0];
  if (!first) return "?";
  const last = words.length > 1 ? words[words.length - 1] : undefined;
  return [first, last]
    .map((word) => (word ? (Array.from(word)[0] ?? "") : ""))
    .join("")
    .toLocaleUpperCase();
}

/** One entry per WebID, in first-seen order; editing wins over viewing. */
function uniquePeople(people: readonly PresencePerson[]): PresencePerson[] {
  const byId = new Map<string, PresencePerson>();
  for (const person of people) {
    const seen = byId.get(person.id);
    if (!seen) byId.set(person.id, person);
    else if (person.activity === "editing" && seen.activity !== "editing")
      byId.set(person.id, { ...seen, activity: "editing" });
  }
  return [...byId.values()];
}

/**
 * Stacked avatars of the people viewing or editing an item. When there are more people
 * than `max`, the last slot becomes "+N"; screen readers hear every name.
 */
export function PresenceAvatars({
  people,
  max = 4,
  size = "default",
  labels,
  className,
}: PresenceAvatarsProps) {
  const { t, locale, list, number } = useFormatters();
  if (!Number.isSafeInteger(max) || max < 1)
    throw new RangeError("PresenceAvatars requires max to be a positive integer");
  const unique = uniquePeople(people);
  if (unique.length === 0) return null;
  const shown = unique.length > max ? unique.slice(0, max - 1) : unique;
  const hidden = unique.slice(shown.length);
  const hiddenNames = hidden.map((person) => person.name);
  const names = locale === "en" ? hiddenNames.join(", ") : list(hiddenNames);
  return (
    <ul
      className={cn("suite-presence", className)}
      data-size={size}
      aria-label={labels?.group?.(unique.length) ?? t("presence.group", { count: unique.length })}
    >
      {shown.map((person) => {
        const description = person.activity
          ? t("presence.person", {
              name: person.name,
              activity: labels?.activity?.(person.activity) ?? t(`presence.${person.activity}`),
            })
          : person.name;
        return (
          <li
            key={person.id}
            className="suite-presence-item"
            data-activity={person.activity}
            title={description}
            style={{ "--suite-presence-colour": presenceColour(person.id) } as CSSProperties}
          >
            <Avatar className="suite-presence-avatar" aria-hidden="true">
              {person.image ? <AvatarImage src={person.image} alt="" /> : null}
              <AvatarFallback className="suite-presence-initials">
                {presenceInitials(person.name)}
              </AvatarFallback>
            </Avatar>
            <span className="suite-sr-only">{description}</span>
          </li>
        );
      })}
      {hidden.length > 0 ? (
        <li className="suite-presence-item suite-presence-overflow" title={names}>
          <span className="suite-presence-avatar" aria-hidden="true">
            +{number(hidden.length)}
          </span>
          <span className="suite-sr-only">
            {labels?.overflow?.(hidden.length, hiddenNames) ??
              t("presence.overflow", { count: hidden.length, names })}
          </span>
        </li>
      ) : null}
    </ul>
  );
}
