// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)

import { createSolidBackend } from "@jeswr/storage-client/solid";
import { DataFactory } from "n3";
import { describe, expect, it, vi } from "vitest";
import { createFetchPodWriter } from "../core/pod-writer.js";
import { createStoragePodWriter } from "../core/storage-pod-writer.js";
import {
  TEST_PROFILE_DOC as card,
  createMemoryPod,
  TEST_WEBID as me,
  TEST_POD_ROOT as root,
} from "../core/testing.js";
import { TypeIndexDataset, typeIndexLinks } from "./type-index.js";
import { ensureTypeRegistrations } from "./type-index-write.js";

const prefs = `${root}settings/prefs.ttl`;
const listed = `${root}settings/publicTypeIndex.ttl`;
const hidden = `${root}settings/privateTypeIndex.ttl`;
const registration = {
  forClass: "http://www.w3.org/2005/01/wf/flow#Task",
  container: `${root}issues/`,
};
const prefixes = `@prefix solid: <http://www.w3.org/ns/solid/terms#>.
@prefix pim: <http://www.w3.org/ns/pim/space#>.`;

// From the first Log In on mashlib 3.1.2 (solid-logic 6.2.0, CSS 7.3.1).
const profile = `${prefixes}
<#me> a <http://xmlns.com/foaf/0.1/Person>;
    solid:oidcIssuer <../../>;
    pim:preferencesFile <../settings/prefs.ttl>;
    solid:publicTypeIndex <../settings/publicTypeIndex.ttl>.`;
const preferences = `<> a <http://www.w3.org/ns/pim/space#ConfigurationFile>;
    <http://purl.org/dc/terms/title> "Preferences file".
<../profile/card#me> <http://www.w3.org/ns/solid/terms#publicTypeIndex> <publicTypeIndex.ttl>;
    <http://www.w3.org/ns/solid/terms#privateTypeIndex> <privateTypeIndex.ttl>.`;
const index = `${prefixes}
<> a solid:TypeIndex; a solid:UnlistedDocument.`;
const publicIndex = `${prefixes}
<> a solid:TypeIndex; a solid:ListedDocument.`;

async function fixture() {
  const pod = createMemoryPod();
  const put = (url: string, body: string) => pod.fetch(url, { method: "PUT", body });
  await put(card, profile);
  await put(prefs, preferences);
  await put(listed, publicIndex);
  await put(hidden, index);
  const fetchImpl = vi.fn(pod.fetch);
  const register = (throughStorage = false) => {
    const storage = createSolidBackend({ root, fetch: fetchImpl });
    return ensureTypeRegistrations({
      webId: me,
      podRoot: root,
      registrations: [registration],
      ...(throughStorage ? { storageFor: () => storage } : { fetchImpl }),
    });
  };
  return { pod, put, fetchImpl, register };
}

