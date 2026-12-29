// AUTHORED-BY Codex GPT-6
import { DataFactory, Store } from "n3";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { HomeHeader, HomePod, type HomePodProps } from "../src/apps/home/components/home-header";
import type { DomainItem } from "../src/apps/home/lib/model/discovery";

const RDF_TYPE = DataFactory.namedNode("http://www.w3.org/1999/02/22-rdf-syntax-ns#type");
const base: HomePodProps = {
  items: [],
  storageUrl: "https://pod.test/",
  used: 1024,
  status: "ready",
  now: Date.parse("2026-11-01T09:00:00Z"),
  onRetry: () => {},
};
const render = (props: Partial<HomePodProps> = {}) =>
  renderToStaticMarkup(createElement(HomePod, { ...base, ...props }));

describe("Home header access seam", () => {
  it("settles unavailable access and storage usage without a misleading total or perpetual loading", () => {
    const html = render({ access: "failed", used: undefined });
    expect(html).toContain("Couldn&#x27;t check who has access.");
    expect(html).not.toContain("Checking who has access");
    expect(html).toContain("Storage usage unavailable");
  });
  it("uses interim copy while access counts are unavailable", () => {
    const html = render();
    expect(html).toContain("See who has access");
    expect(html).toContain("Checking who has access…");
    expect(html).toContain('href="/permissions"');
    expect(html).toContain("No changes yet");
    // The meter says once that no limit is reported.
    expect(html.match(/limit/g)).toHaveLength(1);
  });
  it("pluralises app, person and public-item counts", () => {
    const single = render({ access: { apps: 1, people: 1, publicItems: 1 } });
    expect(single).toContain("1 app and 1 person have access");
    expect(single).toContain("Anyone with the link can see 1 item");
    const multiple = render({ access: { apps: 2, people: 3, publicItems: 4 } });
    expect(multiple).toContain("2 apps and 3 people have access");
    expect(multiple).toContain("Anyone with the link can see 4 items");
    expect(render({ access: { apps: 0, people: 0, publicItems: 3 } })).toContain(
      "0 apps and 0 people have access",
    );
  });
  // AUTHORED-BY Claude Opus 5.5 — finding 10
  it("says when the offline copy is from, and only while offline", () => {
    const asOf = Date.parse("2026-11-01T08:42:00Z");
    const time = new Date(asOf).toLocaleTimeString(undefined, {
      hour: "numeric",
      minute: "2-digit",
    });
    const render = (props: { offline?: boolean; asOf?: number; todayOnly?: boolean }) =>
      renderToStaticMarkup(
        createElement(HomeHeader, { displayName: "Alice Wilder", now: base.now, ...props }),
      );
    expect(render({ offline: true, asOf })).toContain(
      `You&#x27;re offline. This is your pod as of ${time}.`,
    );
    // Kept overnight, it says which day.
    const day = render({ offline: true, asOf: asOf - 24 * 60 * 60 * 1000 });
    expect(day).toContain("31");
    expect(day).toContain("Oct");
    expect(render({ offline: true, asOf, todayOnly: true })).toContain(
      `These are your events and tasks as of ${time}.`,
    );
    expect(render({ asOf })).not.toContain("offline");
    expect(render({ offline: true })).not.toContain("as of");
  });
  it("gives counts as minimums when a large pod wasn't checked to the end", () => {
    const some = render({ access: { apps: 2, people: 6, publicItems: 4, partial: true } });
    expect(some).toContain("At least 2 apps and 6 people have access");
    expect(some.replaceAll("<!-- -->", "")).toContain(
      "Anyone with the link can see at least 4 items",
    );
    expect(some).toContain("Part of your pod hasn&#x27;t been checked.");
    const none = render({ access: { apps: 0, people: 0, publicItems: 0, partial: true } });
    expect(none).not.toContain("Only you have access");
    expect(none).toContain("Nobody else has access to the parts checked so far.");
  });
  it("says calmly that a new account's profile is public", () => {
    const fresh = render({
      access: { apps: 0, people: 0, publicItems: 2, publicSetUp: 2, publicProfile: true },
    });
    expect(fresh).toContain("Your profile is public so people can find you.");
    expect(fresh).toContain("You haven&#x27;t shared anything");
    expect(fresh).not.toContain("hm-warning");
    // Only a README or the top folder's listing: the profile isn't mentioned.
    const listing = render({ access: { apps: 0, people: 0, publicItems: 1, publicSetUp: 1 } });
    expect(listing).not.toContain("profile");
    expect(listing).toContain("The only public parts of your pod are ones it was set up with.");
    const more = render({ access: { apps: 0, people: 0, publicItems: 3, publicSetUp: 2 } });
    expect(more.replaceAll("<!-- -->", "")).toContain("Anyone with the link can see 1 item");
  });
  it("never gives settings or a type index as the last change", () => {
    const item = (path: string, modified: string, type?: string) => {
      const url = `https://pod.test/${path}`;
      const subject = DataFactory.namedNode(url);
      const dataset = new Store();
      if (type) dataset.addQuad(subject, RDF_TYPE, DataFactory.namedNode(type));
      return { url, subject, dataset, title: path, modified } as unknown as DomainItem;
    };
    const items = [
      item("settings/prefs.ttl", "2026-11-01T08:59:00Z"),
      item("profile/privateTypeIndex.ttl", "2026-11-01T08:58:00Z"),
      item("mine.ttl", "2026-11-01T08:57:00Z", "http://www.w3.org/ns/solid/terms#TypeIndex"),
      item("notes/hello.ttl", "2026-11-01T08:00:00Z"),
    ];
    expect(render({ items })).toContain("notes/hello.ttl");
    expect(render({ items: items.slice(0, 3) })).toContain("No changes yet");
  });
  it("settles an empty access snapshot as owner-only access", () => {
    const empty = render({ access: { apps: 0, people: 0, publicItems: 0 } });
    expect(empty).toContain("Only you have access");
    expect(empty).toContain('href="/permissions"');
    expect(empty).not.toContain("Anyone with the link");
    expect(empty).not.toContain("Checking who has access");
  });
});
