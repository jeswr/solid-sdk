// AUTHORED-BY GPT-6.3 Astra
import { expect, it, vi } from "vitest";
import { hostingPaths } from "../src/hosting-access.js";
import { isHostingAddress, readHostedInvitation } from "../src/hosting-guests.js";
import { hostedDetails } from "../src/hosting-protocol.js";
import { entities } from "../src/model.js";
import { event } from "./fixtures.js";

const root = "https://host.example/";
const paths = hostingPaths(root, "a".repeat(32));
const { eventUrl: url } = paths;
const owner = event.organizer,
  helper = "https://helper.example/profile/card#me";
const given = {
  ...hostedDetails(event, owner),
  coHosts: [helper],
  publication: "published" as const,
};
it("Forged organiser or offer · a guest cannot open the briefing, request, path aliases or a neighbour’s invitation", async () => {
  const fetch = vi.fn();
  const { brief, request } = paths.assignment("b".repeat(32));
  for (const value of [
    brief,
    request,
    `${url}#it`,
    `${url}?`,
    url.replace("hosted", "h%6Fsted"),
    url.replace("hosted", "other/../hosted"),
    url.replace("hosted/", "hosted%252F"),
    url.replace("/events/", "/EVENTS/"),
    url.replace("index.ttl", "draft.ttl"),
    url.replace("host.example", "bad@host.example"),
  ]) {
    expect(isHostingAddress(value)).toBe(true);
    await expect(readHostedInvitation(fetch, value, owner)).rejects.toThrow();
  }
  expect(fetch).not.toHaveBeenCalled();
  expect(isHostingAddress(`${root}events/lunch/index.ttl`)).toBe(false);
  const good = await entities.Event.serialize(url, given);
  const open = (body = good, host = owner, etag = '"verified"') =>
    readHostedInvitation(
      async () => new Response(body, { headers: { etag, "content-type": "text/turtle" } }),
      url,
      host,
    );
  await expect(open(good, helper)).rejects.toThrow();
  await expect(open(good, owner, 'W/"old"')).rejects.toThrow();
  await expect(
    open(`${good}\n${await entities.HostingAction.serialize(url, { operation: "offer" })}`),
  ).rejects.toThrow();
  for (const patch of [
    { guestListVisible: true },
    { coHosts: [owner] },
    { teamVersion: "bad" },
    { visibility: "link" as const },
    { publication: "draft" as const, coHosts: undefined },
    { image: "https://photos.example/tracker" },
    { onlineUrl: "https://remote.example/" },
  ])
    await expect(
      open(await entities.Event.serialize(url, { ...given, ...patch })),
    ).rejects.toThrow();
  expect(await open()).toMatchObject({
    name: given.name,
    organizer: owner,
    coHosts: [helper],
    teamVersion: given.teamVersion,
    url,
    etag: '"verified"',
  });
});