describe("SolidOS private registrations", () => {
  it.each([false, true])("uses the private link in preferences (storage %s)", async (storage) => {
    const { pod, fetchImpl, register } = await fixture();
    const before = pod.putCount;
    expect(await register(storage)).toEqual({ indexUrl: hidden, added: 1, bootstrapped: false });
    expect(await register(storage)).toMatchObject({ added: 0 });
    expect(pod.putCount).toBe(before + 1);
    expect(pod.get(card)).toBe(profile);
    expect(pod.get(prefs)).toBe(preferences);
    expect(pod.get(listed)).toBe(publicIndex);
    expect(fetchImpl.mock.calls.map(([url]) => url)).not.toContain(listed);
    expect(new TypeIndexDataset(pod.dataset(hidden), DataFactory).all()).toEqual([registration]);
  });

  it("adds a missing private link in preferences and keeps its public link and title", async () => {
    const { pod, put, register } = await fixture();
    await put(
      prefs,
      `${preferences.split(";\n    <http://www.w3.org/ns/solid/terms#private")[0]}.`,
    );
    const before = pod.dataset(prefs);
    await register();
    expect(pod.get(card)).toBe(profile);
    expect(pod.get(listed)).toBe(publicIndex);
    expect(typeIndexLinks(me, pod.dataset(prefs)).privateIndex).toBe(hidden);
    for (const quad of before) expect(pod.dataset(prefs).has(quad)).toBe(true);
  });

  it("keeps private imports out of a lone public index", async () => {
    const { pod, put, register } = await fixture();
    await put(card, `${prefixes} <#me> solid:publicTypeIndex <${listed}>.`);
    expect((await register()).indexUrl).toBe(hidden);
    expect(pod.get(listed)).toBe(publicIndex);
    expect(pod.get(hidden)).toContain(registration.container);
  });

  it("uses a non-standard link and recreates just the missing document", async () => {
    const { pod, put, register } = await fixture();
    const custom = `${root}settings/other.ttl`;
    await put(prefs, preferences.replace("privateTypeIndex.ttl", "other.ttl"));
    expect(await register()).toMatchObject({ indexUrl: custom, added: 1 });
    expect(pod.get(custom)).toContain("UnlistedDocument");
    expect(pod.get(hidden)).toBe(index);
    expect(pod.get(listed)).toBe(publicIndex);
  });

  it.each([
    false,
    true,
  ])("recreates missing preferences only on 404 (storage %s)", async (storage) => {
    const { pod, put, register } = await fixture();
    const other = `${root}settings/custom.ttl`;
    await put(card, profile.replace("prefs.ttl", "custom.ttl"));
    expect((await register(storage)).indexUrl).toBe(hidden);
    expect(typeIndexLinks(me, pod.dataset(other)).privateIndex).toBe(hidden);
    expect(pod.get(listed)).toBe(publicIndex);
  });

  it.each([403, 500])("does not fall back when preferences return %i", async (status) => {
    const { pod, fetchImpl, register } = await fixture();
    fetchImpl.mockImplementation((url, init) =>
      url === prefs ? Promise.resolve(new Response(null, { status })) : pod.fetch(url, init),
    );
    const before = pod.putCount;
    await expect(register()).rejects.toMatchObject({ status });
    expect(pod.putCount).toBe(before);
  });

  it.each([
    [
      "preferences outside storage",
      profile.replace("../settings/prefs.ttl", "https://other.test/"),
      preferences,
    ],
    [
      "private index outside storage",
      profile,
      preferences.replace("privateTypeIndex.ttl", "https://other.test/index"),
    ],
    [
      "preferences pointing at the profile",
      profile.replace("../settings/prefs.ttl", "card"),
      preferences,
    ],
    ["preferences pointing at an ACL", profile.replace("prefs.ttl", "prefs.ttl.acl"), preferences],
    [
      "private link to the public index",
      profile,
      preferences.replace("privateTypeIndex.ttl", "publicTypeIndex.ttl#alias"),
    ],
    [
      "conflicting private links",
      `${profile} <#me> solid:privateTypeIndex <../settings/old.ttl>.`,
      preferences,
    ],
    [
      "two private links",
      profile,
      `${preferences} <${me}> <http://www.w3.org/ns/solid/terms#privateTypeIndex> <other.ttl>.`,
    ],
    [
      "private link to preferences",
      profile,
      preferences.replace("privateTypeIndex.ttl", "prefs.ttl"),
    ],
  ])("refuses %s before writing", async (_reason, profileBody, prefsBody) => {
    const { pod, put, fetchImpl, register } = await fixture();
    await put(card, profileBody);
    await put(prefs, prefsBody);
    const before = pod.putCount;
    await expect(register()).rejects.toThrow();
    expect(pod.putCount).toBe(before);
    expect(fetchImpl.mock.calls.every(([url]) => url === card || url === prefs)).toBe(true);
  });

  it("refuses a listed document even at the private address", async () => {
    const { pod, put, register } = await fixture();
    await put(hidden, publicIndex);
    const before = pod.putCount;
    await expect(register()).rejects.toThrow();
    expect(pod.putCount).toBe(before);
  });

  it.each([
    false,
    true,
  ])("checks the private index with the host before adding data (storage %s)", async (storage) => {
    const { pod, fetchImpl } = await fixture();
    const verifyPrivateDestination = vi.fn(async (url: string) => url !== hidden);
    const writer = storage
      ? createStoragePodWriter({
          webId: me,
          storage: createSolidBackend({ root, fetch: fetchImpl }),
          container: registration.container,
          typeIndex: { profileDocumentUrl: card },
          verifyPrivateDestination,
        })
      : createFetchPodWriter({
          webId: me,
          profileDocumentUrl: card,
          podRoot: root,
          fetch: fetchImpl,
          adapterId: "google-contacts",
          verifyPrivateDestination,
        });
    const before = pod.putCount;
    await expect(writer.registerType([registration])).rejects.toMatchObject({
      name: "PrivateDestinationError",
    });
    expect(verifyPrivateDestination).toHaveBeenCalledWith(hidden);
    expect(pod.putCount).toBe(before);
  });

  it("refuses a public Read on the linked private index even without a host verifier", async () => {
    const { pod, fetchImpl, register } = await fixture();
    fetchImpl.mockImplementation(async (url, init) => {
      const res = await pod.fetch(url, init);
      if (url === hidden) res.headers.set("wac-allow", 'user="read write control",public="read"');
      return res;
    });
    const before = pod.putCount;
    await expect(register()).rejects.toThrow();
    expect(pod.putCount).toBe(before);
  });

  it("will not publish a private link in public preferences", async () => {
    const { pod, put, fetchImpl, register } = await fixture();
    await put(prefs, `${prefixes} <${me}> solid:publicTypeIndex <publicTypeIndex.ttl>.`);
    fetchImpl.mockImplementation(async (url, init) => {
      const res = await pod.fetch(url, init);
      if (url === prefs) res.headers.set("wac-allow", 'public="read"');
      return res;
    });
    const before = pod.putCount;
    await expect(register()).rejects.toThrow();
    expect(pod.putCount).toBe(before);
  });

  it("reads a preferences link when the server omits WAC-Allow", async () => {
    const { pod, fetchImpl, register } = await fixture();
    fetchImpl.mockImplementation(async (url, init) => {
      const res = await pod.fetch(url, init);
      if (url === prefs) res.headers.delete("wac-allow");
      return res;
    });
    expect((await register()).indexUrl).toBe(hidden);
    expect(pod.get(listed)).toBe(publicIndex);
  });

  it("does not flatten a named graph to Turtle", async () => {
    const { pod, fetchImpl, register } = await fixture();
    fetchImpl.mockImplementation(async (url, init) => {
      if (url !== hidden || init?.method === "PUT") return pod.fetch(url, init);
      return new Response(`${index} <#extra> { <#other> a solid:TypeIndex. }`, {
        headers: { "content-type": "application/trig", etag: '"1"' },
      });
    });
    const before = pod.putCount;
    await expect(register()).rejects.toThrow("named graph");
    expect(pod.putCount).toBe(before);
  });

  it("will not overwrite a private document without a strong version", async () => {
    const { pod, fetchImpl, register } = await fixture();
    fetchImpl.mockImplementation(async (url, init) => {
      const res = await pod.fetch(url, init);
      if (url === hidden) res.headers.delete("etag");
      return res;
    });
    const before = pod.putCount;
    await expect(register()).rejects.toThrow("strong ETag");
    expect(pod.putCount).toBe(before);
  });

  it("keeps an earlier registration if its subject is already occupied", async () => {
    const { pod, put, register } = await fixture();
    await register();
    const old = (pod.get(hidden) as string).replace(registration.container, `${root}old/`);
    await put(hidden, old);
    const before = pod.dataset(hidden);
    await register();
    for (const quad of before) expect(pod.dataset(hidden).has(quad)).toBe(true);
    expect(new TypeIndexDataset(pod.dataset(hidden), DataFactory).all()).toHaveLength(2);
  });
});
