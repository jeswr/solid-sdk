// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button } from "@jeswr/suite-ui";
import { Plus, Table2, Trash2, Users } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";

export { workbookHref } from "../lib/routes";

export function SheetsSidebar() {
  const router = useRouter();
  return (
    <div className="sht-sidebar">
      {/* A Button, not Button asChild + Link: the global link colour would override the label. */}
      <Button onClick={() => router.push("/sheets/new")}>
        <Plus aria-hidden="true" size={18} />
        New spreadsheet
      </Button>
      <nav aria-label="Sheets">
        <Link className="sht-nav" href="/sheets" aria-current="page">
          <Table2 aria-hidden="true" size={18} />
          All spreadsheets
        </Link>
        <Link className="sht-nav" href="/shared?app=sheets">
          <Users aria-hidden="true" size={18} />
          Shared with me
        </Link>
        <Link className="sht-nav" href="/drive/trash">
          <Trash2 aria-hidden="true" size={18} />
          Trash
        </Link>
      </nav>
    </div>
  );
}
