// AUTHORED-BY Claude Opus 5.6
import { NS } from "@jeswr/suite-vocab";
import { expect, it } from "vitest";
import { registeredFolders } from "../../src/apps/ask/lib/registered";

const ROOT = "https://alice.pod.example/";
const webId = `${ROOT}profile/card#me`;
const session = (documents: Record<string, string>) => ({
  webId,
  fetch: (async (input: RequestInfo | URL) => {
    const url = input instanceof Request ? input.url : String(input);
    const body = documents[url];
    return new Response(body ?? "", {
      status: body === undefined ? 404 : 200,
      headers: { "content-type": "text/turtle" },
    });
  }) as typeof fetch,
});
const { signal } = new AbortController();
const solid = `@prefix solid: <${NS.SOLID}>.`;

it("reads the folders that the owner's index names, inside the pod", async () => {
  const forClass = `${NS.VCARD}Individual`;
  const found = await registeredFolders(
    session({
      [`${ROOT}profile/card`]: `${solid} <#me> solid:privateTypeIndex <${ROOT}settings/index.ttl>.`,
      [`${ROOT}settings/index.ttl`]: `${solid}
        <#a> a solid:TypeRegistration; solid:forClass <${forClass}>; solid:instanceContainer <${ROOT}people/>.
        <#b> a solid:TypeRegistration; solid:forClass <${forClass}>; solid:instance <${ROOT}one.ttl#it>.
        <#d> a solid:TypeRegistration; solid:forClass <${NS.VCARD}AddressBook>; solid:instance <${ROOT}friends/index.ttl#this>.
        <#c> a solid:TypeRegistration; solid:forClass <${forClass}>; solid:instanceContainer <https://bob.pod.example/people/>.`,
    }),
    ROOT,
    signal,
  );
  expect(found).toEqual([
    { forClass, container: `${ROOT}people/` },
    { forClass, container: `${ROOT}one.ttl`, itself: true },
    { forClass: `${NS.VCARD}AddressBook`, container: `${ROOT}friends/`, itself: true },
    { forClass, container: "https://bob.pod.example/people/" },
  ]);
});
it("has none when the profile can't be read", async () => {
  expect(await registeredFolders(session({}), ROOT, signal)).toEqual([]);
});
