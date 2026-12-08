// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
export const primitiveNames = [
  "button",
  "input",
  "textarea",
  "select",
  "checkbox",
  "radio-group",
  "switch",
  "tabs",
  "dialog",
  "sheet",
  "popover",
  "tooltip",
  "dropdown-menu",
  "context-menu",
  "command",
  "avatar",
  "badge",
  "separator",
  "scroll-area",
  "skeleton",
  "progress",
  "toast",
  "table",
  "calendar",
  "form",
  "breadcrumb",
  "collapsible",
  "accordion",
  "toggle",
  "toggle-group",
  "slider",
  "alert",
  "alert-dialog",
  "hover-card",
  "resizable",
  "icon-button",
] as const;
export const atomNames = [
  "app-icon",
  "file-type-icon",
  "provenance-badge",
  "kbd",
  "status-dot",
  "count-badge",
] as const;
export const syncFixtureNames = [
  "offline-pill",
  "sync-sheet",
  "conflict-dialog",
  "capability-gate",
] as const;
export type SyncFixtureName = (typeof syncFixtureNames)[number];
export const fixtureNames = [
  "primitives",
  "atoms",
  "global-search",
  "command-palette",
  "shortcut-help",
  ...primitiveNames,
  ...atomNames,
  ...syncFixtureNames,
] as const;
export type FixtureName = (typeof fixtureNames)[number];
/**
 * Standalone fixtures with their own route folder (they need page-local context, such as a
 * stand-in accounts provider). Kept out of `fixtureNames` and the catalog index, which the DS-02
 * and visual suites iterate ("every catalog link is covered"), so they add no screenshot
 * baselines until a visual pass adopts them.
 */
export const standaloneFixtures = [
  { name: "account-menu", label: "Account menu (two accounts, one active)" },
  { name: "presence-avatars", label: "PresenceAvatars (viewing, editing, overflow)" },
] as const;
