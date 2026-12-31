// AUTHORED-BY GPT-6.3 Astra
import { parseRdf } from "@jeswr/fetch-rdf";
import { SOLID, PIM as SPACE } from "@jeswr/storage-capabilities/vocab";
import { DataFactory, Store } from "n3";
import { describe, expect, it } from "vitest";
import {
  bob,
  fixture,
  manager,
  memoryAccess,
  owner,
  required,
  root,
  selection,
} from "../../test/roles-helpers.js";
import { ACL, ACP, RDF, serialize } from "../rdf.js";
import { readAccessModes, sealDataset } from "../roles/index.js";
import { addWacRule, appendAcp, properties } from "../roles/rdf.js";
import { markSecuring } from "../roles/seal.js";
import { readPolicyEvidence, verifyStorageOwner } from "./index.js";
import { set, turtle } from "./rdf.js";
import { PIM } from "./vocab.js";

const storageRoot = `${root}alice/`;
const folder = `${storageRoot}shared/`;
const file = `${folder}note.ttl`;
const descriptionUrl = `${storageRoot}.well-known/solid`;
const profileUrl = `${storageRoot}profile/card`;
const conventional = `${profileUrl}#me`;
const storageLink = `<${SPACE.Storage}>; rel="type"`;
const advertised = `${storageLink}, <${descriptionUrl}>; rel="${SOLID.storageDescription}"`;

function publicPod(webId: string | null = owner) {
  const description = new Store();
  set(description, storageRoot, `${RDF}type`, SPACE.Storage, true);
  if (webId) set(description, storageRoot, SOLID.owner, webId, true);
  const profile = new Store();
  set(profile, webId ?? conventional, PIM.storage, storageRoot, true);
  const calls: string[] = [];
  const override = new Map<string, Response>();
  const publicFetch: typeof fetch = async (input, init) => {
    const url = String(input);
    calls.push(url);
    expect(init).toMatchObject({ cache: "no-store", redirect: "error", credentials: "omit" });
    expect(new Headers(init?.headers).has("authorization")).toBe(false);
    if (override.has(url)) return required(override.get(url)).clone();
    if (init?.method === "HEAD")
      return new Response(null, { headers: url === storageRoot ? { link: advertised } : {} });
    const graph =
      url === descriptionUrl
        ? description
        : url === (webId ?? conventional).split("#")[0]
          ? profile
          : undefined;
    return graph
      ? new Response(await turtle(graph), { headers: { "content-type": "text/turtle" } })
      : new Response(null, { status: 404 });
  };
  return {
    publicFetch,
    calls,
    override,
    profile,
    description,
    verify: (target = file) => verifyStorageOwner(target, { publicFetch }),
  };
}

