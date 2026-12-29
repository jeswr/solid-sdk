// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { DayPicker, type DayPickerProps } from "react-day-picker";
import { ar, de, enGB, enUS, es, fr, ptBR } from "react-day-picker/locale";
import { dayName } from "../components/ui/calendar.js";
import { monthFirst } from "./date-value.js";

const pickerLocales = { ar, de, es, fr, pt: ptBR };
function pickerLocale(locale: string) {
  const { language } = new Intl.Locale(locale);
  if (Object.hasOwn(pickerLocales, language))
    return pickerLocales[language as keyof typeof pickerLocales];
  return monthFirst(locale) ? enUS : enGB;
}

/** Minimal single-month shadcn Calendar anatomy, backed by React DayPicker. */
export function Calendar({ accountLocale, ...props }: DayPickerProps & { accountLocale: string }) {
  return (
    <DayPicker
      showOutsideDays
      locale={pickerLocale(accountLocale)}
      className="suite-calendar"
      labels={
        // The picker's own words for "today" and "selected" are translated in other languages.
        new Intl.Locale(accountLocale).language === "en"
          ? { labelDayButton: (date, modifiers) => dayName(date, modifiers, accountLocale) }
          : {}
      }
      components={{
        Chevron: ({ orientation }) =>
          orientation === "left" ? (
            <ChevronLeft
              className="suite-rtl-mirror"
              aria-hidden="true"
              size={16}
              strokeWidth={1.75}
            />
          ) : (
            <ChevronRight
              className="suite-rtl-mirror"
              aria-hidden="true"
              size={16}
              strokeWidth={1.75}
            />
          ),
      }}
      {...props}
    />
  );
}
