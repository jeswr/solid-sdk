// AUTHORED-BY Claude Opus 5.6
import { expect, it, vi } from "vitest";
import { act, h, mount } from "./drive-ui-dom";

vi.mock("../src/shell/push/settings", () => ({ NativePushSettings: () => null }));
vi.mock("../src/shell/settings/notification-summary", () => ({
  NotificationSummarySettings: () => null,
}));
vi.mock("../src/shell/settings/preferences", () => ({
  usePreferences: () => ({ value: {}, update: vi.fn() }),
}));

import { NotificationSettings } from "../src/shell/settings/notifications";

it.each([
  ["default", "Notifications aren't turned on in this browser yet."],
  ["granted", "This browser allows notifications."],
  ["denied", "This browser blocks notifications."],
])("says what the browser's answer %s means", async (permission, words) => {
  vi.stubGlobal("Notification", { permission });
  Object.assign(window, { Notification: { permission } });
  const { host } = await mount(h(NotificationSettings));
  await act(async () => {});
  const status = host.querySelector("[role=status]")?.textContent;
  expect(status).toContain(words);
  expect(host.textContent).not.toContain("Permission:");
});
