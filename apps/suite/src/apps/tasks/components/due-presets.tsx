// AUTHORED-BY Claude Opus 5.6
"use client";
import { Ban, CalendarDays, CalendarRange, Sofa, Sun } from "lucide-react";
import { readerLocale } from "../lib/format/locale";
import { addDays, localDayKey } from "../lib/views/days";

/** Today, tomorrow, the weekend and next Monday, each showing the day it means. */
export function duePresets(now: Date) {
  const day = now.getDay();
  const presets = [
    { label: "Today", date: now, icon: CalendarDays },
    { label: "Tomorrow", date: addDays(now, 1), icon: Sun },
    // On Friday and Saturday this would repeat a row above.
    ...(day === 5 || day === 6
      ? []
      : [
          {
            label: day === 0 ? "Next weekend" : "This weekend",
            date: addDays(now, day === 0 ? 6 : 6 - day),
            icon: Sofa,
          },
        ]),
    ...(day === 0
      ? []
      : [{ label: "Next week", date: addDays(now, 8 - day), icon: CalendarRange }]),
  ];
  return presets.map((preset) => ({ ...preset, dayKey: localDayKey(preset.date) }));
}

export function DuePresets({
  now,
  onSelect,
  onClear,
}: {
  now: Date;
  onSelect: (dayKey: string) => void;
  onClear?: (() => void) | undefined;
}) {
  return (
    <div className="tsk-date-presets">
      {duePresets(now).map(({ label, date, dayKey, icon: Icon }) => (
        <button key={label} type="button" onClick={() => onSelect(dayKey)}>
          <Icon size={16} aria-hidden="true" />
          <span>{label}</span>
          <span className="tsk-preset-day" aria-hidden="true">
            {date.toLocaleDateString(readerLocale(), {
              weekday: "short",
              day: "numeric",
              month: "short",
            })}
          </span>
        </button>
      ))}
      {onClear && (
        <button type="button" onClick={onClear}>
          <Ban size={16} aria-hidden="true" />
          <span>No due date</span>
        </button>
      )}
    </div>
  );
}
