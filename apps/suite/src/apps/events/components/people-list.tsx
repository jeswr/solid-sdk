// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button } from "@jeswr/suite-ui";
import { type ReactNode, useState } from "react";

/** Most people shown until the rest is asked for. */
const SHOWN = 10;

/** People in a list. A long one starts short, so that what comes after it stays in reach. */
export function PeopleList({ children }: { children: readonly ReactNode[] }) {
  const [all, setAll] = useState(false);
  return (
    <>
      <ul className="ev-people">{all ? children : children.slice(0, SHOWN)}</ul>
      {children.length > SHOWN && (
        <Button
          variant="ghost"
          size="sm"
          className="ev-fold"
          aria-expanded={all}
          onClick={() => setAll(!all)}
        >
          {all ? "Show fewer" : `Show all ${children.length}`}
        </Button>
      )}
    </>
  );
}
