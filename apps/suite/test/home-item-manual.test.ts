// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
import { readFile } from "node:fs/promises";
import { describe, expect, it, vi } from "vitest";
import {
  createManualItem,
  ExposedItemError,
  manualUrl,
  registerManualType,
} from "../src/apps/home/components/item/manual-data";
import { autoFormFor } from "../src/apps/home/lib/forms/auto-form";
import { discoverDomainItems } from "../src/apps/home/lib/model/discovery";
import { DOMAINS } from "../src/apps/home/lib/model/domains";
import { readResource } from "../src/apps/home/lib/model/rdf";
import { registrationsFrom } from "../src/apps/home/lib/model/type-index";
import { loadTemplate, TEMPLATE_URLS } from "../src/apps/home/lib/templates";
import { createDemoPod } from "../src/lib/demo-pod/pod";

const root = "https://pod.example/alice/";
const webId = `${root}profile/card#me`;
const SOLID = "http://www.w3.org/ns/solid/terms#";
const fetchTemplate: typeof fetch = async (input) =>
  new Response(await readFile(input as URL, "utf8"));
const types = DOMAINS.flatMap((domain) => domain.dataTypes).filter((type) => type.manualForm);
it.each(
  types,
)("$label template parses, yields editable fields, and uses its documented folder", async (type) => {
  const url = manualUrl(root, type, "Café / Home", "abc123");
  expect(url).toBe(`${root}${type.container}cafe-home-abc123.ttl`);
  const template = await loadTemplate(type.manualForm as string, url, fetchTemplate);
  expect(autoFormFor(template, `${url}#it`).length).toBeGreaterThan(0);
  expect(TEMPLATE_URLS[type.manualForm as string]).toBeDefined();
});
it("creates an Address without overwriting an existing resource, registers it once, and discovers its card", async () => {
  const type = types.find((type) => type.id === "address") as (typeof types)[number];
  const pod = createDemoPod({
    root,
    seed: [
      {
        path: "profile/card",
        contentType: "text/turtle",
        body: `<#me> <${SOLID}privateTypeIndex> <${root}settings/privateTypeIndex.ttl>.`,
      },
    ],
  });
  const fetch = vi.fn(pod.fetch);
  const session = { storageUrl: root, webId, fetch };
  const url = manualUrl(root, type, "Home", "123abc");
  const template = await loadTemplate(type.manualForm as string, url, fetchTemplate);
  const fields = autoFormFor(template, `${url}#it`);
  await createManualItem(
    session,
    type,
    url,
    template,
    fields,
    Object.fromEntries(
      fields.map((field) => [field.id, field.label === "Fn" ? "Home" : "Street value"]),
    ),
  );
  const index = await readResource(pod.fetch, `${root}settings/privateTypeIndex.ttl`);
  expect(registrationsFrom(index.dataset)).toEqual([
    { forClass: type.manualForm, container: `${root}personal/` },
  ]);
  const writes = fetch.mock.calls.filter(([, init]) => init?.method === "PUT").length;
  await registerManualType(session, type.manualForm as string, `${root}personal/`);
  expect(fetch.mock.calls.filter(([, init]) => init?.method === "PUT")).toHaveLength(writes);
  await expect(createManualItem(session, type, url, template, fields, {})).rejects.toThrow(
    "Couldn't save",
  );
  const discovered = await discoverDomainItems("personal", {
    fetch: pod.fetch,
    storage: root,
    webId,
    typeIndex: registrationsFrom(index.dataset),
  });
  expect(discovered.items.find((item) => item.url === url)?.title).toBe("Home");
  expect(fetch).toHaveBeenCalledWith(
    url,
    expect.objectContaining({ headers: { "content-type": "text/turtle", "if-none-match": "*" } }),
  );
});
it("bootstraps a private index through preferences and preserves unrelated profile values", async () => {
  const pod = createDemoPod({
    root,
    seed: [
      {
        path: "profile/card",
        contentType: "text/turtle",
        body: '<#me> <http://xmlns.com/foaf/0.1/name> "Alice".',
      },
    ],
  });
  const session = { storageUrl: root, webId, fetch: pod.fetch };
  await registerManualType(session, types[0]?.manualForm as string, `${root}personal/`);
  expect(await (await pod.fetch(`${root}profile/card`)).text()).toContain("Alice");
  expect(await (await pod.fetch(`${root}settings/prefs.ttl`)).text()).toContain("privateTypeIndex");
  const profile = await readResource(pod.fetch, `${root}profile/card`);
  expect(
    [...profile.dataset].some((quad) => quad.predicate.value.endsWith("preferencesFile")),
  ).toBe(true);
  await registerManualType(session, types[1]?.manualForm as string, `${root}notes/`);
  expect(
    registrationsFrom(
      (await readResource(pod.fetch, `${root}settings/privateTypeIndex.ttl`)).dataset,
    ),
  ).toHaveLength(2);
});
it("retries an index conflict by reading the new ETag and refuses foreign index links", async () => {
  const indexUrl = `${root}settings/privateTypeIndex.ttl`;
  const pod = createDemoPod({
    root,
    seed: [
      {
        path: "profile/card",
        contentType: "text/turtle",
        body: `<#me> <${SOLID}privateTypeIndex> <${indexUrl}>.`,
      },
    ],
  });
  let conflict = true;
  const fetch: typeof globalThis.fetch = async (input, init) => {
    if (String(input) === indexUrl && init?.method === "PUT" && conflict) {
      conflict = false;
      await pod.fetch(indexUrl, {
        method: "PUT",
        headers: { "content-type": "text/turtle" },
        body: '<#other> <https://schema.org/name> "Keep this".',
      });
      return new Response(null, { status: 412 });
    }
    return pod.fetch(input, init);
  };
  await registerManualType(
    { storageUrl: root, webId, fetch },
    types[0]?.manualForm as string,
    `${root}personal/`,
  );
  expect(await (await pod.fetch(indexUrl)).text()).toContain("Keep this");
  await pod.fetch(`${root}profile/card`, {
    method: "PUT",
    headers: { "content-type": "text/turtle" },
    body: `<#me> <${SOLID}privateTypeIndex> <https://foreign.example/private.ttl>.`,
  });
  const guarded = vi.fn(pod.fetch);
  await expect(
    registerManualType(
      { storageUrl: root, webId, fetch: guarded },
      types[0]?.manualForm as string,
      `${root}personal/`,
    ),
  ).rejects.toThrow();
  expect(guarded.mock.calls.some(([input]) => String(input).includes("foreign.example"))).toBe(
    false,
  );
});
it("rejects invalid manual types/identifiers and never treats unreadable indexes as missing", async () => {
  const type = types[0] as (typeof types)[number];
  expect(() =>
    manualUrl(root, { ...type, manualForm: undefined } as never, "Name", "id"),
  ).toThrow();
  expect(() => manualUrl(root, type, "Name", "../oops")).toThrow();
  expect(manualUrl(root, type, "💡", "id")).toContain(`${type.id}-id.ttl`);
  const fetch = vi.fn<typeof globalThis.fetch>(async (input) =>
    String(input).endsWith("profile/card")
      ? new Response(`<#me> <${SOLID}privateTypeIndex> <${root}settings/privateTypeIndex.ttl>.`, {
          headers: { "content-type": "text/turtle" },
        })
      : new Response(null, { status: 403 }),
  );
  await expect(
    registerManualType(
      { storageUrl: root, webId, fetch },
      type.manualForm as string,
      `${root}personal/`,
    ),
  ).rejects.toThrow();
  expect(fetch.mock.calls.every(([, init]) => init?.method !== "PUT")).toBe(true);
});

