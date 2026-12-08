// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
import {
  APP_ICONS,
  type AppSlug,
  type CreateAction,
  type NavigationApp,
  suiteApps,
  visibleNavigationApps,
} from "@jeswr/suite-ui";
import type { SidebarSection } from "@jeswr/suite-ui/shell";

export interface AppDefinition {
  slug: AppSlug;
  name: string;
  hue: number;
  basePath: string;
  status: "first-cut" | "parity" | "backlog";
  sidebar?: (ctx: { pathname: string }) => SidebarSection[];
  create?: readonly CreateAction[];
  search?: { scopeLabel: string; types: string[] };
  shortcuts?: { keys: string; label: string }[];
}

export function defineApp(app: NavigationApp): AppDefinition {
  return {
    ...app,
    hue: APP_ICONS[app.slug].hue,
    ...(app.status !== "backlog"
      ? {
          sidebar: ({ pathname }: { pathname: string }): SidebarSection[] => [
            {
              id: app.slug,
              label: app.name,
              items: [
                {
                  id: app.slug,
                  label: app.name,
                  href: app.basePath,
                  current: pathname === app.basePath,
                },
              ],
            },
          ],
        }
      : {}),
  };
}

export const appRegistry: readonly AppDefinition[] = suiteApps.map(defineApp);

export function appForPath(pathname: string, apps = appRegistry): AppDefinition | undefined {
  return apps
    .filter((app) => pathname === app.basePath || pathname.startsWith(`${app.basePath}/`))
    .sort((a, b) => b.basePath.length - a.basePath.length)[0];
}

export function visibleApps(showBacklog: boolean, apps = appRegistry): readonly AppDefinition[] {
  return visibleNavigationApps(apps, showBacklog);
}

/** A create entry point that exists as a route (02-suite-shell §3 "Create" row and the palette). */
export interface CreateLink {
  id: string;
  label: string;
  href: string;
  app: AppSlug;
}
/**
 * Only creates that open a real page today. New task, Upload file and New folder have no route
 * entry point yet (they live inside the Tasks and Drive views), so they are not offered here.
 */
export const createLinks: readonly CreateLink[] = [
  { id: "docs.new", label: "New document", href: "/docs/new", app: "docs" },
];

/** Attach each app's create links as launcher actions that navigate with `navigate`. */
export function withCreateActions<T extends { slug: AppSlug }>(
  apps: readonly T[],
  navigate: (href: string) => void,
  links: readonly CreateLink[] = createLinks,
): (T & { create?: readonly CreateAction[] })[] {
  return apps.map((app) => {
    const create = links
      .filter((link) => link.app === app.slug)
      .map((link) => ({ id: link.id, label: link.label, onSelect: () => navigate(link.href) }));
    return create.length > 0 ? { ...app, create } : app;
  });
}
