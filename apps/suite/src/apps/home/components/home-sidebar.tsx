// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6
"use client";
/**
 * Sidebar shared by /home, /permissions and /connect (03-home-permissions §2.1):
 * Home, the nine domains under "Your data", then shortcuts to Connect services
 * and Permissions. The same list is the drawer below 1024px.
 */

import { useT } from "@jeswr/suite-i18n/react";
import { House, Plug, ShieldCheck, Users } from "lucide-react";
import { usePathname } from "next/navigation";
import { useId } from "react";
import { ShellLink } from "@/shell/shell-link";
import { DOMAINS, UNCATEGORISED } from "../lib/model/domains";
import { DomainIcon } from "./domain-icon";
import { useHomeLabels } from "./use-home-labels";

/** The route for a domain. */
export function domainHref(id: string): string {
  return `/home/${encodeURIComponent(id)}`;
}

/** The domain a /home pathname shows, or undefined on the Home page and outside /home. */
export function domainFromPath(pathname: string): string | undefined {
  const match = /^\/home\/([^/]+)/.exec(pathname);
  return match ? decodeURIComponent(match[1] ?? "") : undefined;
}

export function HomeSidebar({ counts }: { counts?: ReadonlyMap<string, number> }) {
  const t = useT();
  const labels = useHomeLabels();
  const pathname = usePathname();
  const active = domainFromPath(pathname);
  const heading = useId();
  return (
    <div className="hm-sidebar">
      <nav aria-label="Home">
        <ul>
          <li>
            <ShellLink
              href="/home"
              className="hm-nav-item"
              aria-current={/^\/home\/?$/.test(pathname) ? "page" : undefined}
            >
              <House aria-hidden="true" size={18} strokeWidth={1.75} />
              <span className="hm-nav-label">{t("apps.home")}</span>
            </ShellLink>
          </li>
        </ul>
      </nav>
      <nav aria-labelledby={heading}>
        <h2 id={heading} className="hm-nav-heading">
          Your data
        </h2>
        <ul>
          {[...DOMAINS, ...((counts?.get("other") ?? 0) > 0 ? [UNCATEGORISED] : [])].map(
            (domain) => (
              <li key={domain.id}>
                <ShellLink
                  href={domainHref(domain.id)}
                  className="hm-nav-item"
                  aria-current={active === domain.id ? "page" : undefined}
                >
                  <DomainIcon name={domain.icon} />
                  <span className="hm-nav-label">{labels.domain(domain)}</span>
                  {(counts?.get(domain.id) ?? 0) > 0 ? (
                    <span className="hm-nav-count">
                      <span className="hm-sr-only">, </span>
                      {counts?.get(domain.id)}
                      <span className="hm-sr-only"> items</span>
                    </span>
                  ) : null}
                </ShellLink>
              </li>
            ),
          )}
        </ul>
      </nav>
      <nav aria-label="Manage">
        <ul>
          <li>
            <ShellLink
              href="/shared"
              className="hm-nav-item"
              aria-current={pathname === "/shared" ? "page" : undefined}
            >
              <Users aria-hidden="true" size={18} strokeWidth={1.75} />
              <span className="hm-nav-label">Shared with me</span>
            </ShellLink>
          </li>
          <li>
            <ShellLink
              href="/connect"
              className="hm-nav-item"
              aria-current={pathname.startsWith("/connect") ? "page" : undefined}
            >
              <Plug aria-hidden="true" size={18} strokeWidth={1.75} />
              <span className="hm-nav-label">Connect services</span>
            </ShellLink>
          </li>
          <li>
            <ShellLink
              href="/permissions"
              className="hm-nav-item"
              aria-current={pathname.startsWith("/permissions") ? "page" : undefined}
            >
              <ShieldCheck aria-hidden="true" size={18} strokeWidth={1.75} />
              <span className="hm-nav-label">Permissions</span>
            </ShellLink>
          </li>
        </ul>
      </nav>
    </div>
  );
}