it("uses a credential-free external WebID profile with a private index inside storage", async () => {
  const externalWebId = "https://identity.example/card#me";
  const prefs = `${root}settings/external-prefs.ttl`;
  const index = `${root}settings/external-index.ttl`;
  const pod = createDemoPod({
    root,
    seed: [
      {
        path: "settings/external-prefs.ttl",
        contentType: "text/turtle",
        body: `<${externalWebId}> <${SOLID}privateTypeIndex> <${index}>.`,
      },
    ],
  });
  const fetch = vi.fn(pod.fetch);
  const publicFetch = vi.fn<typeof globalThis.fetch>(
    async () =>
      new Response(`<#me> <http://www.w3.org/ns/pim/space#preferencesFile> <${prefs}>.`, {
        headers: { "content-type": "text/turtle" },
      }),
  );
  await registerManualType(
    { storageUrl: root, webId: externalWebId, fetch, publicFetch },
    types[0]?.manualForm as string,
    `${root}personal/`,
  );
  expect(publicFetch).toHaveBeenCalledExactlyOnceWith(
    "https://identity.example/card",
    expect.objectContaining({ credentials: "omit", redirect: "error" }),
  );
  expect(fetch.mock.calls.every(([input]) => String(input).startsWith(root))).toBe(true);
  expect(registrationsFrom((await readResource(pod.fetch, index)).dataset)).toHaveLength(1);
  publicFetch.mockResolvedValueOnce(
    new Response(
      "<#me> <http://www.w3.org/ns/pim/space#preferencesFile> <https://evil.example/prefs>.",
      { headers: { "content-type": "text/turtle" } },
    ),
  );
  fetch.mockClear();
  await expect(
    registerManualType(
      { storageUrl: root, webId: externalWebId, fetch, publicFetch },
      types[0]?.manualForm as string,
      `${root}personal/`,
    ),
  ).rejects.toThrow();
  expect(fetch).not.toHaveBeenCalled();
});

it("protects new private settings before population under a publicly readable parent", async () => {
  const { readWacPolicy } = await import("../src/apps/home/lib/permissions/walk");
  const { RdfFetchError } = await import("@jeswr/fetch-rdf");
  const pod = createDemoPod({
    root,
    seed: [
      {
        path: "profile/card",
        contentType: "text/turtle",
        body: '<#me> <http://xmlns.com/foaf/0.1/name> "Alice".',
      },
    ],
  });
  const anonymous: typeof globalThis.fetch = async (input) => {
    const target = String(input);
    try {
      const read = await readResource(pod.fetch, `${target}.acl`);
      const policy = readWacPolicy(read.dataset, target, `${target}.acl`);
      const publicRead = policy.grants.some(
        (grant) =>
          grant.modes.has("read") &&
          grant.who.some((clause) => clause.some((subject) => subject.kind === "public")),
      );
      return publicRead ? pod.fetch(input) : new Response(null, { status: 403 });
    } catch (error) {
      if (!(error instanceof RdfFetchError && error.status === 404)) throw error;
      return pod.fetch(input); // parent defaults are public
    }
  };
  const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
    const target = String(input);
    if (init?.method === "PUT" && /settings\/.*\.ttl$/.test(target))
      expect((await anonymous(target)).status).toBe(403);
    if (init?.method === "PUT" && target.endsWith(".acl"))
      expect(new Headers(init.headers).get("if-none-match")).toBe("*");
    return pod.fetch(input, init);
  });
  await registerManualType(
    { storageUrl: root, webId, fetch },
    types[0]?.manualForm as string,
    `${root}personal/`,
  );
  for (const target of [`${root}settings/privateTypeIndex.ttl`, `${root}settings/prefs.ttl`]) {
    expect((await pod.fetch(target)).status).toBe(200);
    expect((await anonymous(target)).status).toBe(403);
  }
  expect((await anonymous(`${root}profile/card`)).status).toBe(200);
});

