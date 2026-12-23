// AUTHORED-BY Claude Opus 5.6
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";

vi.mock("../src/apps/home/components/home-app", () => ({
  useHomeSession: () => ({ storageUrl: "https://pod.example/alice/" }),
}));

import { HomeToday } from "../src/apps/home/components/home-today";
import type { DomainItem } from "../src/apps/home/lib/model/discovery";

const other = {
  url: "https://pod.example/alice/a.ttl",
  domain: { id: "personal" },
} as unknown as DomainItem;
const render = (partial: boolean, items: DomainItem[] = [other]) =>
  renderToStaticMarkup(
    <HomeToday items={items} status="ready" partial={partial} now={Date.now()} />,
  );

it("says a day is clear only when everything was read", () => {
  expect(render(false)).toContain("Nothing on in the next week.");
  expect(render(false)).toContain("Nothing due today.");
  const partial = render(true);
  expect(partial).toContain("this may be incomplete");
  expect(partial).not.toMatch(/Nothing (on|due|more)/);
});

it("leaves an unreachable pod to the message below", () => {
  expect(
    renderToStaticMarkup(<HomeToday items={[]} status="error" partial now={Date.now()} />),
  ).toBe("");
});
