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
import { hasApp } from "../../lib/left-out-apps";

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

export const appRegistry: readonly AppDefinition[] = suiteApps
  .filter(({ slug }) => hasApp(slug))
  .map(defineApp);

export function appForPath(href: string, apps = appRegistry): AppDefinition | undefined {
  const pathname = href.split("?")[0] as string;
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
  /** Other words people type for it in the palette. */
  words?: string;
}
/** The query parameter an app reads to start a create flow on arrival (`?create=folder`). */
export const CREATE_PARAM = "create";
/**
 * Creates that open a real page. Apps without a create page, such as Tasks and Drive, open a view
 * with `?create=<action>`, which the app acts on once it is ready (sst-239c).
 */
const everyCreateLink: readonly CreateLink[] = [
  { id: "docs.new", label: "New document", href: "/docs/new", app: "docs", words: "doc" },
  {
    id: "sheets.new",
    label: "New spreadsheet",
    href: "/sheets/new",
    app: "sheets",
    words: "sheet table",
  },
  {
    id: "slides.new",
    label: "New presentation",
    href: `/slides?${CREATE_PARAM}=presentation`,
    app: "slides",
    words: "slides deck",
  },
  {
    id: "forms.new",
    label: "New form",
    href: `/forms?${CREATE_PARAM}=form`,
    app: "forms",
    words: "survey questionnaire",
  },
  {
    id: "mail.new",
    label: "New email",
    href: "/mail/compose",
    app: "mail",
    words: "compose write mail message",
  },
  {
    id: "calendar.new",
    label: "New event",
    href: "/calendar/e/new",
    app: "calendar",
    words: "meeting appointment calendar",
  },
  { id: "contacts.new", label: "New contact", href: "/contacts/new", app: "contacts" },
  { id: "chat.new", label: "New conversation", href: "/chat/new", app: "chat", words: "chat" },
  { id: "notes.new", label: "New note", href: `/notes?${CREATE_PARAM}=note`, app: "notes" },
  { id: "tasks.new", label: "New task", href: `/tasks/inbox?${CREATE_PARAM}=task`, app: "tasks" },
  {
    id: "drive.upload",
    label: "Upload file",
    href: `/drive/my?${CREATE_PARAM}=upload`,
    app: "drive",
  },
  {
    id: "drive.folder",
    label: "New folder",
    href: `/drive/my?${CREATE_PARAM}=folder`,
    app: "drive",
  },
  {
    id: "journal.new",
    label: "New journal entry",
    href: `/journal?${CREATE_PARAM}=entry`,
    app: "journal",
  },
  {
    id: "money.new",
    label: "New transaction",
    href: `/money/transactions?${CREATE_PARAM}=transaction`,
    app: "money",
    words: "expense income payment",
  },
  { id: "wallet.new", label: "New card", href: "/wallet?view=new", app: "wallet" },
];
export const createLinks = everyCreateLink.filter(({ app }) => hasApp(app));

/** The same address without its create request, so a reload or Back doesn't create again. */
export function withoutCreateParam(pathname: string, search: string): string {
  const params = new URLSearchParams(search);
  params.delete(CREATE_PARAM);
  const rest = params.toString();
  return rest ? `${pathname}?${rest}` : pathname;
}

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
