// AUTHORED-BY Claude Opus 5.6
"use client";
import { Cake } from "lucide-react";
import Link from "next/link";
import { dateLocale } from "@/lib/dates";
import { useAddressBook } from "../state/contacts-context";
import { encodeContactRef, upcomingBirthdays } from "../state/data";

const SHOWN = 3;
export function birthdayWhen(date: string, days: number, locale = dateLocale()): string {
  if (days === 0) return "today";
  if (days === 1) return "tomorrow";
  return new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  }).format(new Date(`${date}T00:00:00Z`));
}
/** The next few birthdays, one line above the list. Nothing at all when there are none. */
export function UpcomingBirthdays() {
  const { bookUrl, data } = useAddressBook();
  const upcoming = upcomingBirthdays(data.people, new Date());
  if (!upcoming.length) return null;
  return (
    <section className="con-birthdays" aria-label="Upcoming birthdays">
      <Cake size={16} aria-hidden="true" />
      <ul>
        {upcoming.slice(0, SHOWN).map((birthday) => (
          <li key={birthday.id}>
            <Link dir="auto" href={`/contacts/c/${encodeContactRef(bookUrl, birthday.id)}`}>
              {birthday.name}
            </Link>{" "}
            {birthday.age && `turns ${birthday.age} `}
            {birthdayWhen(birthday.date, birthday.days)}
          </li>
        ))}
        {upcoming.length > SHOWN && <li>and {upcoming.length - SHOWN} more soon</li>}
      </ul>
    </section>
  );
}
