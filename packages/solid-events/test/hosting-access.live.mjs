// AUTHORED-BY GPT-6.3 Astra
// From packages/solid-events after building both packages, run
// flock /tmp/astra-heavy.lock node --test --test-concurrency=1 test/hosting-access.live.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { readPolicyEvidence, verifyStorageOwner } from "@jeswr/pod-access/requests-solid";
import { createHostingAccess, hostingPaths, verifyHostedOwner } from "../dist/index.js";
import { ok, owner, root, withCss } from "./css-hosting.mjs";

for (const model of ["wac", "acp"]) {
  test(`Community Solid Server 7.2 on ${model}`, async (t) => {
    await withCss(model, async ({ fetch, as, suffix, options }) => {
      await t.test("trusted root, public owner check and strong validators", async () => {
        const folder = `${root}private/`;
        const file = `${folder}reserved.ttl`;
        await ok(
          await fetch(folder, {
            method: "PUT",
            headers: {
              "content-type": "text/turtle",
              link: '<http://www.w3.org/ns/ldp#BasicContainer>; rel="type"',
              "if-none-match": "*",
            },
            body: "",
          }),
        );
        await ok(
          await fetch(file, {
            method: "PUT",
            headers: { "content-type": "text/turtle", "if-none-match": "*" },
            body: "",
          }),
        );
        const evidence = await readPolicyEvidence(file, { ...options, model });
        assert.equal(evidence.control, file + suffix);
        assert.equal(evidence.policyEtag, null);
        assert.deepEqual(await verifyStorageOwner(file, { publicFetch: as() }), {
          owner,
          storageRoot: root,
        });
      });
      const paths = hostingPaths(root, crypto.randomUUID());
      const access = createHostingAccess(options, paths.eventUrl);
      const id = crypto.randomUUID();
      const assignment = paths.assignment(id);
      const effects = [];
      const guard = (step) => {
        effects.push(step);
      };
      await t.test("reserve private event and assignment before exposing any content", async () => {
        const initial = await access.prepareEvent(guard);
        assert.equal(initial.invitation.etag, await access.checkPrivate(paths.eventUrl));
        const reserved = await access.prepareAssignment(id, guard);
        assert.equal(reserved.brief.etag, await access.checkPrivate(assignment.brief));
        assert.equal(reserved.request.etag, await access.checkPrivate(assignment.request));
        const verified = await verifyHostedOwner(assignment.brief, as());
        assert.equal(verified?.owner, owner);
        assert.equal(verified?.assignmentId, id);
        assert.equal(verified?.eventUrl, paths.eventUrl);
        assert.ok(effects.every((step) => !step.grant && step.ifMatch === null));
      });
    });
  });
}
