// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { fetchRdf, parseRdf } from "@jeswr/fetch-rdf";
import { createPodAuth } from "@jeswr/pod-auth";
import { createRegistration, RegistrationError } from "@jeswr/pod-auth/registration";
import { createMemoryCache } from "@jeswr/storage-capabilities/cache";
import { createPodClient } from "@jeswr/storage-client";
import { expect, test } from "vitest";
import { cssTarget } from "../src/targets/css.js";
import { cssAuthorizationUi } from "./css-authorization-ui.js";

test("fresh CSS v7 registration returns the new Identity and its PodAuth session reads its private pod", async () => {
  // Reuses the exact pinned CSS 7.2.0 startup/config/module graph from ADR-009's target.
  const running = await cssTarget.start();
  const base = new URL("/", running.root).href;
  const username = `signup-${randomUUID().slice(0, 16)}`;
  const pod = new URL(`${username}/`, base).href;
  const webId = `${pod}profile/card#me`;
  const callback = new URL("registration-callback", base).href;
  const password = randomUUID();
  const ui = cssAuthorizationUi(
    base,
    `${username}@registration.invalid`,
    password,
    webId,
    callback,
  );
  const auth = createPodAuth({
    clientId: { dynamicRegistration: true },
    redirectUri: callback,
    allowInsecureLoopback: true,
    ui: { getWebId: async () => webId, getCode: ui.getCode },
  });
  try {
    const registration = createRegistration({
      accountApi: new URL(".account/", base).href,
      podAuth: auth,
      allowInsecureLoopback: true,
    });
    expect(await registration.available()).toBe(true);
    // CSS file.json answers 401 for missing children of its server root.
    expect(await registration.checkUsername(username)).not.toBe("taken");
    const identity = await registration.register({
      username,
      displayName: "Registration 雪",
      password,
    });
    expect(identity.webId).toBe(webId);
    expect(identity.storages).toContain(pod);
    expect(await auth.identity()).toEqual(identity);
    const profile = await fetchRdf(webId.split("#")[0]!, { fetch: auth.fetch });
    for (const predicate of [
      "http://xmlns.com/foaf/0.1/name",
      "http://www.w3.org/2006/vcard/ns#fn",
    ])
      expect(
        [...profile.dataset].some(
          (quad) =>
            quad.subject.value === webId &&
            quad.predicate.value === predicate &&
            quad.object.value === "Registration 雪",
        ),
      ).toBe(true);
    // Make the new root private, then prove the authenticated read is not vacuous.
    const { storage } = await createPodClient({
      fetch: auth.fetch,
      storage: pod,
      capabilities: createMemoryCache(),
    });
    const acl = (await storage.head(pod)).links.get("acl")?.[0]?.target;
    assert(acl, "New pod must have an ACL");
    const etag = (await storage.head(acl)).etag;
    assert(etag, "ACL must have a validator");
    const rules = await parseRdf(
      "@prefix acl: <http://www.w3.org/ns/auth/acl#>. <#owner> a acl:Authorization; acl:agent <profile/card#me>; acl:accessTo <./>; acl:default <./>; acl:mode acl:Read, acl:Write, acl:Append, acl:Control.",
      "text/turtle",
      { baseIRI: pod },
    );
    await storage.writeRdf(acl, rules, { ifMatch: etag });
    const anonymous = await fetch(pod, { redirect: "error", credentials: "omit" });
    await anonymous.body?.cancel();
    expect([401, 403]).toContain(anonymous.status);
    // CSS serializes the container with relative IRIs; parse it rather than matching text.
    const ownPod = await fetchRdf(pod, { fetch: auth.fetch });
    expect([...ownPod.dataset].some((quad) => quad.subject.value === pod)).toBe(true);
    // The owner-only pod denies anonymous HEAD, which CSS also does for missing names.
    expect(await registration.checkUsername(username)).toBe("unknown");
    // Registering the same name again must say it is taken, never "weak password".
    const duplicate = await registration
      .register({ username, displayName: "Duplicate", password: randomUUID() })
      .catch((error: unknown) => error);
    expect(duplicate).toBeInstanceOf(RegistrationError);
    expect(duplicate).toMatchObject({ code: "username-taken", step: "password" });
    expect((duplicate as RegistrationError).created.password).toBeUndefined();
    expect((duplicate as RegistrationError).created.podUrl).toBeUndefined();
  } finally {
    ui.clear();
    try {
      await auth.logout();
    } finally {
      await running.stop();
    }
  }
}, 120_000);
