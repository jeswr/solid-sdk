// AUTHORED-BY Claude Opus 5.6
"use client";
/** Phones: one round "+" on Home for what people add most. Larger screens have the sidebar. */
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  toast,
} from "@jeswr/suite-ui";
import { CalendarPlus, Image, ListPlus, Plus, ReceiptText, StickyNote } from "lucide-react";
import { useRef } from "react";
import { handOverPhotos } from "@/apps/photos/lib/browser/handed-over";
import { createLinks } from "@/shell/lib/registry";
import { useShellNavigate } from "@/shell/shell-link";
import { useHomeSession } from "./home-app";

const ITEMS = [
  { id: "calendar.new", label: "Event", Icon: CalendarPlus },
  { id: "tasks.new", label: "Task", Icon: ListPlus },
  { id: "notes.new", label: "Note", Icon: StickyNote },
  { id: "money.new", label: "Expense", Icon: ReceiptText },
].flatMap(({ id, ...item }) => {
  const link = createLinks.find((candidate) => candidate.id === id);
  return link ? [{ ...item, href: link.href }] : [];
});

export function HomeCreate() {
  const navigate = useShellNavigate();
  const session = useHomeSession();
  const picker = useRef<HTMLInputElement>(null);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button className="create-button-phone" aria-label="Add">
            <Plus aria-hidden="true" size={24} />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" side="top" className="hm-create">
          {ITEMS.map(({ label, href, Icon }) => (
            <DropdownMenuItem key={href} onSelect={() => navigate(href)}>
              <Icon aria-hidden="true" size={20} />
              {label}
            </DropdownMenuItem>
          ))}
          {/* The browser lets a page ask for files only while it answers a press, so not later. */}
          <DropdownMenuItem onSelect={() => picker.current?.click()}>
            <Image aria-hidden="true" size={20} />
            Photos
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <input
        ref={picker}
        type="file"
        accept="image/*,video/*"
        multiple
        hidden
        aria-label="Upload photos and videos"
        onChange={(event) => {
          const files = [...(event.target.files ?? [])];
          event.target.value = "";
          if (!files.length) return;
          handOverPhotos(files, session, () =>
            toast.error("Your photos weren't uploaded. Open Photos and choose them again."),
          );
          navigate("/photos");
        }}
      />
    </>
  );
}
