// AUTHORED-BY Claude Opus 5.6
import { afterEach, expect, it, vi } from "vitest";
import type { ChatClient } from "../src/apps/chat/lib/client";
import type { AsyncResult } from "../src/apps/chat/state/chat-context";
import { rememberedAnswers, useRemembered } from "../src/apps/chat/state/remembered";
import { act, h, mount } from "./drive-ui-dom";

afterEach(() => vi.restoreAllMocks());

const result = (status: AsyncResult<string>["status"], data?: string, error?: unknown) =>
  ({ status, data, error, retry: () => {} }) as AsyncResult<string>;
function Shown({ client, of }: { client: ChatClient; of: AsyncResult<string> }) {
  return h("p", null, useRemembered(client, "messages", of).data ?? "nothing");
}

it("keeps an answer that arrived as the next read began", async () => {
  const client = {} as ChatClient;
  const view = await mount(h(Shown, { client, of: result("ready", "empty") }));
  // A busy page shows the answer and the start of the next read in one render: never "ready".
  await view.render(h(Shown, { client, of: result("loading", "one message") }));
  const lost = result("error", "one message", new TypeError("Failed to fetch"));
  await view.render(h(Shown, { client, of: lost }));
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  await act(() => void window.dispatchEvent(new Event("offline")));
  // The conversation is opened again without a connection.
  await view.render(h(Shown, { key: "again", client, of: result("loading") }));
  expect(view.host.textContent).toBe("one message");
});

it("does not put an older answer back when only the reading of it changes", async () => {
  const client = {} as ChatClient;
  const list = (older: AsyncResult<string>, newer: AsyncResult<string>) =>
    h("div", null, h(Shown, { client, of: older }), h(Shown, { client, of: newer }));
  const view = await mount(list(result("ready", "old"), result("ready", "old")));
  await view.render(list(result("ready", "old"), result("ready", "new")));
  await view.render(list(result("loading", "old"), result("ready", "new")));
  expect(rememberedAnswers(client).get("messages")).toBe("new");
});
