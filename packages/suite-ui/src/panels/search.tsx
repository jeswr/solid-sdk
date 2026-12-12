// AUTHORED-BY Codex GPT-6
"use client";

import { useT } from "@jeswr/suite-i18n/react";
import { Search, X } from "lucide-react";
import {
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  type Ref,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { Button } from "../components/ui/button.js";
import { IconButton } from "../components/ui/icon-button.js";
import { Input } from "../components/ui/input.js";
import { safeHref } from "../sign-in/model.js";
import { PanelContent, PanelDialog, type PanelOverlayProps } from "./shared.js";

export interface GlobalSearchResult {
  id: string;
  title: string;
  href: string;
  /** Decorative file or application glyph. */
  icon?: ReactNode;
  parent?: string;
  modified?: string;
  source?: "local" | "server";
}

export interface GlobalSearchGroup {
  id: string;
  label: string;
  results: readonly GlobalSearchResult[];
}

export interface GlobalSearchProps extends PanelOverlayProps {
  query: string;
  /** Immediate controlled input. The host debounces its search and supplies ordered results. */
  onQueryChange: (query: string) => void;
  groups: readonly GlobalSearchGroup[];
  scope?: { app: string; active: boolean; onToggle: () => void };
  recent?: readonly string[];
  onClearRecent?: () => void;
  seeAllHref?: string;
  /** Normal activations only. Prevent default to handle navigation in the host router. */
  onSelect?: (item: GlobalSearchResult, event: MouseEvent<HTMLAnchorElement>) => void;
  onSeeAll?: (query: string, event: MouseEvent<HTMLAnchorElement>) => void;
  /** Supply while the one-time explanation should be shown. */
  onDismissLocalHint?: () => void;
  inputRef?: Ref<HTMLInputElement>;
  /** The shell selects compact presentation at its mobile breakpoint. */
  compact?: boolean;
}

export function GlobalSearch(props: GlobalSearchProps) {
  const t = useT();
  if (!props.compact) return <SearchField {...props} />;
  return (
    <PanelDialog
      panel={props}
      title={t("search.label")}
      className="suite-search-sheet"
      focusInput
      trigger={
        <IconButton variant="ghost" label={t("search.label")}>
          <Search aria-hidden="true" />
        </IconButton>
      }
    >
      <SearchField {...props} />
      <Button variant="outline" onClick={() => props.onOpenChange(false)}>
        {t("common.close")}
      </Button>
    </PanelDialog>
  );
}

function SearchField(props: GlobalSearchProps) {
  const { query, onQueryChange, onOpenChange, open, groups, scope, readOnly, compact } = props;
  const t = useT();
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const [highlight, setHighlight] = useState<{
    key: string;
    query: string;
    scope: boolean | undefined;
  }>();
  const select = (key: string | undefined) =>
    setHighlight(key === undefined ? undefined : { key, query, scope: scope?.active });
  const term = query.trim();
  const scopeLabel = scope?.active ? t("search.scope", { app: scope.app }) : t("search.everywhere");
  const recent = readOnly ? [] : Array.from(new Set(props.recent)).slice(0, 8);
  const sections = groups
    .map((group) => ({
      ...group,
      results: group.results.filter((item) => safeHref(item.href, true)).slice(0, 5),
    }))
    .filter((group) => group.results.length);
  const results = sections.flatMap((group) =>
    group.results.map((item) => ({ item, key: JSON.stringify([group.id, item.id]) })),
  );
  const seeAll = safeHref(props.seeAllHref, true);
  const local = term && results.some(({ item }) => item.source === "local");
  const ready = !props.state || props.state.status === "ready";
  const keys = term
    ? [...results.map(({ key }) => key), ...(seeAll ? ["all"] : [])]
    : recent.map((value) => `recent-${value}`);
  const expanded = open && ready && keys.length > 0;
  const active =
    expanded && highlight?.query === query && highlight.scope === scope?.active
      ? keys.indexOf(highlight.key)
      : -1;
  const activeId = active < 0 ? undefined : `${id}-item-${active}`;
  useEffect(() => {
    if (activeId) document.getElementById(activeId)?.scrollIntoView({ block: "nearest" });
  }, [activeId]);
  useEffect(() => {
    if (!open || !ready) setHighlight(undefined);
  }, [open, ready]);
  const input = () => root.current?.querySelector("input");
  const update = (value: string) => {
    onQueryChange(value);
    input()?.focus();
  };
  const toggle = () => {
    if (!readOnly && scope) {
      scope.onToggle();
      input()?.focus();
    }
  };
  function keyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.defaultPrevented || event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (
      scope &&
      !readOnly &&
      event.shiftKey &&
      (event.metaKey || event.ctrlKey) &&
      event.key.toLowerCase() === "f"
    ) {
      event.preventDefault();
      toggle();
    } else if (event.key === "Escape" && open && !compact) {
      event.preventDefault();
      event.stopPropagation();
      onOpenChange(false);
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) onOpenChange(true);
      if (ready && keys.length) {
        const direction = event.key === "ArrowDown" ? 1 : -1;
        select(
          keys[
            ((active < 0 && direction === -1 ? 0 : active) + direction + keys.length) % keys.length
          ],
        );
      }
    } else if (event.key === "Enter" && expanded) {
      event.preventDefault();
      const target = activeId ?? (term && seeAll ? `${id}-item-${results.length}` : undefined);
      if (target) document.getElementById(target)?.click();
    }
  }
  function option(index: number) {
    return {
      role: "option",
      tabIndex: -1,
      id: `${id}-item-${index}`,
      "aria-selected": active === index,
      onMouseDown: (event: MouseEvent) => event.preventDefault(),
      onPointerMove: () => select(keys[index]),
    };
  }
  function activate(event: MouseEvent<HTMLAnchorElement>, item?: GlobalSearchResult) {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (item) props.onSelect?.(item, event);
    else props.onSeeAll?.(term, event);
    onOpenChange(false);
  }
  let offset = 0;
  return (
    // biome-ignore lint/a11y/useSemanticElements: Keep the landmark in embedded browsers without native <search> support.
    <div
      role="search"
      ref={root}
      className="suite-panel suite-search"
      onBlur={(event) => {
        if (!compact && open && !event.currentTarget.contains(event.relatedTarget))
          onOpenChange(false);
      }}
    >
      <div className="suite-search-field">
        <label htmlFor={id}>{t("search.label")}</label>
        {scope && !readOnly ? (
          <Button
            variant="secondary"
            size="sm"
            onClick={toggle}
            aria-label={
              scope.active
                ? `${scopeLabel} · ${t("search.removeScope")}`
                : `${scopeLabel} · ${t("search.scope", { app: scope.app })}`
            }
          >
            {scopeLabel}
            {scope.active && <X aria-hidden="true" />}
          </Button>
        ) : (
          <span className="suite-panel-meta">{scopeLabel}</span>
        )}
        <Input
          id={id}
          ref={props.inputRef}
          role="combobox"
          aria-autocomplete="list"
          autoComplete="off"
          aria-controls={expanded ? `${id}-options` : undefined}
          aria-expanded={expanded}
          aria-activedescendant={activeId}
          value={query}
          readOnly={!!readOnly}
          placeholder={t("search.placeholder")}
          onChange={(event) => {
            onQueryChange(event.target.value);
            if (!open) onOpenChange(true);
          }}
          onKeyDown={keyDown}
          onFocus={() => {
            if (!open) onOpenChange(true);
          }}
          onClick={() => {
            if (!open) onOpenChange(true);
          }}
        />
        {!readOnly && query && (
          <IconButton label={t("search.clear")} variant="ghost" onClick={() => update("")}>
            <X aria-hidden="true" />
          </IconButton>
        )}
      </div>
      {open && (
        <div className="suite-search-results">
          <PanelContent panel={props}>
            {!term && <strong>{t("search.recent")}</strong>}
            <p
              role="status"
              className={(term ? results.length : recent.length) ? "suite-sr-only" : undefined}
            >
              {term && !results.length
                ? t("navigation.noResults", { filter: term })
                : !term && !recent.length
                  ? t("search.noRecent")
                  : t("search.count", { count: term ? results.length : recent.length })}
            </p>
            {expanded && (
              <div
                role="listbox"
                id={`${id}-options`}
                aria-label={term ? t("search.results") : t("search.recent")}
              >
                {term ? (
                  <>
                    {sections.map((group) => (
                      <fieldset key={group.id} aria-label={group.label}>
                        <strong aria-hidden="true">{group.label}</strong>
                        {group.results.map((item) => (
                          <a
                            key={item.id}
                            {...option(offset++)}
                            href={safeHref(item.href, true)}
                            rel="noopener noreferrer"
                            onClick={(event) => activate(event, item)}
                          >
                            {item.icon && <span aria-hidden="true">{item.icon}</span>}
                            <span>
                              <bdi>{item.title}</bdi>
                              {item.parent && (
                                <small>
                                  <bdi>{item.parent}</bdi>
                                </small>
                              )}
                            </span>
                            {item.modified && <small>{item.modified}</small>}
                          </a>
                        ))}
                      </fieldset>
                    ))}
                    {seeAll && (
                      <a
                        {...option(results.length)}
                        href={seeAll}
                        rel="noopener noreferrer"
                        onClick={(event) => activate(event)}
                      >
                        {t("search.all")}
                      </a>
                    )}
                  </>
                ) : (
                  recent.map((value, index) => (
                    <button
                      key={value}
                      type="button"
                      {...option(index)}
                      onClick={() => update(value)}
                    >
                      <bdi>{value}</bdi>
                    </button>
                  ))
                )}
              </div>
            )}
            {!term && recent.length > 0 && props.onClearRecent && (
              <Button
                variant="outline"
                onClick={() => {
                  input()?.focus();
                  props.onClearRecent?.();
                }}
              >
                {t("search.clearRecent")}
              </Button>
            )}
            {local && (
              <footer className="suite-panel-meta">
                {t("search.local")}
                {props.onDismissLocalHint && (
                  <div>
                    {t("search.hint")}{" "}
                    <Button
                      variant="outline"
                      onClick={() => {
                        input()?.focus();
                        props.onDismissLocalHint?.();
                      }}
                    >
                      {t("search.dismissHint")}
                    </Button>
                  </div>
                )}
              </footer>
            )}
          </PanelContent>
        </div>
      )}
    </div>
  );
}
