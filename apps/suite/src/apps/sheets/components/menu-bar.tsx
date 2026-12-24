// AUTHORED-BY Claude Opus 5.6
"use client";
/** The menus themselves: a bar of them on a wide screen, one button that holds them all on a phone. */
import {
  Button,
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
  IconButton,
} from "@jeswr/suite-ui";
import { ArrowLeft, ChevronRight, Menu as MenuIcon } from "lucide-react";
import Link from "next/link";
import { type ReactElement, type ReactNode, type Ref, useEffect, useRef, useState } from "react";
import type { SheetEngine } from "../lib/contract";
import { ariaKeys, keyText, onMac } from "../lib/shortcuts";

/** One entry of a menu; `null` draws a line between groups. */
export type MenuEntry = {
  label: string;
  /** Leave out for a link or a submenu. */
  run?: () => unknown;
  href?: string;
  /** Opens to these. */
  entries?: MenuEntry[];
  disabled?: boolean | undefined;
  /** Set for something that is on or off. */
  checked?: boolean | undefined;
  /** What a number format makes of a number. */
  example?: string;
  /** "Ctrl" is Command on a Mac. */
  keys?: string;
  /** Works on the cells, which take the keyboard back first. */
  inGrid?: boolean;
  /** Moves the keyboard somewhere itself, so it runs once the menu has closed. */
  after?: boolean;
} | null;
export interface NamedMenu {
  name: string;
  entries: MenuEntry[];
}

/** Run what was chosen once the menu has closed and let go of the keyboard. */
type Choose = (entry: NonNullable<MenuEntry>) => void;

function Entries({
  entries,
  choose,
  into,
}: {
  entries: MenuEntry[];
  choose: Choose;
  /** A phone has no room beside the menu, so a submenu takes its place. */
  into?: (label: string) => (event: Event) => void;
}) {
  const mac = onMac();
  return entries.map((entry, index) => {
    // biome-ignore lint/suspicious/noArrayIndexKey: a separator has no state or name
    if (entry === null) return <DropdownMenuSeparator key={index} />;
    const { label, disabled = false } = entry;
    if (entry.href)
      return (
        <DropdownMenuItem key={label} asChild>
          <Link href={entry.href}>{label}</Link>
        </DropdownMenuItem>
      );
    if (entry.entries)
      return into ? (
        <DropdownMenuItem
          key={label}
          className="sht-menu-section"
          disabled={disabled}
          onSelect={into(label)}
        >
          {label}
          <ChevronRight aria-hidden="true" className="suite-rtl-mirror" />
        </DropdownMenuItem>
      ) : (
        <DropdownMenuSub key={label}>
          <DropdownMenuSubTrigger disabled={disabled}>{label}</DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="sht-menu sht-submenu" collisionPadding={8}>
            <Entries entries={entry.entries} choose={choose} />
          </DropdownMenuSubContent>
        </DropdownMenuSub>
      );
    const keys = entry.keys?.replace("Ctrl", "Mod");
    const shared = {
      disabled,
      ...(keys && { "aria-keyshortcuts": ariaKeys(keys, mac), "data-keys": keyText(keys, mac) }),
      onSelect: () => (entry.inGrid || entry.after ? choose(entry) : void entry.run?.()),
    };
    const words = entry.example ? (
      <>
        {label}
        <span className="sht-example" aria-hidden="true">
          {entry.example}
        </span>
      </>
    ) : (
      label
    );
    return entry.checked === undefined ? (
      <DropdownMenuItem key={label} {...shared}>
        {words}
      </DropdownMenuItem>
    ) : (
      <DropdownMenuCheckboxItem key={label} checked={entry.checked} {...shared}>
        {words}
      </DropdownMenuCheckboxItem>
    );
  });
}

/** One menu's button and list. Commands on the cells give the keyboard back to the cells. */
function Menu({
  trigger,
  align,
  engine,
  children,
}: {
  trigger: ReactElement;
  align: "start" | "end";
  engine: SheetEngine | null;
  children: (choose: Choose) => ReactNode;
}) {
  const chosen = useRef<NonNullable<MenuEntry>>(undefined);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
      <DropdownMenuContent
        align={align}
        className="sht-menu"
        onCloseAutoFocus={(event) => {
          const entry = chosen.current;
          chosen.current = undefined;
          if (!entry) return;
          event.preventDefault();
          if (entry.inGrid) engine?.focus?.();
          void entry.run?.();
        }}
      >
        {children((entry) => {
          chosen.current = entry;
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** A phone's one menu: choose a section, then a command, or a smaller section first. */
function Sections({ menus, choose }: { menus: NamedMenu[]; choose: Choose }) {
  const [path, setPath] = useState<string[]>([]);
  const list = useRef<HTMLDivElement>(null);
  const moved = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: focus follows each change of section
  useEffect(() => {
    // The item that had focus is gone, so the keyboard moves to the new list.
    if (!moved.current) return;
    const first = list.current?.querySelector<HTMLElement>('[role^="menuitem"]');
    first?.focus();
    first?.scrollIntoView?.({ block: "end" });
  }, [path]);
  const show = (next: string[]) => (event: Event) => {
    event.preventDefault();
    moved.current = true;
    setPath(next);
  };
  let entries: MenuEntry[] = menus.map(({ name, entries }) => ({ label: name, entries }));
  for (const step of path) entries = entries.find((entry) => entry?.label === step)?.entries ?? [];
  return (
    // biome-ignore lint/a11y/useSemanticElements: a group of menu items, not of form fields
    <div ref={list} role="group" aria-label={path.at(-1) ?? "Menus"}>
      {path.length > 0 && (
        <>
          <DropdownMenuItem onSelect={show(path.slice(0, -1))}>
            <ArrowLeft aria-hidden="true" className="suite-rtl-mirror" />
            {path.at(-2) ?? "All menus"}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
        </>
      )}
      <Entries entries={entries} choose={choose} into={(label) => show([...path, label])} />
    </div>
  );
}

export function MenuBar({
  menus,
  engine,
  compact,
  fileDisabled,
  fileTrigger,
}: {
  menus: NamedMenu[];
  engine: SheetEngine | null;
  /** One menu holds them all. */
  compact: boolean;
  fileDisabled: boolean;
  fileTrigger?: Ref<HTMLButtonElement> | undefined;
}) {
  const shown = menus.filter(({ entries }) => entries.length > 0);
  if (compact)
    return (
      <Menu
        align="end"
        engine={engine}
        trigger={
          <IconButton ref={fileTrigger} label="Menu" variant="ghost" disabled={fileDisabled}>
            <MenuIcon />
          </IconButton>
        }
      >
        {(choose) => <Sections menus={shown} choose={choose} />}
      </Menu>
    );
  return (
    <nav className="sht-menubar" aria-label="Spreadsheet menus">
      {shown.map(({ name, entries }) => (
        <Menu
          key={name}
          align="start"
          engine={engine}
          trigger={
            <Button
              ref={name === "File" ? fileTrigger : undefined}
              variant="ghost"
              size="sm"
              disabled={name === "File" ? fileDisabled : !engine}
            >
              {name}
            </Button>
          }
        >
          {(choose) => <Entries entries={entries} choose={choose} />}
        </Menu>
      ))}
    </nav>
  );
}
