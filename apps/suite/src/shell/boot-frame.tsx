// AUTHORED-BY Claude Opus 5.6
"use client";
import { useT } from "@jeswr/suite-i18n/react";
import { LoadingSkeleton } from "@jeswr/suite-ui";

/**
 * The outline of the shell: rail, sidebar, header and a list still to come. It is in the page the
 * server sends, so a first visit on a slow line shows it while the scripts are still loading, and
 * it stays the same through the sign-in check, until the app itself replaces it. Plain elements
 * and CSS only, with the shell's own measures, so nothing moves when the shell arrives. A page
 * without an app sidebar says so with `sidebar={false}`.
 */
export function BootFrame({ sidebar = true }: { sidebar?: boolean }) {
  const t = useT();
  return (
    <div className="shell-boot" data-sidebar={sidebar ? undefined : "none"}>
      <div className="shell-boot-rail" aria-hidden="true" />
      {sidebar && <div className="shell-boot-sidebar" aria-hidden="true" />}
      <div className="shell-boot-topbar" aria-hidden="true" />
      <main id="main-content" className="shell-boot-main">
        <LoadingSkeleton preset="list" label={t("common.loading")} />
      </main>
      <div className="shell-boot-tabs" aria-hidden="true" />
    </div>
  );
}
