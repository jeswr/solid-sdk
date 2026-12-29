// AUTHORED-BY Claude Opus 5.6
import { Archive, CalendarDays, History } from "lucide-react";
import Link from "next/link";
import { type TripsView, viewHref, viewLabels, views } from "../lib/address";

const icons = { upcoming: CalendarDays, past: History, archive: Archive };
export function ViewLinks({
  className,
  current,
}: {
  className: string;
  current?: TripsView | undefined;
}) {
  return (
    <nav aria-label="Trips views" className={className}>
      {views.map((value) => {
        const Icon = icons[value];
        return (
          <Link
            key={value}
            href={viewHref(value)}
            aria-current={current === value ? "page" : undefined}
          >
            <Icon size={18} aria-hidden="true" />
            {viewLabels[value]}
          </Link>
        );
      })}
    </nav>
  );
}
