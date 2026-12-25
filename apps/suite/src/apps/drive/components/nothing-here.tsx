// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button, EmptyState } from "@jeswr/suite-ui";
import { FileQuestion } from "lucide-react";
import Link from "next/link";
import { AppHeading } from "@/shell/app-frame";

/** A link to something that isn't there, inside Drive: its sidebar and search stay in reach. */
export function NothingHere() {
  return (
    <div className="drv-page">
      <div className="drv-heading">
        <AppHeading>Nothing at this link</AppHeading>
      </div>
      <EmptyState
        icon={<FileQuestion size={24} />}
        title="This isn't in Drive any more"
        body="It may have been moved, renamed or deleted. If you deleted it, look in Trash."
        primaryAction={
          <Button asChild>
            <Link href="/drive/my">Go to My Drive</Link>
          </Button>
        }
        secondaryAction={
          <Button asChild variant="outline">
            <Link href="/drive/trash">Look in Trash</Link>
          </Button>
        }
      />
    </div>
  );
}