it.each([
  "denied",
  "unverified",
  "public-existing",
])("stops private bootstrap without linking when ACL protection is %s", async (failure) => {
  const index = `${root}settings/privateTypeIndex.ttl`;
  const pod = createDemoPod({
    root,
    seed: [
      {
        path: "profile/card",
        contentType: "text/turtle",
        body: '<#me> <http://xmlns.com/foaf/0.1/name> "Alice".',
      },
    ],
  });
  if (failure === "public-existing")
    await pod.fetch(`${index}.acl`, {
      method: "PUT",
      headers: { "content-type": "text/turtle" },
      body: `@prefix acl: <http://www.w3.org/ns/auth/acl#>. <#public> a acl:Authorization; acl:accessTo <${index}>; acl:agentClass <http://xmlns.com/foaf/0.1/Agent>; acl:mode acl:Read.`,
    });
  const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
    if (String(input).endsWith(".acl") && init?.method === "PUT")
      return new Response(null, { status: failure === "denied" ? 403 : 201 });
    return pod.fetch(input, init);
  });
  await expect(
    registerManualType(
      { storageUrl: root, webId, fetch },
      types[0]?.manualForm as string,
      `${root}personal/`,
    ),
  ).rejects.toThrow();
  expect(pod.has(index)).toBe(false);
  expect(pod.has(`${root}settings/prefs.ttl`)).toBe(false);
  expect(await (await pod.fetch(`${root}profile/card`)).text()).not.toContain("preferencesFile");
});

it("never writes an ACL for settings that already exist", async () => {
  const index = `${root}settings/privateTypeIndex.ttl`;
  const pod = createDemoPod({
    root,
    seed: [
      {
        path: "profile/card",
        contentType: "text/turtle",
        body: `<#me> <${SOLID}privateTypeIndex> <${index}>.`,
      },
      {
        path: "settings/privateTypeIndex.ttl",
        contentType: "text/turtle",
        body: `<> a <${SOLID}TypeIndex>.`,
      },
    ],
  });
  const fetch = vi.fn(pod.fetch);
  await registerManualType(
    { storageUrl: root, webId, fetch },
    types[0]?.manualForm as string,
    `${root}personal/`,
  );
  expect(registrationsFrom((await readResource(pod.fetch, index)).dataset)).toHaveLength(1);
  expect(fetch.mock.calls.some(([input]) => String(input).endsWith(".acl"))).toBe(false);
});

it("fails closed when a missing document's ACL location can't be established", async () => {
  const pod = createDemoPod({
    root,
    seed: [
      {
        path: "profile/card",
        contentType: "text/turtle",
        body: '<#me> <http://xmlns.com/foaf/0.1/name> "Alice".',
      },
    ],
  });
  // The storage root advertises an ACL that does not follow the `.acl` suffix convention, and the
  // missing document's 404 names no ACL (the demo pod now links one, as some servers do not).
  const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
    const response = await pod.fetch(input, init);
    if (response.status === 404) {
      const headers = new Headers(response.headers);
      headers.delete("link");
      return new Response(response.body, { status: 404, headers });
    }
    if (String(input) !== root) return response;
    const headers = new Headers(response.headers);
    headers.set("link", `<${root}acl-store/root>; rel="acl"`);
    return new Response(response.body, { status: response.status, headers });
  });
  await expect(
    registerManualType(
      { storageUrl: root, webId, fetch },
      types[0]?.manualForm as string,
      `${root}personal/`,
    ),
  ).rejects.toThrow("Couldn't find where to protect your settings.");
  expect(fetch.mock.calls.some(([, init]) => init?.method === "PUT")).toBe(false);
});

it.each([
  "public",
  "elsewhere",
])("removes a new private document and links nothing when the server reports %s access after writing", async (kind) => {
  const index = `${root}settings/privateTypeIndex.ttl`;
  const pod = createDemoPod({
    root,
    seed: [
      {
        path: "profile/card",
        contentType: "text/turtle",
        body: '<#me> <http://xmlns.com/foaf/0.1/name> "Alice".',
      },
    ],
  });
  const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
    const response = await pod.fetch(input, init);
    if (String(input) !== index || init?.method !== "HEAD" || !response.ok) return response;
    const headers = new Headers(response.headers);
    if (kind === "public") headers.set("wac-allow", 'user="read write control",public="read"');
    else headers.set("link", `<${root}other.acl>; rel="acl"`);
    return new Response(null, { status: response.status, headers });
  });
  await expect(
    registerManualType(
      { storageUrl: root, webId, fetch },
      types[0]?.manualForm as string,
      `${root}personal/`,
    ),
  ).rejects.toThrow("Couldn't verify private access to your settings.");
  expect(pod.has(index)).toBe(false);
  expect(pod.has(`${root}settings/prefs.ttl`)).toBe(false);
  expect(await (await pod.fetch(`${root}profile/card`)).text()).not.toContain("preferencesFile");
});

