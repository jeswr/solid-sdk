// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import type { ReactElement } from "react";
import {
  AccountSwitcher,
  CommandPalette,
  CommentThread,
  DocumentOutline,
  GlobalSearch,
  NotificationsTray,
  type PanelProps,
  ShareDialog,
  VersionHistoryPanel,
} from "../src/index.js";

const noop = () => {};
const overlay = { open: true, onOpenChange: noop };
const example = "Annual report";
interface Fixture {
  empty: string;
  render: (props: PanelProps, text?: string, compact?: boolean) => ReactElement;
}

// The same projections run in jsdom for state changes and in Chromium for long-text layout.
export const panels: Record<string, Fixture> = {
  AccountSwitcher: {
    empty: "No accounts signed in",
    render: (props, text) => (
      <AccountSwitcher
        {...overlay}
        {...props}
        accounts={
          text
            ? [
                { id: "a", name: text, host: text },
                { id: "b", name: "Bea" },
              ]
            : []
        }
        currentId="a"
        onSwitch={noop}
        onAdd={noop}
        onSignOut={noop}
        onRemove={noop}
      />
    ),
  },
  GlobalSearch: {
    empty: "No results for 'file'",
    render: (props, text, compact = false) => (
      <GlobalSearch
        compact={compact}
        {...overlay}
        {...props}
        query="file"
        onQueryChange={noop}
        groups={
          text
            ? [
                {
                  id: "files",
                  label: "Files",
                  results: [
                    {
                      id: "a",
                      title: text,
                      href: "/drive",
                      parent: text,
                      modified: "Today",
                      source: "local",
                    },
                  ],
                },
              ]
            : []
        }
      />
    ),
  },
  CommandPalette: {
    empty: "No matching actions",
    render: (props, text) => (
      <CommandPalette
        {...overlay}
        {...props}
        query=""
        onQueryChange={noop}
        groups={
          text
            ? [
                {
                  id: "recent",
                  label: "Recent",
                  items: [
                    { id: "a", label: text, href: "/docs", shortcut: "g d" },
                    { id: "b", label: "Create", onSelect: noop },
                  ],
                },
              ]
            : []
        }
      />
    ),
  },
  DocumentOutline: {
    empty: "No headings yet",
    render: (props, text) => (
      <DocumentOutline
        {...props}
        headings={text ? [{ id: "a", title: text, level: 6 }] : []}
        currentId="a"
        onSelect={noop}
      />
    ),
  },
  CommentThread: {
    empty: "No comments yet",
    render: (props, text) => (
      <CommentThread
        {...props}
        messages={text ? [{ id: "a", author: text, body: example, onEdit: noop }] : []}
        composer={{ value: "Hello", onChange: noop, onSubmit: noop }}
        onResolveChange={noop}
      />
    ),
  },
  VersionHistoryPanel: {
    empty: "No versions yet",
    render: (props, text) => (
      <VersionHistoryPanel
        {...props}
        versions={text ? [{ id: "a", author: "Bea", name: text, time: "Yesterday" }] : []}
        selectedId="a"
        onSelect={noop}
        onRestore={noop}
        onCompare={noop}
      />
    ),
  },
  NotificationsTray: {
    empty: "You're all caught up",
    render: (props, text) => (
      <NotificationsTray
        {...overlay}
        {...props}
        onDismiss={noop}
        onAction={noop}
        items={
          text
            ? [
                {
                  id: "n",
                  title: text,
                  group: "today",
                  unread: true,
                  href: "/docs",
                  actions: [{ id: "a", label: "Approve" }],
                },
              ]
            : []
        }
      />
    ),
  },
  ShareDialog: {
    empty: "No other people have access",
    render: (props, text) => (
      <ShareDialog
        {...overlay}
        {...props}
        name="Document"
        summary="Access summary"
        onCopyLink={noop}
        people={text ? [{ id: text, name: text, role: "viewer", editor: { onChange: noop } }] : []}
        invitation={{
          picker: {
            value: text ? [{ webId: "https://example.org/ada", displayName: "Ada" }] : [],
            query: "",
            onChange: noop,
            onQueryChange: noop,
            useProfile: () => ({ loading: false }),
            contacts: { people: [], state: { kind: "ready" } },
          },
          role: { value: "viewer", onChange: noop },
          duration: { value: "day", onChange: noop },
          onSubmit: noop,
        }}
      />
    ),
  },
};
