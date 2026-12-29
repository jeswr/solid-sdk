// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
"use client";

import { useT } from "@jeswr/suite-i18n/react";
import { Grid2X2, MoreHorizontal, Plus, X } from "lucide-react";
import { Popover } from "radix-ui";
import { useEffect, useId, useRef, useState } from "react";
import { useDirection } from "../components/direction.js";
import { IconButton } from "../components/ui/icon-button.js";
import { useBackLayerRoot } from "../lib/back-layer.js";
import { AppGrid } from "./app-grid.js";
import {
  type AppSlug,
  type NavigationApp,
  suiteApps,
  useNavigationApps,
  visibleNavigationApps,
} from "./apps.js";
import { CustomiseRail } from "./customise-rail.js";
import { useOptionalRailPreferences } from "./preferences.js";
import { LauncherSkeleton, NavigationErrorState } from "./states.js";

export interface AppLauncherProps {
  currentApp: AppSlug;
  apps?: readonly NavigationApp[];
  showBacklog?: boolean;
  trigger?: "brand" | "more" | "tab" | "button";
}
export function AppLauncher({
  currentApp,
  apps: suppliedApps = suiteApps,
  showBacklog = process.env.NEXT_PUBLIC_SHOW_BACKLOG_APPS === "1",
  trigger = "button",
}: AppLauncherProps) {
  const t = useT();
  const rtl = useDirection() === "rtl";
  const apps = useNavigationApps(suppliedApps);
  // Focus that arrives on the server-rendered button cannot open the tooltip,
  // and its Enter would be lost. Keep its space until both are wired up.
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState("");
  const [customise, setCustomise] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const id = useId();
  const preferences = useOptionalRailPreferences();
  const visible = visibleNavigationApps(apps, showBacklog);
  const available = visible.filter((app) => app.status !== "backlog");
  const backlog = visible.filter((app) => app.status === "backlog");
  const wanted = filter.trim().toLocaleLowerCase();
  const found = (app: NavigationApp) => app.name.toLocaleLowerCase().includes(wanted);
  const starts = (app: NavigationApp) => Number(app.name.toLocaleLowerCase().startsWith(wanted));
  const matching = available.filter(found).sort((a, b) => starts(b) - starts(a));
  const comingSoon = backlog.filter(found);
  const configurable = [...available, ...backlog];
  const actions = available.flatMap((app) => app.create ?? []);
  const close = () => {
    setOpen(false);
    setFilter("");
    setCustomise(false);
  };
  const layer = useBackLayerRoot({
    open,
    onOpenChange: (value) => (value ? setOpen(true) : close()),
  });
  const typeFilter = (key: string) => {
    setFilter((value) => value + key);
    input.current?.focus();
  };
  return (
    <Popover.Root modal {...layer}>
      <Popover.Trigger asChild>
        <IconButton
          variant="ghost"
          type="button"
          data-slot="app-launcher-trigger"
          inert={!ready}
          className={
            trigger === "brand"
              ? "suite-rail-button suite-brand"
              : trigger === "more"
                ? "suite-rail-button"
                : trigger === "tab"
                  ? "suite-tab size-auto"
                  : "suite-action size-auto"
          }
          label={
            trigger === "brand" || trigger === "button"
              ? t("navigation.apps")
              : t("navigation.moreApps")
          }
        >
          {trigger === "brand" ? (
            <span className="suite-app-icon suite-brand-mark">
              <svg viewBox="0 0 40 40" className="suite-app-hex" aria-hidden="true">
                <polygon points="20,4 34,12 34,28 20,36 6,28 6,12" />
              </svg>
              <Grid2X2
                size={16}
                strokeWidth={1.75}
                className="suite-app-glyph size-4"
                aria-hidden="true"
              />
            </span>
          ) : trigger === "more" || trigger === "tab" ? (
            <MoreHorizontal size={20} strokeWidth={1.75} aria-hidden="true" />
          ) : (
            <Grid2X2 size={20} strokeWidth={1.75} aria-hidden="true" />
          )}
          {(trigger === "tab" || trigger === "button") && (
            <span>{trigger === "tab" ? t("navigation.more") : t("navigation.apps")}</span>
          )}
        </IconButton>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          className="suite-launcher"
          side={trigger === "tab" ? "top" : rtl ? "left" : "right"}
          align="start"
          sideOffset={8}
          collisionPadding={8}
          aria-label={t("navigation.apps")}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            // On a touch screen the filter would raise the keyboard over the apps.
            if (window.matchMedia?.("(pointer: coarse)").matches)
              (event.currentTarget as HTMLElement).focus();
            else input.current?.focus();
          }}
        >
          <header className="suite-launcher-heading">
            <h2>{t("navigation.apps")}</h2>
            <Popover.Close asChild>
              <IconButton
                variant="ghost"
                size="icon-sm"
                type="button"
                data-slot="navigation-icon-button"
                className="suite-icon-button"
                label={t("navigation.closeApps")}
              >
                <X size={20} aria-hidden="true" />
              </IconButton>
            </Popover.Close>
          </header>
          <label className="suite-filter" htmlFor={id}>
            {t("navigation.filter")}
          </label>
          <input
            ref={input}
            id={id}
            data-slot="app-launcher-filter"
            className="suite-filter-input"
            type="search"
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            onKeyDown={(event) => {
              const typed = event.key === "Enter" && wanted !== "" && matching.length > 0;
              if ((event.key !== "ArrowDown" && !typed) || event.nativeEvent.isComposing) return;
              event.preventDefault();
              const first = event.currentTarget
                .closest('[role="dialog"]')
                ?.querySelector<HTMLAnchorElement>('[role="grid"] a');
              // A click, so that Enter moves on just as the link does.
              if (typed) first?.click();
              else first?.focus();
            }}
          />
          {preferences?.status === "loading" ? (
            <LauncherSkeleton />
          ) : preferences?.error ? (
            <NavigationErrorState error={preferences.error} retry={preferences.retry} />
          ) : (
            <>
              {preferences?.status === "refreshing" && (
                <div
                  className="suite-refresh"
                  role="status"
                  aria-label={t("navigation.refreshing")}
                />
              )}
              {available.length === 0 && backlog.length === 0 ? (
                <div className="suite-navigation-state">
                  <p>{t("navigation.noneAvailable")}</p>
                  {preferences && (
                    <button
                      type="button"
                      data-slot="navigation-action"
                      className="suite-action"
                      onClick={preferences.retry}
                    >
                      {t("common.retry")}
                    </button>
                  )}
                </div>
              ) : (
                <>
                  {preferences?.value.pinned.length === 0 && (
                    <div className="suite-navigation-state">
                      <p>{t("navigation.nonePinned")}</p>
                      <button
                        type="button"
                        data-slot="navigation-action"
                        className="suite-action"
                        onClick={() => setCustomise(true)}
                      >
                        {t("navigation.chooseApps")}
                      </button>
                    </div>
                  )}
                  <p role="status" className="suite-sr-only">
                    {t("navigation.found", { count: matching.length + comingSoon.length })}
                  </p>
                  {matching.length > 0 && (
                    <AppGrid
                      apps={matching}
                      marked={wanted ? matching[0]?.slug : undefined}
                      currentApp={currentApp}
                      label={t("navigation.available")}
                      close={close}
                      typeFilter={typeFilter}
                    />
                  )}
                  {matching.length + comingSoon.length === 0 && (
                    <div className="suite-navigation-state">
                      <p>{t("navigation.noResults", { filter })}</p>
                      <button
                        type="button"
                        data-slot="navigation-action"
                        className="suite-action"
                        onClick={() => {
                          setFilter("");
                          input.current?.focus();
                        }}
                      >
                        {t("navigation.clearFilters")}
                      </button>
                    </div>
                  )}
                  {backlog.length > 0 && (
                    <details className="suite-coming-soon">
                      <summary>{t("navigation.comingSoon")}</summary>
                      {comingSoon.length > 0 ? (
                        <AppGrid
                          apps={comingSoon}
                          currentApp={currentApp}
                          label={t("navigation.comingSoonApps")}
                          close={close}
                          typeFilter={typeFilter}
                        />
                      ) : (
                        <p>{t("navigation.noComingSoon")}</p>
                      )}
                    </details>
                  )}
                </>
              )}
            </>
          )}
          {actions.length > 0 && (
            <section className="suite-create" aria-label={t("navigation.create")}>
              <h3>{t("navigation.create")}</h3>
              <div>
                {actions.map((action) => (
                  <button
                    type="button"
                    key={action.id}
                    data-slot="navigation-action"
                    className="suite-action"
                    onClick={() => {
                      action.onSelect();
                      close();
                    }}
                  >
                    <Plus size={16} strokeWidth={1.75} aria-hidden="true" />
                    {action.label}
                  </button>
                ))}
              </div>
            </section>
          )}
          {preferences && (
            <footer className="suite-launcher-footer">
              <button
                type="button"
                data-slot="navigation-text-button"
                className="suite-text-button"
                aria-expanded={customise}
                aria-controls={`${id}-customise`}
                disabled={preferences.status === "loading" || Boolean(preferences.error)}
                onClick={() => setCustomise((value) => !value)}
              >
                {t("navigation.customise")}
              </button>
            </footer>
          )}
          {preferences && customise && (
            <div id={`${id}-customise`}>
              <CustomiseRail apps={configurable} />
            </div>
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