it("keeps an external profile out of authenticated I/O and explains when it links no settings", async () => {
  const externalWebId = "https://identity.example/card#me";
  const pod = createDemoPod({ root });
  const fetch = vi.fn(pod.fetch);
  const publicFetch = vi.fn<typeof globalThis.fetch>(
    async () =>
      new Response('<#me> <http://xmlns.com/foaf/0.1/name> "Alice".', {
        headers: { "content-type": "text/turtle" },
      }),
  );
  await expect(
    registerManualType(
      { storageUrl: root, webId: externalWebId, fetch, publicFetch },
      types[0]?.manualForm as string,
      `${root}personal/`,
    ),
  ).rejects.toThrow("Skip registration to keep the item.");
  expect(fetch).not.toHaveBeenCalled();
  // A preferences file that points its index at another host is refused before any write.
  publicFetch.mockResolvedValueOnce(
    new Response(
      `<#me> <http://www.w3.org/ns/pim/space#preferencesFile> <${root}settings/p.ttl>.`,
      { headers: { "content-type": "text/turtle" } },
    ),
  );
  await pod.fetch(`${root}settings/p.ttl`, {
    method: "PUT",
    headers: { "content-type": "text/turtle" },
    body: `<${externalWebId}> <${SOLID}privateTypeIndex> <https://elsewhere.example/index>.`,
  });
  fetch.mockClear();
  await expect(
    registerManualType(
      { storageUrl: root, webId: externalWebId, fetch, publicFetch },
      types[0]?.manualForm as string,
      `${root}personal/`,
    ),
  ).rejects.toThrow("Skip registration to keep the item.");
  expect(fetch.mock.calls.every(([, init]) => init?.method !== "PUT")).toBe(true);
});

it.each([
  ["access control resources", "set up private access"],
  ["an unreadable existing ACL", "verify private access"],
])("fails closed before writing private settings with %s", async (kind, message) => {
  const index = `${root}settings/privateTypeIndex.ttl`;
  const pod = createDemoPod({
    root,
    seed: [
      {
        path: "profile/card",
        contentType: "text/turtle",
        body: '<#me> <http://xmlns.com/foaf/0.1/name> "Alice".',
      },
    ],
  });
  if (kind === "an unreadable existing ACL")
    await pod.fetch(`${index}.acl`, {
      method: "PUT",
      headers: { "content-type": "text/turtle" },
      body: `@prefix acl: <http://www.w3.org/ns/auth/acl#>. <#owner> a acl:Authorization; acl:accessTo <${index}>; acl:agent <${webId}>; acl:mode acl:Read, acl:Write, acl:Control; acl:unknownCondition <#x>.`,
    });
  const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
    const response = await pod.fetch(input, init);
    if (kind !== "access control resources" || String(input) !== index) return response;
    const headers = new Headers(response.headers);
    headers.set("link", `<${index}.acr>; rel="http://www.w3.org/ns/solid/acp#accessControl"`);
    return new Response(null, { status: response.status, headers });
  });
  await expect(
    registerManualType(
      { storageUrl: root, webId, fetch },
      types[0]?.manualForm as string,
      `${root}personal/`,
    ),
  ).rejects.toThrow(message);
  expect(pod.has(index)).toBe(false);
  expect(
    fetch.mock.calls.some(([input, init]) => init?.method === "PUT" && String(input) === index),
  ).toBe(false);
});

