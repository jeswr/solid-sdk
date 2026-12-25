// AUTHORED-BY Codex GPT-6.1-Sol
// Adapted from shadcn/ui (MIT), new-york-v4 registry. See THIRD_PARTY_NOTICES.md.
"use client";

import { useT } from "@jeswr/suite-i18n/react";
import { Command as CommandPrimitive, useCommandState } from "cmdk";
import { SearchIcon } from "lucide-react";
import { Slot } from "radix-ui";
import type * as React from "react";
import { useEffect, useRef } from "react";
import { cn } from "../../lib/utils.js";

import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "./dialog.js";

function Command({ className, ...props }: React.ComponentProps<typeof CommandPrimitive>) {
  return (
    <CommandPrimitive
      data-slot="command"
      className={cn(
        "flex h-full w-full flex-col overflow-hidden rounded-md bg-popover text-popover-foreground",
        className,
      )}
      {...props}
    />
  );
}

function CommandDialog({
  title = "Command Palette",
  description = "Search for a command to run...",
  children,
  className,
  showCloseButton = true,
  ...props
}: React.ComponentProps<typeof Dialog> & {
  title?: string;
  description?: string;
  className?: string;
  showCloseButton?: boolean;
}) {
  return (
    <Dialog {...props}>
      <DialogContent
        className={cn("overflow-hidden p-0", className)}
        showCloseButton={showCloseButton}
      >
        <DialogHeader className="sr-only">
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <Command className="**:data-[slot=command-input-wrapper]:h-12 [&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-muted-foreground [&_[cmdk-group]]:px-2 [&_[cmdk-group]:not([hidden])_~[cmdk-group]]:pt-0 [&_[cmdk-input-wrapper]_svg]:h-5 [&_[cmdk-input-wrapper]_svg]:w-5 [&_[cmdk-input]]:h-12 [&_[cmdk-item]]:px-2 [&_[cmdk-item]]:py-3 [&_[cmdk-item]_svg]:h-5 [&_[cmdk-item]_svg]:w-5">
          {children}
        </Command>
      </DialogContent>
    </Dialog>
  );
}

function CommandInput({
  className,
  ...props
}: React.ComponentProps<typeof CommandPrimitive.Input>) {
  const wrapper = useRef<HTMLDivElement>(null);
  // cmdk looks for the chosen row before it is drawn, so on opening and after typing it names none,
  // or the one before. Name it again after each change.
  useCommandState(
    ({ value, search, selectedItemId, filtered }) =>
      `${value}\n${search}\n${selectedItemId}\n${filtered.count}`,
  );
  useEffect(() => {
    const input = wrapper.current?.querySelector("input");
    const chosen = wrapper.current
      ?.closest("[cmdk-root]")
      ?.querySelector('[cmdk-item][aria-selected="true"]');
    if (chosen) input?.setAttribute("aria-activedescendant", chosen.id);
    else input?.removeAttribute("aria-activedescendant");
  });
  return (
    <div
      ref={wrapper}
      data-slot="command-input-wrapper"
      className="flex h-12 items-center gap-2 border-b px-3"
    >
      <SearchIcon aria-hidden="true" strokeWidth={1.75} className="size-4 shrink-0 opacity-50" />
      <CommandPrimitive.Input
        data-slot="command-input"
        className={cn(
          "flex h-9 w-full rounded-md bg-transparent px-2 text-sm  placeholder:text-muted-foreground disabled:cursor-not-allowed disabled:opacity-50",
          className,
        )}
        {...props}
      />
    </div>
  );
}

/** Says how many rows match what is typed; rows shown whatever is typed don't count. */
function CommandCount() {
  const t = useT();
  const count = useCommandState(({ search, filtered }) =>
    search.trim() ? filtered.count : undefined,
  );
  return (
    <span role="status" className="sr-only">
      {count !== undefined && t("search.count", { count })}
    </span>
  );
}

function CommandList({ className, ...props }: React.ComponentProps<typeof CommandPrimitive.List>) {
  return (
    <CommandPrimitive.List
      data-slot="command-list"
      className={cn("max-h-[300px] scroll-py-1 overflow-x-hidden overflow-y-auto", className)}
      {...props}
    />
  );
}

// cmdk hard-codes role="presentation" on Empty. A disabled option gives an empty
// listbox its required child without registering a selectable cmdk item.
function CommandEmpty({
  className,
  asChild = false,
  ...props
}: React.ComponentProps<typeof CommandPrimitive.Empty>) {
  const empty = useCommandState((state) => state.filtered.count === 0);
  if (!empty) return null;
  const Comp = asChild ? Slot.Root : "div";
  return (
    <Comp
      {...props}
      role="option"
      aria-disabled="true"
      aria-selected="false"
      cmdk-empty=""
      data-slot="command-empty"
      className={cn("py-6 text-center text-sm", className)}
    />
  );
}

function CommandGroup({
  className,
  ...props
}: React.ComponentProps<typeof CommandPrimitive.Group>) {
  return (
    <CommandPrimitive.Group
      data-slot="command-group"
      className={cn(
        "overflow-hidden p-1 text-foreground [&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-muted-foreground",
        className,
      )}
      {...props}
    />
  );
}

// cmdk's Separator hard-codes role="separator", which a listbox may not contain
// (axe aria-required-children, critical). Same markup and search hiding, presentational role.
function CommandSeparator({
  className,
  alwaysRender = false,
  asChild: _asChild,
  ...props
}: React.ComponentProps<typeof CommandPrimitive.Separator>) {
  const searching = useCommandState((state) => state.search !== "");
  if (searching && !alwaysRender) return null;
  return (
    <div
      {...props}
      role="none"
      cmdk-separator=""
      data-slot="command-separator"
      className={cn("-mx-1 h-px bg-border", className)}
    />
  );
}

function CommandItem({ className, ...props }: React.ComponentProps<typeof CommandPrimitive.Item>) {
  return (
    <CommandPrimitive.Item
      data-slot="command-item"
      className={cn(
        "relative flex cursor-default items-center gap-2 rounded-sm px-2 py-1.5 text-sm  select-none data-[disabled=true]:pointer-events-none data-[disabled=true]:opacity-50 data-[selected=true]:bg-accent data-[selected=true]:text-accent-foreground [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 [&_svg:not([class*='text-'])]:text-muted-foreground",
        className,
      )}
      {...props}
    />
  );
}

function CommandShortcut({ className, ...props }: React.ComponentProps<"span">) {
  return (
    <span
      data-slot="command-shortcut"
      className={cn("ml-auto text-xs tracking-widest text-muted-foreground", className)}
      {...props}
    />
  );
}

export {
  Command,
  CommandCount,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
  CommandShortcut,
};
