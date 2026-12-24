// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
"use client";
import { useEffect, useRef } from "react";
import { ShellLink, useShellNavigate } from "@/shell/shell-link";
import type { DataCategory } from "../lib/model/domains";
import { DOMAINS } from "../lib/model/domains";
import { shortcutsEnabled } from "../state/shortcuts";
import { DomainIcon } from "./domain-icon";
import { domainHref } from "./home-sidebar";
import { useHomeLabels } from "./use-home-labels";

export function DomainNavigation({
  domains,
  active,
  counts,
}: {
  domains: readonly DataCategory[];
  active: string;
  counts: ReadonlyMap<string, number>;
}) {
  const labels = useHomeLabels();
  const row = useRef<HTMLFieldSetElement>(null);
  const navigate = useShellNavigate();
  // biome-ignore lint/correctness/useExhaustiveDependencies: scroll on route changes and when counts first appear
  useEffect(() => {
    // Move the row only: scrollIntoView would also scroll the page down to it on arrival.
    const strip = row.current;
    const tab = strip?.querySelector('[aria-current="page"]')?.getBoundingClientRect();
    if (!strip || !tab) return;
    const view = strip.getBoundingClientRect();
    if (tab.left < view.left) strip.scrollLeft += tab.left - view.left;
    else if (tab.right > view.right) strip.scrollLeft += tab.right - view.right;
  }, [active, counts.size]);
  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      const target = event.target;
      if (
        !shortcutsEnabled() ||
        event.defaultPrevented ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        (target instanceof HTMLElement &&
          target.closest(
            'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="menu"]',
          ))
      )
        return;
      if (!/^[1-9]$/.test(event.key)) return;
      const domain = DOMAINS[Number(event.key) - 1];
      if (domain) {
        event.preventDefault();
        navigate(domainHref(domain.id));
      }
    };
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
  }, [navigate]);
  return (
    <nav className="hm-domain-nav" aria-label="Life domains">
      <fieldset className="hm-domain-row" aria-label="Choose a domain" ref={row}>
        {domains.map((domain) => (
          <ShellLink
            className="hm-domain-tab"
            key={domain.id}
            href={domainHref(domain.id)}
            aria-current={domain.id === active ? "page" : undefined}
          >
            <DomainIcon name={domain.icon} />
            <span>{labels.domain(domain)}</span>
            {(counts.get(domain.id) ?? 0) > 0 ? (
              <span className="hm-nav-count">
                <span className="hm-sr-only">, </span>
                {counts.get(domain.id)}
                <span className="hm-sr-only"> items</span>
              </span>
            ) : null}
          </ShellLink>
        ))}
      </fieldset>
    </nav>
  );
}
