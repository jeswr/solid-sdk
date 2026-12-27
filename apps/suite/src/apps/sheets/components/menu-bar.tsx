// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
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
import {
  type ComponentProps,
  type KeyboardEvent,
  type ReactElement,
  type ReactNode,
  type Ref,
  useEffect,
  useRef,
  useState,
} from "react";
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
  /** Why it is disabled, written under its name. */
  reason?: string | undefined;
  /** Set for something that is on or off. */
  checked?: boolean | undefined;
  /** What a number format makes of a number. */
  example?: string;
  /** As in `lib/shortcuts.ts`: "Mod" is Command on a Mac. */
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
    const { keys } = entry;
    const reason = disabled ? entry.reason : undefined;
    const shared = {
      disabled,
      ...(keys && { "aria-keyshortcuts": ariaKeys(keys, mac), "data-keys": keyText(keys, mac) }),
      ...(reason && { "aria-label": label, "aria-description": reason }),
      onSelect: () => (entry.inGrid || entry.after ? choose(entry) : void entry.run?.()),
    };
    const words = entry.example ? (
      <>
        {label}
        <span className="sht-example" aria-hidden="true">
          {entry.example}
        </span>
      </>
    ) : reason ? (
      <>
        {label}
        <small className="sht-menu-reason">{reason}</small>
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

/** What one menu needs to work with the others beside it. */
interface InBar {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  trigger: Pick<ComponentProps<"button">, "onPointerEnter" | "onPointerDown">;
  /** Another menu is taking this one's place, and the keyboard with it. */
  replaced: () => boolean;
  /** Whether this is one of the bar's own buttons. */
  holds: (target: EventTarget | null) => boolean;
  move: (step: 1 | -1) => void;
}

/** Whether an arrow key means the next menu, in the direction that the page is read. */
const onwards = (event: KeyboardEvent) =>
  (event.key === "ArrowRight") === (getComputedStyle(event.currentTarget).direction !== "rtl");
const sideways = (event: KeyboardEvent) => event.key === "ArrowLeft" || event.key === "ArrowRight";

/** One menu's button and list. Commands on the cells give the keyboard back to the cells. */
function Menu({
  trigger,
  align,
  engine,
  bar,
  children,
}: {
  trigger: ReactElement;
  align: "start" | "end";
  engine: SheetEngine | null;
  bar?: InBar;
  children: (choose: Choose) => ReactNode;
}) {
  const [compactOpen, setCompactOpen] = useState(false);
  const open = bar?.open ?? compactOpen;
  const chosen = useRef<NonNullable<MenuEntry> | "ran">(undefined);
  // The menu has released focus at this commit. Waiting for its later auto-focus
  // timer would drop a keystroke sent straight to the cells (e.g. Space to tick).
  useEffect(() => {
    const entry = chosen.current;
    if (open || !entry || entry === "ran" || !entry.inGrid) return;
    chosen.current = "ran";
    engine?.focus?.();
    void entry.run?.();
  }, [open, engine]);
  const inBar: Partial<ComponentProps<typeof DropdownMenuContent>> = bar
    ? {
        // The buttons decide for themselves what a press on them does.
        onInteractOutside: (event) => {
          if (bar.holds(event.target)) event.preventDefault();
        },
        onKeyDown: (event) => {
          if (!sideways(event)) return;
          const target = event.target as HTMLElement;
          const next = onwards(event);
          // These keys open and close the smaller menus first.
          if (next && target.matches('[aria-haspopup="menu"]')) return;
          if (!next && target.closest('[role="menu"]') !== event.currentTarget) return;
          event.preventDefault();
          bar.move(next ? 1 : -1);
        },
      }
    : {};
  return (
    // A modal menu makes the rest of the page inert, and with it the menus beside this one.
    <DropdownMenu modal={!bar} open={open} onOpenChange={bar?.onOpenChange ?? setCompactOpen}>
      <DropdownMenuTrigger asChild {...bar?.trigger}>
        {trigger}
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align={align}
        className="sht-menu"
        {...inBar}
        onCloseAutoFocus={(event) => {
          const entry = chosen.current;
          chosen.current = undefined;
          if (!entry) {
            if (bar?.replaced()) event.preventDefault();
            return;
          }
          event.preventDefault();
          if (entry !== "ran") void entry.run?.();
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

/** The menus of a wide screen: one Tab stop, and an open menu follows the arrow keys and the mouse. */
function Bar({
  menus,
  engine,
  fileDisabled,
  fileTrigger,
}: Omit<ComponentProps<typeof MenuBar>, "compact">) {
  const [open, setOpen] = useState<string>();
  const [last, setLast] = useState<string>();
  const latest = useRef(open);
  latest.current = open;
  const bar = useRef<HTMLDivElement>(null);
  /** The menu that opened because the mouse came to it. */
  const reached = useRef<string>(undefined);
  const usable = menus
    .map(({ name }) => name)
    .filter((name) => (name === "File" ? !fileDisabled : engine));
  const stop = last !== undefined && usable.includes(last) ? last : usable[0];
  const beside = (name: string, step: 1 | -1) =>
    usable.at((usable.indexOf(name) + step) % usable.length) as string;
  const focus = (name: string | undefined) =>
    [...(bar.current?.querySelectorAll("button") ?? [])]
      .find((button) => button.textContent === name)
      ?.focus();
  return (
    <nav aria-label="Spreadsheet menus">
      <div ref={bar} role="toolbar" aria-label="Menus" className="sht-menubar">
        {menus.map(({ name, entries }) => (
          <Menu
            key={name}
            align="start"
            engine={engine}
            bar={{
              open: open === name,
              onOpenChange: (next) =>
                setOpen((current) => (next ? name : current === name ? undefined : current)),
              trigger: {
                onPointerEnter: (event) => {
                  if (event.pointerType === "touch" || !open || open === name) return;
                  reached.current = name;
                  setOpen(name);
                },
                onPointerDown: (event) => {
                  // Somebody who goes to a menu and presses it wants it open.
                  if (open === name && reached.current === name) event.preventDefault();
                  reached.current = undefined;
                },
              },
              replaced: () => latest.current !== undefined && latest.current !== name,
              holds: (target) => target instanceof Node && !!bar.current?.contains(target),
              move: (step) => setOpen(beside(name, step)),
            }}
            trigger={
              <Button
                ref={name === "File" ? fileTrigger : undefined}
                variant="ghost"
                size="sm"
                disabled={!usable.includes(name)}
                tabIndex={name === stop ? 0 : -1}
                onFocus={() => setLast(name)}
                onKeyDown={(event) => {
                  const ends: Record<string, string | undefined> = {
                    Home: usable[0],
                    End: usable.at(-1),
                  };
                  const to = sideways(event)
                    ? beside(name, onwards(event) ? 1 : -1)
                    : ends[event.key];
                  if (!to) return;
                  event.preventDefault();
                  focus(to);
                }}
              >
                {name}
              </Button>
            }
          >
            {(choose) => <Entries entries={entries} choose={choose} />}
          </Menu>
        ))}
      </div>
    </nav>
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
    <Bar menus={shown} engine={engine} fileDisabled={fileDisabled} fileTrigger={fileTrigger} />
  );
}
