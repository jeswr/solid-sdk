// AUTHORED-BY Claude Opus 5.6
import { RSVP_RESPONSE } from "@jeswr/solid-events";
import { expect, it, vi } from "vitest";
import { InvitedCard } from "../../src/apps/events/components/event-cards";
import type { InvitedRow } from "../../src/apps/events/lib/invitations";
import { h, mount } from "../drive-ui-dom";

const url = "https://host.example/events/e/index.ttl";
const row: InvitedRow = {
  url,
  senders: ["https://host.example/me"],
  received: undefined,
  known: {
    url,
    name: "Supper",
    startDate: new Date("2099-02-01T18:00:00Z"),
    organizer: "https://host.example/me",
    cancelled: false,
    hidden: false,
  },
  response: RSVP_RESPONSE.yes,
  over: false,
};
it("says what a message claims about an event since it was opened, as a claim", async () => {
  const text = async (patch: Partial<InvitedRow>) =>
    (
      await mount(
        h(InvitedCard, { row: { ...row, ...patch }, href: "/", now: new Date(), onHide: vi.fn() }),
      )
    ).host.textContent;
  expect(await text({})).not.toContain("A message says");
  const changed = await text({ news: "changed" });
  expect(changed).toContain("A message says this has changed.");
  expect(changed).toContain("You replied: Going");
  expect(await text({ news: "cancelled" })).toContain("A message says this is cancelled.");
  // Nothing can still change about an event that is over.
  expect(await text({ news: "changed", over: true })).not.toContain("A message says");
});