describe("empty-document fallback when a server refuses an ACL for a missing resource", () => {
  const index = `${root}settings/privateTypeIndex.ttl`;
  const prefs = `${root}settings/prefs.ttl`;
  function refusingPod(
    refuse: (target: string, pod: ReturnType<typeof createDemoPod>) => number | undefined,
  ) {
    const pod = createDemoPod({
      root,
      seed: [
        {
          path: "profile/card",
          contentType: "text/turtle",
          body: '<#me> <http://xmlns.com/foaf/0.1/name> "Alice".',
        },
      ],
    });
    const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
      const target = String(input);
      if (init?.method === "PUT" && target.endsWith(".acl")) {
        const status = refuse(target, pod);
        if (status) return new Response(null, { status });
      }
      return pod.fetch(input, init);
    });
    return { pod, fetch };
  }
  const register = (fetch: typeof globalThis.fetch) =>
    registerManualType(
      { storageUrl: root, webId, fetch },
      types[0]?.manualForm as string,
      `${root}personal/`,
    );
  const writes = (fetch: ReturnType<typeof vi.fn<typeof globalThis.fetch>>, target: string) =>
    fetch.mock.calls
      .filter(
        ([input, init]) =>
          String(input) === target && ["PUT", "DELETE"].includes(init?.method ?? ""),
      )
      .map(([, init]) => ({
        method: init?.method,
        headers: Object.fromEntries(new Headers(init?.headers)),
        body: init?.body,
      }));

  it.each([
    404, 405, 409,
  ])("creates the document empty, protects it, then writes content with If-Match after a %i", async (status) => {
    // Like servers that need the subject resource first: refuse while it is missing.
    const { pod, fetch } = refusingPod((target, pod) =>
      pod.has(target.slice(0, -4)) ? undefined : status,
    );
    await register(fetch);
    for (const target of [index, prefs]) {
      const [empty, content, ...rest] = writes(fetch, target);
      expect(rest).toEqual([]);
      expect(empty).toMatchObject({ method: "PUT", body: "", headers: { "if-none-match": "*" } });
      expect(content?.headers["if-match"]).toBeTruthy();
      expect(content?.headers["if-none-match"]).toBeUndefined();
      // The ACL was installed between the empty create and the content write.
      const order = fetch.mock.calls.map(
        ([input, init]) => `${init?.method ?? "GET"} ${String(input)}`,
      );
      const aclWrite = order.lastIndexOf(`PUT ${target}.acl`);
      expect(aclWrite).toBeGreaterThan(order.indexOf(`PUT ${target}`));
      expect(aclWrite).toBeLessThan(order.lastIndexOf(`PUT ${target}`));
      expect(await (await pod.fetch(`${target}.acl`)).text()).toContain(webId);
    }
    expect(registrationsFrom((await readResource(pod.fetch, index)).dataset)).toHaveLength(1);
    expect(await (await pod.fetch(`${root}profile/card`)).text()).toContain("preferencesFile");
  });

  it("deletes the empty document and links nothing when the fallback ACL also fails", async () => {
    const { pod, fetch } = refusingPod(() => 409);
    await expect(register(fetch)).rejects.toThrow("Couldn't protect your settings.");
    const [empty, removal, ...rest] = writes(fetch, index);
    expect(rest).toEqual([]);
    expect(empty).toMatchObject({ method: "PUT", body: "" });
    expect(removal?.method).toBe("DELETE");
    expect(removal?.headers["if-match"]).toBeTruthy();
    expect(pod.has(index)).toBe(false);
    expect(pod.has(prefs)).toBe(false);
    expect(await (await pod.fetch(`${root}profile/card`)).text()).not.toContain("preferencesFile");
  });

  it("stops without touching a concurrent creator's document", async () => {
    const other = `<> a <${SOLID}TypeIndex>; <https://schema.org/name> "Another app".`;
    const { pod, fetch } = refusingPod(() => 409);
    fetch.mockImplementation(async (input, init) => {
      const target = String(input);
      if (init?.method === "PUT" && target.endsWith(".acl"))
        return new Response(null, { status: 409 });
      // Another writer creates the index just before the empty-document create.
      if (init?.method === "PUT" && target === index && !pod.has(index))
        await pod.fetch(index, {
          method: "PUT",
          headers: { "content-type": "text/turtle" },
          body: other,
        });
      return pod.fetch(input, init);
    });
    await expect(register(fetch)).rejects.toThrow("Your settings changed while Home set them up.");
    expect(writes(fetch, index)).toHaveLength(1);
    expect(await (await pod.fetch(index)).text()).toBe(other);
    expect(pod.has(prefs)).toBe(false);
    expect(await (await pod.fetch(`${root}profile/card`)).text()).not.toContain("preferencesFile");
  });

  it("removes the empty placeholder when its content write fails", async () => {
    const { pod, fetch } = refusingPod((target, pod) =>
      pod.has(target.slice(0, -4)) ? undefined : 409,
    );
    const base = fetch.getMockImplementation() as typeof globalThis.fetch;
    fetch.mockImplementation(async (input, init) =>
      init?.method === "PUT" && String(input) === index && new Headers(init.headers).has("if-match")
        ? new Response(null, { status: 500 })
        : base(input, init),
    );
    await expect(register(fetch)).rejects.toThrow("Couldn't finish saving.");
    expect(pod.has(index)).toBe(false);
    expect(pod.has(prefs)).toBe(false);
  });
});

