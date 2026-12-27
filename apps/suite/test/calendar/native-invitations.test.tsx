// AUTHORED-BY GPT-6.3 Astra
import type { ComponentProps } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { guestPage } from "../../src/apps/events/lib/links";
import { readMailDraft } from "../../src/lib/mail-draft";
import { encodeRef } from "../../src/lib/refs";
import { PUBLIC_SUITE_URL } from "../../src/lib/urls";
import { click, h, key, mount } from "../drive-ui-dom";

const push = vi.fn();
const session = {
  mode: "demo" as const,
  webId: "https://person.example/me",
  storageUrl: "https://person.example/",
};
vi.mock("@/lib/urls", () => ({ PUBLIC_SUITE_URL: "https://public.example/suite" }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("next/link", () => ({ default: (props: ComponentProps<"a">) => h("a", props) }));
vi.mock("@/apps/mail/components/file-action", () => ({ useFileAction: () => ({ session }) }));
vi.mock("@/apps/mail/state/people", () => ({ useContactPage: () => undefined }));

beforeEach(() => {
  push.mockClear();
  vi.stubEnv("NEXT_PUBLIC_SUITE_TARGET", "native");
});
afterEach(() => vi.unstubAllEnvs());

it.each([
  "https://localhost",
  "capacitor://localhost",
])("links a guest from %s to the public Suite and the right invitation", (origin) => {
  const invitation = "https://person.example/events/supper/index.ttl?part=a&b=2#it";
  const page = new URL(guestPage(invitation, origin));
  expect(page.href.split("?")[0]).toBe(`${PUBLIC_SUITE_URL}/events/view`);
  expect(page.searchParams.get("event")).toBe(invitation);
});

it.each([
  ["Create event", "event", "/calendar/e/new"],
  ["Add to Tasks", "task", "/tasks/inbox"],
] as const)("keeps %s local with a public way back to the message", async (label, form, path) => {
  const { ReplyActions } = await import("../../src/apps/mail/components/reply-actions");
  const thread = "https://person.example/mail/threads/one.ttl#it";
  const view = await mount(
    h(ReplyActions, {
      iri: "https://person.example/mail/one.ttl#it",
      thread,
      others: 1,
      subject: "Supper",
      details: null,
    }),
  );
  const menu = view.host.querySelector('[aria-label="More about this message"]');
  if (!menu) throw new Error("Missing message actions");
  await key(menu, "Enter");
  const item = [...document.querySelectorAll('[role="menuitem"]')].find(
    (node) => node.textContent === label,
  );
  if (!item) throw new Error(`Missing ${label}`);
  await click(item);
  expect(push).toHaveBeenCalledOnce();
  const href = push.mock.calls[0]?.[0] as string;
  expect(href.startsWith(`${path}?`)).toBe(true);
  expect(href).not.toContain(encodeRef(thread));
  const { searchParams } = new URL(href, "https://localhost");
  const draft = readMailDraft(session, form, searchParams);
  expect(draft?.fields.get("description")).toContain(
    `${PUBLIC_SUITE_URL}/mail/t/${encodeRef(thread)}`,
  );
});
