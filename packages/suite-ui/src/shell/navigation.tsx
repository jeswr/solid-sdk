// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
"use client";

import { ChevronDown, type LucideIcon } from "lucide-react";
import { Collapsible } from "radix-ui";
import { type ReactNode, useId } from "react";
import { NavigationLink } from "../navigation/navigation-link.js";

export interface SidebarItem {
  id: string;
  label: string;
  href: string;
  icon?: LucideIcon;
  count?: number;
  current?: boolean;
}
export interface SidebarSection {
  id: string;
  label: string;
  items: readonly SidebarItem[];
  collapsible?: boolean;
  defaultOpen?: boolean;
}
export interface SidebarNavProps {
  label: string;
  sections: readonly SidebarSection[];
  /** The app's icon and name, at the top of every app's sidebar. */
  brand?: ReactNode;
  header?: ReactNode;
  footer?: ReactNode;
  onNavigate?: (() => void) | undefined;
}

function Section({
  section,
  onNavigate,
}: {
  section: SidebarSection;
  onNavigate: SidebarNavProps["onNavigate"];
}) {
  const headingId = useId();
  const links = (
    <ul aria-labelledby={headingId}>
      {section.items.map(({ id, label, href, icon: Icon, count, current }) => (
        <li key={id}>
          <NavigationLink
            href={href}
            aria-current={current ? "page" : undefined}
            onClick={onNavigate}
          >
            {Icon && <Icon size={20} strokeWidth={1.75} aria-hidden="true" />}
            <span className="suite-nav-label">{label}</span>
            {/* The space keeps label and count separate words in the link's name. */}
            {count !== undefined && (
              <>
                {" "}
                <span className="suite-nav-count">{count}</span>
              </>
            )}
          </NavigationLink>
        </li>
      ))}
    </ul>
  );
  return section.collapsible ? (
    <Collapsible.Root defaultOpen={section.defaultOpen ?? true} className="suite-nav-section">
      <h3 id={headingId}>
        <Collapsible.Trigger data-slot="sidebar-nav-group" className="suite-nav-group">
          <ChevronDown size={16} strokeWidth={1.75} aria-hidden="true" />
          {section.label}
        </Collapsible.Trigger>
      </h3>
      <Collapsible.Content>{links}</Collapsible.Content>
    </Collapsible.Root>
  ) : (
    <div className="suite-nav-section">
      <h3 id={headingId} className="suite-nav-heading">
        {section.label}
      </h3>
      {links}
    </div>
  );
}

export function SidebarNav({
  label,
  sections,
  brand,
  header,
  footer,
  onNavigate,
}: SidebarNavProps) {
  return (
    <nav
      aria-label={label}
      className="suite-sidebar-nav"
      data-custom={header && sections.length === 0 ? "" : undefined}
    >
      {brand && <div className="suite-sidebar-brand">{brand}</div>}
      {header}
      {sections.map((section) => (
        <Section key={section.id} section={section} onNavigate={onNavigate} />
      ))}
      {footer && <div className="suite-sidebar-footer">{footer}</div>}
    </nav>
  );
}
