// AUTHORED-BY Claude Opus 5.6
"use client";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@jeswr/suite-ui";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId } from "react";
import { type DiaryKind, yearHref } from "../lib/diary";
import { SHELF_KINDS, SHELF_LABELS } from "../lib/view";

export interface YearToolsProps {
  page: "year" | "diary";
  year: number;
  kind: DiaryKind;
}
/** Which year a page shows. */
export function YearChoice({ page, year, kind, years }: YearToolsProps & { years: number[] }) {
  const router = useRouter();
  const id = useId();
  const shown = years.includes(year) ? years : [...years, year].sort((a, b) => b - a);
  if (shown.length < 2) return null;
  return (
    <>
      <label htmlFor={id} className="sr-only">
        Year
      </label>
      <Select
        value={String(year)}
        onValueChange={(value) =>
          router.replace(yearHref(page, { year: Number(value), kind }), { scroll: false })
        }
      >
        <SelectTrigger id={id}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {shown.map((value) => (
            <SelectItem key={value} value={String(value)}>
              {value}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </>
  );
}
/** Everything, or one kind of it. */
export function KindTabs({ page, year, kind }: YearToolsProps) {
  return (
    <nav className="media-tabs" aria-label="Kinds">
      {(["all", ...SHELF_KINDS] as const).map((value) => (
        <Link
          key={value}
          href={yearHref(page, { year, kind: value })}
          replace
          scroll={false}
          aria-current={kind === value ? "page" : undefined}
        >
          {value === "all" ? "All" : SHELF_LABELS[value]}
        </Link>
      ))}
    </nav>
  );
}