// AUTHORED-BY Claude Opus 5.5 — finding 9
describe("manual items never land in a public folder", () => {
  const address = () => types.find((type) => type.id === "address") as (typeof types)[number];
  const makePod = () =>
    createDemoPod({
      root,
      seed: [
        {
          path: "profile/card",
          contentType: "text/turtle",
          body: `<#me> <${SOLID}privateTypeIndex> <${root}settings/privateTypeIndex.ttl>.`,
        },
        { path: "personal/old.ttl", contentType: "text/turtle", body: "<#x> <#y> <#z>." },
      ],
    });
  /** The pod reports public read on `publicUrl` (and, optionally, anything under it). */
  const publicOn = (pod: ReturnType<typeof makePod>, test: (url: string) => boolean) =>
    vi.fn<typeof globalThis.fetch>(async (input, init) => {
      const response = await pod.fetch(input, init);
      if (!test(String(input))) return response;
      const headers = new Headers(response.headers);
      headers.set("wac-allow", 'user="read write append control",public="read"');
      return new Response(response.body, { status: response.status, headers });
    });

  it("refuses before writing when the target folder reports public read", async () => {
    const pod = makePod();
    const fetch = publicOn(pod, (url) => url === `${root}personal/`);
    const url = manualUrl(root, address(), "Home", "pub123");
    const template = await loadTemplate(address().manualForm as string, url, fetchTemplate);
    const fields = autoFormFor(template, `${url}#it`);
    await expect(
      createManualItem({ storageUrl: root, webId, fetch }, address(), url, template, fields, {}),
    ).rejects.toThrow("Anyone with the link can see this folder");
    expect(fetch.mock.calls.some(([, init]) => init?.method === "PUT")).toBe(false);
    expect(pod.has(url)).toBe(false);
  });

  it("checks the nearest existing folder when the target folder doesn't exist yet", async () => {
    const pod = createDemoPod({ root, seed: [] });
    const fetch = publicOn(pod, (url) => url === root);
    const url = manualUrl(root, address(), "Home", "pub456");
    const template = await loadTemplate(address().manualForm as string, url, fetchTemplate);
    await expect(
      createManualItem(
        { storageUrl: root, webId, fetch },
        address(),
        url,
        template,
        autoFormFor(template, `${url}#it`),
        {},
      ),
    ).rejects.toThrow("Make the folder private");
    expect(pod.has(url)).toBe(false);
  });

  it("removes an item the server reports public after writing it", async () => {
    const pod = makePod();
    const url = manualUrl(root, address(), "Home", "pub789");
    const fetch = publicOn(pod, (target) => target === url);
    const template = await loadTemplate(address().manualForm as string, url, fetchTemplate);
    await expect(
      createManualItem(
        { storageUrl: root, webId, fetch },
        address(),
        url,
        template,
        autoFormFor(template, `${url}#it`),
        {},
      ),
    ).rejects.toThrow("Anyone with the link can see this folder");
    expect(pod.has(url)).toBe(false);
    expect(fetch.mock.calls.some(([, init]) => init?.method === "DELETE")).toBe(true);
  });

  // AUTHORED-BY Claude Opus 5.5 — fix round 3 (finding 6)
  const create = async (fetch: typeof globalThis.fetch, url: string) => {
    const template = await loadTemplate(address().manualForm as string, url, fetchTemplate);
    return createManualItem(
      { storageUrl: root, webId, fetch },
      address(),
      url,
      template,
      autoFormFor(template, `${url}#it`),
      {},
    );
  };

  it("says a public item may still be visible when its clean-up DELETE fails", async () => {
    const pod = makePod();
    const url = manualUrl(root, address(), "Home", "pub999");
    const second = manualUrl(root, address(), "Home", "pub998");
    const reporting = publicOn(pod, (target) => target === url || target === second);
    const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) =>
      init?.method === "DELETE" ? new Response(null, { status: 403 }) : reporting(input, init),
    );
    await expect(create(fetch, url)).rejects.toThrow(
      "This item may still be visible to anyone; make the folder private.",
    );
    expect(fetch.mock.calls.some(([, init]) => init?.method === "DELETE")).toBe(true);
    // A network failure on the clean-up is reported the same way.
    const offline = vi.fn<typeof globalThis.fetch>(async (input, init) => {
      if (init?.method === "DELETE") throw new TypeError("offline");
      return reporting(input, init);
    });
    await expect(create(offline, second)).rejects.toThrow(
      "This item may still be visible to anyone",
    );
  });

  it("removes an item whose access can't be checked after writing it", async () => {
    const pod = makePod();
    const url = manualUrl(root, address(), "Home", "head500");
    const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) =>
      init?.method === "HEAD" && String(input) === url
        ? new Response(null, { status: 500 })
        : pod.fetch(input, init),
    );
    await expect(create(fetch, url)).rejects.toThrow("Couldn't check who can see this item");
    expect(pod.has(url)).toBe(false);
  });
  // AUTHORED-BY Claude Opus 5.5 — fix round 4 (findings 2, 7)
  it.each([
    ["a dropped connection", new TypeError("Failed to fetch")],
    ["a redirect under redirect: error", new TypeError("unexpected redirect")],
  ])("removes an item whose access check rejects with %s", async (_, failure) => {
    const pod = makePod();
    const url = manualUrl(root, address(), "Home", "headthrow");
    const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
      if (init?.method === "HEAD" && String(input) === url) throw failure;
      return pod.fetch(input, init);
    });
    await expect(create(fetch, url)).rejects.toThrow("Couldn't check who can see this item");
    expect(fetch.mock.calls.some(([, init]) => init?.method === "DELETE")).toBe(true);
    expect(pod.has(url)).toBe(false);
  });

  it("names an unchecked item it couldn't remove without calling the folder public", async () => {
    const pod = makePod();
    const url = manualUrl(root, address(), "Home", "unchecked");
    const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
      if (init?.method === "HEAD" && String(input) === url) throw new TypeError("offline");
      if (init?.method === "DELETE") return new Response(null, { status: 403 });
      return pod.fetch(input, init);
    });
    const error = await create(fetch, url).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ExposedItemError);
    expect(error).toMatchObject({ url, verifiedPublic: false });
    const message = (error as Error).message;
    expect(message).toContain(url);
    expect(message).toContain("Couldn't check who can see");
    expect(message).not.toMatch(/visible to anyone|public/i);
    expect(pod.has(url)).toBe(true);
    // The same failure on a 500 from the check reads the same way.
    const second = manualUrl(root, address(), "Home", "unchecked2");
    const status500 = vi.fn<typeof globalThis.fetch>(async (input, init) => {
      if (init?.method === "HEAD" && String(input) === second)
        return new Response(null, { status: 500 });
      if (init?.method === "DELETE") return new Response(null, { status: 403 });
      return pod.fetch(input, init);
    });
    await expect(create(status500, second)).rejects.toThrow(second);
  });
});

