// AUTHORED-BY GPT-6.3 Astra
// From packages/solid-events after building both packages, run
// flock /tmp/astra-heavy.lock node --test --test-concurrency=1 test/hosting-access.live.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { readPolicyEvidence, verifyStorageOwner } from "@jeswr/pod-access/requests-solid";
import { createHostingAccess, hostingPaths, verifyHostedOwner } from "../dist/index.js";
import { first, guest, ok, owner, root, second, stranger, withCss } from "./css-hosting.mjs";

const people = [owner, first, second, guest, stranger, undefined];
const put = (etag, body = "", type = "text/turtle") => ({
  method: "PUT",
  headers: { "content-type": type, "if-match": etag },
  body,
});
const drop = (etag) => ({ method: "DELETE", headers: { "if-match": etag } });
const tag = async (fetch, url) =>
  (await ok(await fetch(url, { method: "HEAD" }))).headers.get("etag");

async function denied(as, person, url, init) {
  const response = await as(person)(url, init);
  assert.ok(
    [401, 403].includes(response.status),
    `${person ?? "anonymous"} ${init?.method ?? "GET"} ${url} got ${response.status}`,
  );
}

async function checkRights({ as, fetch, suffix }, url, readers = [], writer) {
  const own = await ok(await fetch(url));
  const etag = own.headers.get("etag");
  const control = url + suffix;
  const controlTag = await tag(fetch, control);
  for (const who of people.slice(1)) {
    if (readers.includes(who)) await ok(await as(who)(url));
    else await denied(as, who, url);
    if (!writer || writer !== who) {
      if (!url.endsWith("/")) await denied(as, who, url, put(etag));
      await denied(as, who, url, drop(etag));
    }
    await denied(as, who, control);
    await denied(as, who, control, put(controlTag));
    await denied(as, who, control, drop(controlTag));
  }
}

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
      const id2 = crypto.randomUUID();
      const next = paths.assignment(id2);
      let reserved;
      const effects = [];
      const guard = (step) => {
        effects.push(step);
      };
      await t.test("reserve private event and assignment before exposing any content", async () => {
        const initial = await access.prepareEvent(guard);
        assert.equal(initial.invitation.etag, await access.checkPrivate(paths.eventUrl));
        reserved = await access.prepareAssignment(id, guard);
        assert.equal(reserved.brief.etag, await access.checkPrivate(assignment.brief));
        assert.equal(reserved.request.etag, await access.checkPrivate(assignment.request));
        const verified = await verifyHostedOwner(assignment.brief, as());
        assert.equal(verified?.owner, owner);
        assert.equal(verified?.assignmentId, id);
        assert.equal(verified?.eventUrl, paths.eventUrl);
        assert.ok(effects.every((step) => !step.grant && step.ifMatch === null));
      });
      await t.test(
        "only the two helpers read their own briefs and write their own requests",
        async () => {
          const live = await access.grantAssignment(id, first, reserved, guard);
          const pair = await access.prepareAssignment(id2, guard);
          const live2 = await access.grantAssignment(id2, second, pair, guard);
          const record = `${paths.invitees}guest-${crypto.randomUUID()}.ttl`;
          const history = `${paths.hosting}history-${crypto.randomUUID()}.ttl`;
          await access.preparePrivate(record, guard);
          await access.preparePrivate(history, guard);
          for (const url of [
            `${root}hosted/`,
            paths.base,
            paths.folder,
            paths.hosting,
            paths.log,
            paths.invitees,
            paths.replies,
            paths.eventUrl,
            record,
            history,
            assignment.folder,
            next.folder,
          ])
            await checkRights({ as, fetch, suffix }, url);
          for (const [who, files, granted] of [
            [first, assignment, live],
            [second, next, live2],
          ]) {
            await checkRights({ as, fetch, suffix }, files.brief, [who]);
            await checkRights({ as, fetch, suffix }, files.request, [who], who);
            await ok(await as(who)(files.request, put(granted.request.etag, "# helper response")));
            assert.equal((await as(who)(files.request, put(granted.request.etag))).status, 412);
            const active = await access.assignmentRights(who === first ? id : id2, who);
            assert.equal(active.request.policyEtag, granted.request.policyEtag);
            assert.notEqual(active.request.etag, granted.request.etag);
          }
        },
      );
      await t.test(
        "one named guest can append a new answer and cannot list, read, replace or delete a stored answer",
        async () => {
          const before = await access.guestRights();
          const invited = await access.setGuestRights(guest, "commenter", before, guard);
          await checkRights({ as, fetch, suffix }, paths.eventUrl, [guest]);
          await checkRights({ as, fetch, suffix }, paths.replies);
          const submit = {
            method: "POST",
            headers: { "content-type": "text/turtle" },
            body: "# one private answer",
          };
          for (const who of [first, second, stranger, undefined])
            await denied(as, who, paths.replies, submit);
          const response = await ok(await as(guest)(paths.replies, submit));
          const raw = response.headers.get("location");
          assert.ok(raw?.startsWith(paths.replies));
          const etag = await tag(fetch, raw);
          assert.equal(await access.checkPrivate(raw), etag);
          for (const who of people.slice(1)) {
            await denied(as, who, raw);
            await denied(as, who, raw, put(etag));
            await denied(as, who, raw, drop(etag));
          }
          const current = await access.guestRights();
          assert.deepEqual(current.guests, invited.guests);
          const cancelled = await access.setGuestRights(guest, "viewer", current, guard);
          await denied(as, guest, paths.replies, submit);
          await ok(await as(guest)(paths.eventUrl));
          const withdrawn = await access.setGuestRights(guest, null, cancelled, guard);
          assert.deepEqual(withdrawn.guests, []);
          await denied(as, guest, paths.eventUrl);
          await denied(as, guest, paths.replies, submit);
        },
      );
      await t.test(
        "retire despite a missing or oversized request, and leave no read or write",
        async () => {
          // CSS also checks the parent on DELETE. No helper has Write there.
          const remove = drop(await tag(fetch, assignment.request));
          await denied(as, first, assignment.request, remove);
          await ok(await fetch(assignment.request, remove));
          assert.equal((await fetch(assignment.request)).status, 404);
          assert.equal((await fetch(assignment.request + suffix)).status, 404);
          await ok(
            await as(second)(
              next.request,
              put(
                await tag(fetch, next.request),
                "x".repeat(24 * 1024),
                "application/octet-stream",
              ),
            ),
          );
          for (const [key, files] of [
            [id, assignment],
            [id2, next],
          ]) {
            await access.retireAssignment(key, guard, effects);
            await access.checkRetired(key, effects);
            await checkRights({ as, fetch, suffix }, files.brief);
            if (files === assignment) {
              assert.equal((await fetch(files.request)).status, 404);
              assert.equal((await fetch(files.request + suffix)).status, 404);
            } else await checkRights({ as, fetch, suffix }, files.request);
          }
        },
      );
    });
  });
}