describe("public storage owner evidence", () => {
  it("uses the nearest server boundary and the exact external WebID without credentials", async () => {
    const pod = publicPod();
    expect(await pod.verify()).toEqual({ storageRoot, owner });
    expect(pod.calls).toEqual([
      folder,
      storageRoot,
      `${storageRoot}profile/`,
      descriptionUrl,
      "https://alice.example/",
    ]);
  });
  it("accepts a CSS profile only for that same storage even under a private folder", async () => {
    const pod = publicPod(null);
    pod.override.set(folder, new Response(null, { status: 403 }));
    expect(await pod.verify()).toEqual({ storageRoot, owner: conventional });
    set(pod.profile, conventional, PIM.storage, root, true);
    expect(await pod.verify()).toBeUndefined();
  });
  it("allows a missing unadvertised description on a fully visible CSS path", async () => {
    const pod = publicPod(null);
    pod.override.set(storageRoot, new Response(null, { headers: { link: storageLink } }));
    pod.override.set(descriptionUrl, new Response(null, { status: 404 }));
    expect(await pod.verify()).toEqual({ storageRoot, owner: conventional });
  });
  it("does not give a neighbouring pod or hidden storage the account's authority", async () => {
    for (const [url, status] of [
      [folder, 200],
      [`${storageRoot}profile/`, 200],
      [folder, 503],
    ] as const) {
      const pod = publicPod();
      pod.override.set(url, new Response(null, { status, headers: { link: storageLink } }));
      expect(await pod.verify()).toBeUndefined();
      expect(pod.calls).not.toContain("https://alice.example/");
    }
  });
  it("rejects a mismatch, missing document, wrong fragment or literal storage, including CSS fallback", async () => {
    for (const who of [owner, null]) {
      for (const failure of ["mismatch", "missing", "fragment", "literal"]) {
        const pod = publicPod(who);
        set(
          pod.profile,
          who ?? conventional,
          PIM.storage,
          failure === "literal" ? storageRoot : root,
          failure !== "literal",
        );
        if (failure === "fragment")
          set(pod.profile, `${who ?? conventional}2`, PIM.storage, storageRoot, true);
        if (failure === "missing")
          pod.override.set(
            who ? "https://alice.example/" : profileUrl,
            new Response(null, { status: 404 }),
          );
        expect(await pod.verify(), failure).toBeUndefined();
      }
    }
  });
  it("rejects missing, malformed, ambiguous and wrong-subject owner declarations without fallback", async () => {
    for (const failure of ["missing", "literal", "multiple", "neighbour", "wrong type", "down"]) {
      const pod = publicPod();
      if (failure === "missing" || failure === "down")
        pod.override.set(
          descriptionUrl,
          new Response(null, { status: failure === "missing" ? 404 : 503 }),
        );
      if (failure === "literal") set(pod.description, storageRoot, SOLID.owner, owner);
      if (failure === "multiple")
        properties(DataFactory.namedNode(storageRoot), pod.description)
          .values(SOLID.owner)
          .add(bob);
      if (failure === "neighbour") set(pod.description, root, SOLID.owner, bob, true);
      if (failure === "wrong type") set(pod.description, storageRoot, `${RDF}type`, undefined);
      expect(await pod.verify(), failure).toBeUndefined();
      expect(pod.calls).not.toContain(profileUrl);
    }
  });
  it("rejects an unsafe profile before following it", async () => {
    for (const name of [
      "https://127.0.0.1/#me",
      "https://www.w3.org/ns/solid/acp#PublicAgent",
      "https://alice.example/other/../card#me",
    ]) {
      const pod = publicPod(name);
      expect(await pod.verify()).toBeUndefined();
      expect(pod.calls.at(-1)).toBe(descriptionUrl);
    }
  });
  it("ignores no conflicting, anchored or foreign storage descriptions", async () => {
    for (const link of [
      `${advertised}, <other>; rel="${SOLID.storageDescription}"`,
      `${advertised}; anchor="/"`,
      advertised.replace(descriptionUrl, `${root}bob/.well-known/solid`),
      `${advertised}; rel="type"`,
    ]) {
      const pod = publicPod();
      pod.override.set(storageRoot, new Response(null, { headers: { link } }));
      expect(await pod.verify()).toBeUndefined();
      expect(pod.calls).not.toContain(descriptionUrl);
    }
  });
  it("refuses substitutions, redirects, partial or oversized responses and propagates abort", async () => {
    for (const response of [
      new Response(null, { status: 302 }),
      new Response(null, { headers: { location: root } }),
      Object.defineProperty(new Response(null), "url", { value: root }),
      Object.defineProperty(new Response(null), "redirected", { value: true }),
      new Response(null, { status: 206 }),
      new Response(null),
      new Response(" ".repeat(300000), { headers: { "content-type": "text/turtle" } }),
    ]) {
      const pod = publicPod();
      const answer = await verifyStorageOwner(file, {
        publicFetch: (input, init) =>
          String(input) === descriptionUrl
            ? Promise.resolve(response)
            : pod.publicFetch(input, init),
      });
      expect(answer).toBeUndefined();
    }
    const pod = publicPod();
    await expect(
      verifyStorageOwner(file, { publicFetch: pod.publicFetch, signal: AbortSignal.abort() }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(pod.calls).toEqual([]);
  });
  it("rejects aliases, insecure targets and folder addresses before fetching", async () => {
    const pod = publicPod();
    for (const address of [
      folder,
      `${file}?`,
      `${file}#it`,
      `${file}%2f`,
      file.replace("https:", "http:"),
      file.replace("shared/", "../"),
      file.replace("//", "//user@"),
    ])
      expect(await pod.verify(address)).toBeUndefined();
    expect(pod.calls).toEqual([]);
  });
  it("does not infer the owner from a truncated but parseable description or profile", async () => {
    for (const url of [descriptionUrl, "https://alice.example/"]) {
      const pod = publicPod();
      const text = await turtle(url === descriptionUrl ? pod.description : pod.profile);
      const complete = new TextEncoder().encode(text).length;
      function described(length: number) {
        return new Response(text, {
          headers: { "content-type": "text/turtle", "content-length": String(length) },
        });
      }
      pod.override.set(url, described(complete));
      expect(await pod.verify()).toEqual({ storageRoot, owner });
      pod.override.set(url, described(complete + 1));
      expect(await pod.verify()).toBeUndefined();
    }
  });
  it("does not accept a partial storage description served with status 200", async () => {
    const pod = publicPod();
    const response = await pod.publicFetch(descriptionUrl, {
      cache: "no-store",
      redirect: "error",
      credentials: "omit",
    });
    response.headers.set("content-range", "bytes 0-12/512");
    pod.override.set(descriptionUrl, response);
    expect(await pod.verify()).toBeUndefined();
  });
});

async function evidenceFixture(model: "wac" | "acp") {
  const pod = memoryAccess(model);
  const suffix = model === "acp" ? ".acr" : ".acl";
  const urls = [file, folder, storageRoot, root];
  for (const url of urls) {
    pod.attach(
      url,
      await fixture(
        model,
        url,
        url === file ? [manager, selection("editor")] : [manager],
        url !== file,
      ),
    );
    const headers = new Headers(pod.heads.get(url));
    headers.set("etag", '"content"');
    pod.heads.set(url, headers);
  }
  const options = { model, owner, storageRoot, fetch: pod.fetch, acpDialect: "css" as const };
  const read = (url = file) => readPolicyEvidence(url, options);
  const change = async (url: string, modify: (store: Store) => void) => {
    const control = url + suffix;
    const store = await parseRdf(required(pod.docs.get(control)).body, "text/turtle", {
      baseIRI: control,
    });
    modify(store);
    pod.put(control, await serialize(store), '"2"');
  };
  return { ...pod, options, read, suffix, change };
}

describe.each(["wac", "acp"] as const)("%s policy evidence", (model) => {
  it("requires the complete declared bytes of a policy even if the prefix parses", async () => {
    const pod = await evidenceFixture(model);
    const control = file + pod.suffix;
    const text = required(pod.docs.get(control)).body;
    const length = new TextEncoder().encode(text).length;
    for (const size of [length, length + 100, length - 1]) {
      const headers = {
        "content-type": "text/turtle",
        "content-length": String(size),
        etag: '"1"',
      };
      pod.intercept((url) => (url === control ? new Response(text, { headers }) : undefined));
      if (size === length) expect((await pod.read()).control).toBe(control);
      else await expect(pod.read()).rejects.toThrow();
      pod.intercept((url) =>
        url === control
          ? new Response(text, { headers: { ...headers, "content-encoding": "gzip" } })
          : undefined,
      );
      expect((await pod.read()).control).toBe(control);
    }
  });
  it("refuses an incomplete access document even with a strong validator and a valid subset", async () => {
    const pod = await evidenceFixture(model);
    const control = file + pod.suffix;
    const body = required(pod.docs.get(control)).body;
    pod.intercept((url) =>
      url === control
        ? new Response(body, {
            headers: {
              "content-type": "text/turtle",
              "content-range": "bytes 0-511/8000",
              etag: '"1"',
            },
          })
        : undefined,
    );
    await expect(pod.read()).rejects.toThrow();
  });
  it("binds the raw modes, control URL, strong ETags and role version to one read-only walk", async () => {
    const pod = await evidenceFixture(model);
    const evidence = await pod.read();
    const sources = (model === "wac" ? [file] : [file, folder, storageRoot, root]).map(
      (resource) => ({ resource, control: resource + pod.suffix, etag: '"1"' }),
    );
    expect(evidence).toMatchObject({
      url: file,
      etag: '"content"',
      control: file + pod.suffix,
      model,
      policyEtag: '"1"',
      sealed: false,
      securing: false,
      sources,
    });
    expect(evidence.resource).toContainEqual({
      agent: { type: "webid", id: bob },
      modes: ["append", "read", "write"],
    });
    expect(pod.calls).toHaveLength(sources.length * 2);
    expect(
      pod.calls.every(
        ({ init }) =>
          ["HEAD", "GET"].includes(init.method ?? "GET") &&
          init.redirect === "error" &&
          init.cache === "no-store",
      ),
    ).toBe(true);
    expect(evidence).toMatchObject(
      await readAccessModes(file, {
        fetch: pod.fetch,
        model,
        root: model === "acp" ? root : storageRoot,
      }),
    );
  });
  it("distinguishes absent own policy, securing and sealed, never importing a parent's seal", async () => {
    const pod = await evidenceFixture(model);
    await pod.change(file, (s) => markSecuring(s, file + pod.suffix, owner));
    expect(await pod.read()).toMatchObject({ securing: true, sealed: false, policyEtag: '"2"' });
    await pod.change(file, (s) => sealDataset(s, file + pod.suffix, owner));
    expect(await pod.read()).toMatchObject({ sealed: true, securing: false });
    pod.docs.delete(file + pod.suffix);
    await pod.change(folder, (s) => sealDataset(s, folder + pod.suffix, owner));
    expect(await pod.read()).toMatchObject({ sealed: false, securing: false, policyEtag: null });
    expect((await pod.read(folder)).members).toEqual([
      { agent: manager.agent, modes: ["append", "control", "read", "write"] },
    ]);
  });
  it("rejects missing and weak validators, including inherited policies", async () => {
    for (const bad of [null, 'W/"1"', '"two tags"', "*"]) {
      const pod = await evidenceFixture(model);
      const head = new Headers(pod.heads.get(file));
      if (bad === null) head.delete("etag");
      else head.set("etag", bad);
      pod.heads.set(file, head);
      await expect(pod.read()).rejects.toThrow();
      head.set("etag", '"ok"');
      required(pod.docs.get(file + pod.suffix)).etag = bad;
      await expect(pod.read()).rejects.toThrow();
      pod.docs.delete(file + pod.suffix);
      required(pod.docs.get(folder + pod.suffix)).etag = bad;
      await expect(pod.read()).rejects.toThrow();
    }
  });
  it("refuses inherited grants to guests, strangers, signed-in and anonymous readers", async () => {
    for (const agent of [
      selection().agent,
      { type: "webid", id: `${owner}2` },
      { type: "public" },
      { type: "authenticated" },
    ] as const) {
      const pod = await evidenceFixture(model);
      pod.docs.delete(file + pod.suffix);
      pod.put(
        folder + pod.suffix,
        await fixture(model, folder, [manager, selection("viewer", agent)], true),
      );
      await expect(pod.read()).rejects.toThrow();
      await expect(pod.read(folder)).rejects.toThrow();
    }
  });
  it("refuses another controller, an unknown rule, a foreign target and missing manager authority", async () => {
    const pod = await evidenceFixture(model);
    for (const body of [
      await fixture(model, file, [manager, selection("manager")]),
      await fixture(model, folder),
      await fixture(model, file, [selection("editor")]),
      "",
    ]) {
      pod.put(file + pod.suffix, body);
      await expect(pod.read()).rejects.toThrow();
    }
    pod.put(file + pod.suffix, await fixture(model, file));
    await pod.change(file, (s) => set(s, file + pod.suffix, `${RDF}value`, "unrecognised"));
    await expect(pod.read()).rejects.toThrow();
  });
  it("refuses mixed models, malformed links and substituted endpoints before dereferencing", async () => {
    for (const link of [
      "",
      "<other>; rel=acl",
      `<${file + podSuffix(model)}>; rel=acl, <other>; rel=acl`,
      `<${file + podSuffix(model)}>; rel=acl; anchor="/"`,
      `<${file + podSuffix(model)}>; rel=acl; rel=type`,
      `<${file}?ext=acr>; rel=acl`,
      `<${file + podSuffix(model)}>; rel=acl, <${file + podSuffix(model)}>; rel="${ACP}accessControl"`,
    ]) {
      const pod = await evidenceFixture(model);
      pod.heads.set(file, { link, etag: '"ok"' });
      await expect(pod.read()).rejects.toThrow();
      expect(pod.calls).toHaveLength(1);
    }
    const pod = await evidenceFixture(model);
    pod.put(file + pod.suffix, await fixture(model === "acp" ? "wac" : "acp", file));
    await expect(pod.read()).rejects.toThrow();
  });
  it("refuses non-canonical targets, wrong owner, redirects and aborted checks", async () => {
    const pod = await evidenceFixture(model);
    for (const target of [
      root,
      `${file}#`,
      `${file}/../`,
      `${file}%41`,
      `${file}?`,
      file.replace("https:", "http:"),
    ])
      await expect(pod.read(target)).rejects.toThrow();
    await expect(
      readPolicyEvidence(file, { ...pod.options, owner: "http://alice.example/#me" }),
    ).rejects.toThrow();
    await expect(
      readPolicyEvidence(file, { ...pod.options, signal: AbortSignal.abort() }),
    ).rejects.toThrow();
    expect(pod.calls).toEqual([]);
    pod.intercept(() => new Response(null, { headers: { location: root } }));
    await expect(pod.read()).rejects.toThrow();
  });
  it("accepts root listing access alone and refuses non-owner access to the policy itself", async () => {
    const pod = await evidenceFixture(model);
    await pod.change(storageRoot, (s) => {
      if (model === "wac") addWacRule(s, storageRoot, { type: "public" }, ["read"], ["accessTo"]);
      else
        appendAcp(
          s,
          storageRoot,
          storageRoot + pod.suffix,
          [{ agent: { type: "public" }, modes: new Set(["read"]) }],
          "css",
        );
    });
    expect((await pod.read(storageRoot)).resource).toContainEqual({
      agent: { type: "public" },
      modes: ["read"],
    });
    await pod.change(storageRoot, (s) => {
      const control = storageRoot + pod.suffix;
      if (model === "wac") addWacRule(s, control, selection().agent, ["write"], ["accessTo"]);
      else
        appendAcp(
          s,
          control,
          control,
          [{ agent: selection().agent, modes: new Set(["write"]) }],
          "css",
        );
    });
    await expect(pod.read(storageRoot)).rejects.toThrow();
  });
});

function podSuffix(model: "wac" | "acp") {
  return model === "wac" ? ".acl" : ".acr";
}

describe("strict control documents", () => {
  it("will not silently accept an untyped WAC grant, mixed access targets or a copied foreign rule", async () => {
    for (const predicate of [`${ACL}agent`, `${ACL}accessTo`, `${ACL}origin`]) {
      const pod = await evidenceFixture("wac");
      await pod.change(file, (s) => set(s, `${file}.acl#extra`, predicate, bob, true));
      await expect(pod.read()).rejects.toThrow();
    }
  });
  it("refuses ACP with no trusted CSS assertion before any network call", async () => {
    const pod = await evidenceFixture("acp");
    await expect(
      readPolicyEvidence(file, { model: "acp", fetch: pod.fetch, owner, storageRoot }),
    ).rejects.toThrow();
    expect(pod.calls).toHaveLength(0);
  });
  it("checks even the origin's ACP matchers, controllers and policy writers above the pod", async () => {
    for (const threat of [
      "member",
      "controller",
      "policy",
      "open root",
      "external policy",
      "missing link",
      "unreadable",
    ]) {
      const pod = await evidenceFixture("acp");
      if (threat === "missing link") pod.heads.set(root, { etag: '"r"' });
      else if (threat === "unreadable")
        pod.intercept((url) =>
          url === `${root}.acr` ? new Response(null, { status: 403 }) : undefined,
        );
      else if (threat === "external policy")
        await pod.change(root, (s) => {
          const control = [...s.match(null, DataFactory.namedNode(`${ACP}apply`))][0]?.subject;
          properties(required(control), s).values(`${ACP}apply`).add(bob);
        });
      else
        await pod.change(root, (s) =>
          appendAcp(
            s,
            threat === "policy" ? `${root}.acr` : root,
            `${root}.acr`,
            [
              {
                agent: threat === "open root" ? { type: "public" } : selection().agent,
                modes: new Set([
                  threat === "controller" ? "control" : threat === "policy" ? "append" : "read",
                ]),
              },
            ],
            "css",
            threat === "member" || threat === "open root",
          ),
        );
      await expect(pod.read(), threat).rejects.toThrow();
    }
  });
});

describe("uncertain evidence", () => {
  it("rejects an LWS identity even if there is also a Solid-looking access link", async () => {
    const pod = await evidenceFixture("wac");
    pod.heads.set(file, {
      etag: '"e"',
      link: `<${file}.acl>; rel=acl, <https://www.w3.org/ns/lws#StorageRoot>; rel=type`,
    });
    await expect(pod.read()).rejects.toThrow();
  });
  it("never skips an ACP ancestor when the role and strict link parsers disagree", async () => {
    const pod = await evidenceFixture("acp");
    pod.heads.set(folder, { etag: '"e"', link: `<${folder}.acr>; rel=ACL` });
    pod.put(`${folder}.acr`, await fixture("acp", folder, [manager, selection()], true));
    await expect(pod.read()).rejects.toThrow();
  });
  it("refuses to treat a client selector as a named WebID", async () => {
    const pod = await evidenceFixture("acp");
    pod.put(
      `${file}.acr`,
      await fixture("acp", file, [manager, selection("viewer", { type: "app", id: bob })]),
    );
    await expect(pod.read()).rejects.toThrow();
  });
  it("refuses a conflicting or foreign seal and a role response without Turtle", async () => {
    const pod = await evidenceFixture("wac");
    const control = `${file}.acl`;
    await pod.change(file, (s) => sealDataset(s, control, bob));
    await expect(pod.read()).rejects.toThrow();
    pod.put(control, await fixture("wac", file));
    await pod.change(file, (s) => {
      sealDataset(s, control, owner);
      markSecuring(s, control, owner);
    });
    await expect(pod.read()).rejects.toThrow();
    pod.intercept((url) => (url === control ? new Response(null) : undefined));
    await expect(pod.read()).rejects.toThrow();
  });
  it("does not infer permission from an inaccessible policy or a 404 chain", async () => {
    const pod = await evidenceFixture("wac");
    pod.docs.clear();
    await expect(pod.read()).rejects.toThrow();
    pod.intercept((url) =>
      url === `${file}.acl` ? new Response(null, { status: 403 }) : undefined,
    );
    await expect(pod.read()).rejects.toThrow();
  });
  it("pins the dialect even when the link's extension is right", async () => {
    const pod = await evidenceFixture("wac");
    pod.heads.set(file, { etag: '"e"', link: `<${file}.acl>; rel="${ACP}accessControl"` });
    await expect(pod.read()).rejects.toThrow();
    expect(pod.calls).toHaveLength(1);
  });
  it("passes the live session signal to every read and checks it again before returning", async () => {
    const pod = await evidenceFixture("wac");
    const controller = new AbortController();
    pod.intercept((url, init) => {
      expect(init.signal).toBe(controller.signal);
      if (url === `${file}.acl`) controller.abort();
      return undefined;
    });
    await expect(
      readPolicyEvidence(file, { ...pod.options, signal: controller.signal }),
    ).rejects.toMatchObject({ name: "AbortError" });
  });
  it("refuses a description claiming both storage models", async () => {
    const pod = publicPod();
    properties(DataFactory.namedNode(storageRoot), pod.description)
      .values(`${RDF}type`)
      .add("https://www.w3.org/ns/lws#Storage");
    expect(await pod.verify()).toBeUndefined();
  });
});