describe("Home registration on a SolidOS profile", () => {
  const prefs = `${root}settings/prefs.ttl`;
  const index = `${root}settings/privateTypeIndex.ttl`;
  const linked = `${root}profile/other`;
  const link = "http://www.w3.org/ns/pim/space#preferencesFile";
  const custom = `${root}settings/other.ttl`;
  const folder = `${root}personal/`;
  const register = (fetch: typeof globalThis.fetch) =>
    registerManualType({ storageUrl: root, webId, fetch }, types[0]?.manualForm as string, folder);
  const seed = (path: string, body: string) => ({ path, contentType: "text/turtle", body });

  it("uses the private link in a linked card and preserves the checkbox and both pointers", async () => {
    const card = `<#me> <http://www.w3.org/2000/01/rdf-schema#seeAlso> <${linked}#me>.`;
    const settings = `<${webId}> <${SOLID}privateTypeIndex> <${custom}#a>, <${custom}>.`;
    const pod = createDemoPod({
      root,
      seed: [
        seed("profile/card", card),
        seed("profile/other", `<${webId}> <${link}> <${prefs}#file>.`),
        seed("settings/prefs.ttl", settings),
        seed(
          "settings/other.ttl",
          `<> a <${SOLID}TypeIndex>, <${SOLID}UnlistedDocument>.
           <#id1798673286181> <${SOLID}forClass> <http://www.w3.org/2006/vcard/ns#AddressBook>;
             <${SOLID}instance> <friends/index.ttl#this>.`,
        ),
      ],
    });
    const before = await readResource(pod.fetch, custom);
    const fetch = vi.fn(pod.fetch);
    await register(fetch);
    const after = await readResource(pod.fetch, custom);
    for (const quad of before.dataset) expect(after.dataset.has(quad)).toBe(true);
    expect(registrationsFrom(after.dataset)).toEqual([
      { forClass: types[0]?.manualForm, container: folder },
    ]);
    expect(
      fetch.mock.calls.filter(([, init]) => init?.method === "PUT").map(([url]) => url),
    ).toEqual([custom]);
    expect(pod.has(index)).toBe(false);
  });

  it.each([
    [
      "the same public and private links",
      `<#me> <${SOLID}publicTypeIndex> <${index}#public>.`,
      "",
      "",
    ],
    ["a public link in preferences", "", `<${webId}> <${SOLID}publicTypeIndex> <${index}>.`, ""],
    ["a listed document", "", "", `<> a <${SOLID}ListedDocument>.`],
    ["two private links", `<#me> <${SOLID}privateTypeIndex> <${custom}>.`, "", ""],
    ["public access", "", "", ""],
  ])("does not add a private item with %s", async (reason, card, settings, body) => {
    const pod = createDemoPod({
      root,
      seed: [
        seed("profile/card", `<#me> <${link}> <${prefs}>. ${card}`),
        seed("settings/prefs.ttl", `<${webId}> <${SOLID}privateTypeIndex> <${index}>. ${settings}`),
        seed("settings/privateTypeIndex.ttl", `<> a <${SOLID}TypeIndex>. ${body}`),
        seed("settings/other.ttl", ""),
      ],
    });
    const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
      const response = await pod.fetch(input, init);
      if (reason === "public access" && String(input) === index)
        response.headers.set("wac-allow", 'user="read write control", public="read"');
      return response;
    });
    await expect(register(fetch)).rejects.toThrow();
    expect(fetch.mock.calls.filter(([, init]) => init?.method === "PUT")).toEqual([]);
  });

  it("reuses a surviving preferences file after the profile link went missing", async () => {
    const pod = createDemoPod({
      root,
      seed: [
        seed("profile/card", '<#me> <https://schema.org/name> "Alice".'),
        seed("settings/prefs.ttl", `<${webId}> <${SOLID}privateTypeIndex> <${custom}#me>.`),
        seed("settings/other.ttl", `<> a <${SOLID}TypeIndex>.`),
      ],
    });
    const fetch = vi.fn(pod.fetch);
    await register(fetch);
    expect(pod.has(index)).toBe(false);
    expect(registrationsFrom((await readResource(pod.fetch, custom)).dataset)).toHaveLength(1);
    expect(await (await pod.fetch(`${root}profile/card`)).text()).toContain("preferencesFile");
    expect(
      fetch.mock.calls.filter(([, init]) => init?.method === "PUT").map(([url]) => url),
    ).toEqual([custom, `${root}profile/card`]);
  });

  it.each([
    ["public fallback index", `<${SOLID}publicTypeIndex> <${index}>`, ""],
    ["public fallback preferences", `<${SOLID}publicTypeIndex> <${prefs}>`, ""],
    [
      "public link in surviving preferences",
      "",
      `<${webId}> <${SOLID}publicTypeIndex> <${custom}>; <${SOLID}privateTypeIndex> <${custom}>.`,
    ],
    ["two preferences documents", `<${link}> <${prefs}>, <${custom}>`, ""],
    ["settings used twice", `<${link}> <${prefs}>; <${SOLID}privateTypeIndex> <${prefs}>`, ""],
    ["index in a linked card", `<http://www.w3.org/2000/01/rdf-schema#seeAlso> <${index}>`, ""],
    ["linked settings", `<http://www.w3.org/2000/01/rdf-schema#seeAlso> <${prefs}>`, ""],
    ["auxiliary file", `<${link}> <${prefs}.acl>`, ""],
    ["query", `<${SOLID}privateTypeIndex> <${index}?view>`, ""],
  ])("refuses %s before writing", async (_what, link, contents) => {
    const pod = createDemoPod({
      root,
      seed: [
        seed("profile/card", link ? `<#me> ${link}.` : ""),
        seed("settings/prefs.ttl", contents),
        seed("settings/privateTypeIndex.ttl", ""),
      ],
    });
    const fetch = vi.fn(pod.fetch);
    await expect(register(fetch)).rejects.toThrow();
    expect(fetch.mock.calls.some(([, init]) => init?.method === "PUT")).toBe(false);
    expect(fetch.mock.calls.some(([input]) => String(input).endsWith(".acl"))).toBe(false);
  });

  it("does not create a second index if the surviving file is unreadable", async () => {
    const pod = createDemoPod({ root, seed: [seed("profile/card", "")] });
    const fetch = vi.fn<typeof globalThis.fetch>((input, init) =>
      String(input) === prefs
        ? Promise.resolve(new Response(null, { status: 403 }))
        : pod.fetch(input, init),
    );
    await expect(register(fetch)).rejects.toThrow();
    expect(fetch.mock.calls.some(([, init]) => init?.method === "PUT")).toBe(false);
  });

  it.each([
    "weak version",
    "named graph",
    "public preferences",
  ])("keeps the existing %s intact", async (kind) => {
    const pod = createDemoPod({
      root,
      seed: [
        seed("profile/card", `<#me> <${link}> <${prefs}>.`),
        seed("settings/prefs.ttl", `<${webId}> <${SOLID}privateTypeIndex> <${index}>.`),
        seed("settings/privateTypeIndex.ttl", ""),
      ],
    });
    const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
      const response = await pod.fetch(input, init);
      if (String(input) === index && kind === "weak version")
        response.headers.set("etag", 'W/"old"');
      if (String(input) === index && kind === "named graph")
        return new Response('<#g> { <#e> <https://schema.org/name> "Keep". }', {
          headers: { "content-type": "application/trig", etag: '"existing"' },
        });
      if (String(input) === prefs && kind === "public preferences")
        response.headers.set("wac-allow", 'public="read"');
      return response;
    });
    await expect(register(fetch)).rejects.toThrow();
    expect(fetch.mock.calls.some(([, init]) => init?.method === "PUT")).toBe(false);
  });

  it("retains other terms even on the two predicates receiving new links", async () => {
    const pod = createDemoPod({
      root,
      seed: [
        seed("profile/card", `<#me> <${link}> "a note".`),
        seed(
          "settings/prefs.ttl",
          `<${webId}> <${SOLID}privateTypeIndex> [ <https://schema.org/name> "other" ].`,
        ),
      ],
    });
    await register(pod.fetch);
    const existing = (await readResource(pod.fetch, `${root}profile/card`)).dataset;
    expect([...existing].some(({ object }) => object.value === "a note")).toBe(true);
    const settings = (await readResource(pod.fetch, prefs)).dataset;
    expect([...settings].some(({ object }) => object.termType === "BlankNode")).toBe(true);
    expect([...settings].some(({ object }) => object.value === index)).toBe(true);
  });

  it.each([
    ["preferences", "privateTypeIndex", custom, false],
    ["preferences", "publicTypeIndex", index, false],
    ["profile", "preferencesFile", prefs, true],
    ["profile", "preferencesFile", custom, false],
    ["profile", "publicTypeIndex", prefs, false],
  ] as const)("respects a concurrent %s link for %s at %s", async (which, name, value, matches) => {
    const path = which === "profile" ? `${root}profile/card` : prefs;
    const pod = createDemoPod({ root, seed: [seed("profile/card", "")] });
    let count = 0;
    const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
      if (String(input) === path && ++count === 2) {
        await pod.fetch(path, {
          method: "PUT",
          headers: { "content-type": "text/turtle" },
          body: `<${webId}> <${name === "preferencesFile" ? link : SOLID + name}> <${value}>.`,
        });
      }
      return pod.fetch(input, init);
    });
    if (matches) await register(fetch);
    else await expect(register(fetch)).rejects.toThrow();
    expect(
      fetch.mock.calls.filter(([url, init]) => url === path && init?.method === "PUT"),
    ).toEqual([]);
  });

  it("keeps the external card public even without a separate profile reader", async () => {
    const pod = createDemoPod({ root });
    const external = vi.fn<typeof globalThis.fetch>(
      async () =>
        new Response(`<#me> <${SOLID}privateTypeIndex> <${index}>.`, {
          headers: { "content-type": "text/turtle" },
        }),
    );
    vi.stubGlobal("fetch", external);
    try {
      await registerManualType(
        { storageUrl: root, webId: "https://identity.example/card#me", fetch: pod.fetch },
        types[0]?.manualForm as string,
        folder,
      );
      expect(external).toHaveBeenCalledExactlyOnceWith(
        "https://identity.example/card",
        expect.objectContaining({ credentials: "omit", redirect: "error" }),
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("adds a private link to existing settings without changing the card", async () => {
    const pod = createDemoPod({
      root,
      seed: [
        seed("profile/card", `<#me> <${link}> <${prefs}>.`),
        seed("settings/prefs.ttl", '<#x> <https://schema.org/name> "Preferences".'),
      ],
    });
    const fetch = vi.fn(pod.fetch);
    await register(fetch);
    expect(await (await pod.fetch(prefs)).text()).toContain("Preferences");
    expect(await (await pod.fetch(prefs)).text()).toContain(index);
    expect(
      fetch.mock.calls.some(
        ([url, init]) => url === `${root}profile/card` && init?.method === "PUT",
      ),
    ).toBe(false);
  });

  it("keeps an already saved item when the profile has conflicting links", async () => {
    const type = types[0] as (typeof types)[number];
    const pod = createDemoPod({
      root,
      seed: [
        seed(
          "profile/card",
          `<#me> <${SOLID}privateTypeIndex> <${index}>; <${SOLID}publicTypeIndex> <${index}>.`,
        ),
      ],
    });
    const session = { storageUrl: root, webId, fetch: pod.fetch };
    const url = manualUrl(root, type, "Home", "safe");
    const template = await loadTemplate(type.manualForm as string, url, fetchTemplate);
    await expect(
      createManualItem(session, { ...type, manualForm: "" }, url, template, [], {}),
    ).rejects.toThrow("can't be added manually");
    await expect(createManualItem(session, type, url, template, [], {})).rejects.toMatchObject({
      url,
    });
    expect(pod.has(url)).toBe(true);
    expect(pod.has(index)).toBe(false);
  });

  it("does not register an exposed item when the server omits versions", async () => {
    const type = types[0] as (typeof types)[number];
    const pod = createDemoPod({ root });
    const url = manualUrl(root, type, "Home", "unchecked");
    const template = await loadTemplate(type.manualForm as string, url, fetchTemplate);
    const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
      const response = await pod.fetch(input, init);
      if (String(input) === url) {
        response.headers.delete("etag");
        response.headers.set("wac-allow", 'public="read"');
      }
      return response;
    });
    await expect(
      createManualItem({ storageUrl: root, webId, fetch }, type, url, template, [], {}),
    ).rejects.toThrow("Anyone with the link");
    expect(pod.has(url)).toBe(false);
    expect(pod.has(index)).toBe(false);
  });
});
