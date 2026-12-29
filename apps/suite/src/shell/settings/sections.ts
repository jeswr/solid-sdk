// AUTHORED-BY Claude Opus 5.6
const sections = [
  ["account", "settings.account"],
  ["legacy", "settings.legacy"],
  ["appearance", "settings.appearance"],
  ["groups", "settings.groups"],
  ["storage", "settings.storage"],
  ["export", "settings.export"],
  ["notifications", "settings.notifications"],
  ["offline", "settings.offline"],
  ["shortcuts", "settings.shortcuts"],
  ["assistants", "settings.assistants"],
  ["advanced", "settings.advanced"],
] as const;
/** Apps with their own settings page, listed after the suite's sections. */
const appSettings = [["calendar", "settings.calendar", "/calendar/settings"]] as const;

/** Every page of Settings, in the order the sidebar and the phone's list show them. */
export const settingsPages = [
  ...sections.map(([id, label]) => ({ id, label, href: `/settings/${id}` })),
  ...appSettings.map(([id, label, href]) => ({ id, label, href })),
];
