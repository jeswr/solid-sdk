// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button } from "@jeswr/suite-ui";
import { Pencil } from "lucide-react";
import Link from "next/link";

/** On phones the sidebar's Compose is behind the menu, so the lists carry their own. */
export function ComposeButton() {
  return (
    <Button asChild className="mail-compose-button" size="icon" aria-label="New message">
      <Link href="/mail/compose">
        <Pencil size={22} aria-hidden="true" />
      </Link>
    </Button>
  );
}
