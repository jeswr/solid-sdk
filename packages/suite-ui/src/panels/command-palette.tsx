// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
"use client";

import { useT } from "@jeswr/suite-i18n/react";
import { defaultFilter } from "cmdk";
import type { MouseEvent, ReactElement, ReactNode } from "react";
import { Kbd } from "../components/atoms/kbd.js";
import { Button } from "../components/ui/button.js";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "../components/ui/command.js";
import { safeHref } from "../sign-in/model.js";
import { PanelContent, PanelDialog, type PanelOverlayProps } from "./shared.js";

export type PaletteItem = {
  id: string;
  label: string;
  icon?: ReactNode;
  shortcut?: string;
  keywords?: readonly string[];
  disabled?: boolean;
} & (
  | { href: string; onSelect?: (event: MouseEvent<HTMLAnchorElement>) => void }
  | { href?: never; onSelect: () => void }
);

export interface PaletteGroup {
  id: string;
  label: string;
  items: readonly PaletteItem[];
}

export interface CommandPaletteProps extends PanelOverlayProps {
  trigger?: ReactElement;
  groups: readonly PaletteGroup[];
  query: string;
  onQueryChange: (value: string) => void;
}

export function CommandPalette(props: CommandPaletteProps) {
  const t = useT();
  const { groups, query, onQueryChange, onOpenChange, readOnly } = props;
  const label = t("palette.find");
  return (
    <PanelDialog
      panel={props}
      trigger={props.trigger}
      title={t("palette.title")}
      className="suite-palette"
    >
      <PanelContent panel={props}>
        <Command
          label={label}
          loop
          filter={(_, search, keywords) =>
            defaultFilter(keywords?.[0] ?? "", search, keywords?.slice(1))
          }
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.nativeEvent.isComposing || event.keyCode === 229)
              return;
            // cmdk dispatches a custom selection event. Activate native links with the same
            // click path as the pointer so host interception works with both.
            const link =
              event.currentTarget.querySelector<HTMLAnchorElement>('a[aria-selected="true"]');
            if (link) {
              event.preventDefault();
              link.click();
            }
          }}
        >
          <span aria-hidden="true">{label}</span>
          <CommandInput value={query} onValueChange={onQueryChange} />
          <CommandList label={label}>
            <CommandEmpty>{t("palette.empty")}</CommandEmpty>
            {groups.map((group) => (
              <CommandGroup key={group.id} heading={group.label}>
                {group.items.map((item) => {
                  const href = safeHref(item.href, true);
                  const disabled =
                    !!item.disabled || (item.href !== undefined ? !href : !!readOnly);
                  const content = (
                    <>
                      {item.icon && <span aria-hidden="true">{item.icon}</span>}
                      <bdi>{item.label}</bdi>
                      {item.shortcut && <Kbd>{item.shortcut}</Kbd>}
                    </>
                  );
                  return (
                    <CommandItem
                      // cmdk caches keywords at registration. Refresh them on locale changes.
                      key={JSON.stringify([item.id, item.label, item.keywords])}
                      value={JSON.stringify([group.id, item.id])}
                      keywords={[item.label, ...(item.keywords ?? [])]}
                      disabled={disabled}
                      asChild={!!href && !disabled}
                      onSelect={() => {
                        if (disabled || item.href !== undefined) return;
                        onOpenChange(false);
                        item.onSelect();
                      }}
                    >
                      {href && !disabled && item.href !== undefined ? (
                        <a
                          href={href}
                          rel="noopener noreferrer"
                          tabIndex={-1}
                          onClick={(event) => {
                            if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)
                              return;
                            item.onSelect?.(event);
                            onOpenChange(false);
                          }}
                        >
                          {content}
                        </a>
                      ) : (
                        content
                      )}
                    </CommandItem>
                  );
                })}
              </CommandGroup>
            ))}
          </CommandList>
        </Command>
      </PanelContent>
      <Button variant="outline" onClick={() => onOpenChange(false)}>
        {t("common.close")}
      </Button>
    </PanelDialog>
  );
}
