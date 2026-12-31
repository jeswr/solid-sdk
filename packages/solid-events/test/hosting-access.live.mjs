// AUTHORED-BY GPT-6.3 Astra
// From packages/solid-events after building both packages, run
// flock /tmp/astra-heavy.lock node --test --test-concurrency=1 test/hosting-access.live.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { readPolicyEvidence, verifyStorageOwner } from "@jeswr/pod-access/requests-solid";
import {
  createHostingAccess,
  EVENT_STATUS,
  entities,
  hostingPaths,
  verifyHostedOwner,
} from "../dist/index.js";
import {
  first,
  guest,
  ok,
  owner,
  root,
  second,
  stranger,
  withCss,
  withExtraAccess,
} from "./css-hosting.mjs";

const people = [owner, first, second, guest, stranger, undefined];
const put = (etag, body = "", type = "text/turtle") => ({
  method: "PUT",
  headers: { "content-type": type, "if-match": etag },
  body,
});
const drop = (etag) => ({ method: "DELETE", headers: { "if-match": etag } });
const tag = async (fetch, url) =>
  (await ok(await fetch(url, { method: "HEAD" }))).headers.get("etag");

// The transport has accepted a PUT, but the caller times out. Deliver that
// exact request once, including its original conditional header, after recovery.
function delay(options, eventUrl, control) {
  let queued;
  const pending = [];
  const access = createHostingAccess(
    {
      ...options,
      fetch: (input, init) => {
        if (String(input) === control && init?.method === "PUT" && pending.at(-1)?.grant) {
          assert.equal(queued, undefined);
          queued = { ...init, signal: undefined };
          throw new Error("Outcome unknown");
        }
        return options.fetch(input, init);
      },
    },
    eventUrl,
  );
  return {
    access,
    pending,
    guard: (write) => {
      pending.push(write);
    },
    async late() {
      assert.ok(queued);
      assert.equal(new Headers(queued.headers).get("if-match"), pending.at(-1).ifMatch);
      assert.equal((await options.fetch(control, queued)).status, 412);
    },
  };
}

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
      const record = `${paths.invitees}guest-${crypto.randomUUID()}.ttl`;
      const history = `${paths.hosting}history-${crypto.randomUUID()}.ttl`;
      const assignments = [id, id2];
      const replies = [];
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
        "refuse a missing or weak validator on a CSS file or policy before granting access",
        async () => {
          const expected = await access.guestRights();
          const seen = effects.length;
          for (const url of [
            paths.eventUrl,
            paths.eventUrl + suffix,
            paths.replies,
            paths.replies + suffix,
          ]) {
            const filtered = async (input, init) => {
              const response = await fetch(input, init);
              if (String(input) === url && response.ok) {
                if (url.endsWith(suffix)) response.headers.delete("etag");
                else response.headers.set("etag", `W/${response.headers.get("etag")}`);
              }
              return response;
            };
            const uncertain = createHostingAccess({ ...options, fetch: filtered }, paths.eventUrl);
            await assert.rejects(uncertain.setGuestRights(guest, "commenter", expected, guard));
          }
          assert.equal(effects.length, seen);
          await denied(as, guest, paths.eventUrl);
          assert.deepEqual(await access.guestRights(), expected);
        },
      );
      await t.test("register exactly this invitation in the private Type Index", async () => {
        const body = await entities.Event.serialize(paths.eventUrl, {
          name: "Dinner",
          startDate: new Date("2028-07-12T18:00:00Z"),
          organizer: owner,
          eventStatus: EVENT_STATUS.scheduled,
          guestListVisible: false,
          visibility: "invitees",
          publication: "draft",
          created: new Date("2027-04-11T12:00:00Z"),
          modified: new Date("2027-04-11T12:00:00Z"),
        });
        await ok(await fetch(paths.eventUrl, put(await tag(fetch, paths.eventUrl), body)));
        await access.register(guard);
        const index = `${root}settings/privateTypeIndex.ttl`;
        assert.ok((await (await ok(await fetch(index))).text()).includes(paths.eventUrl));
        for (const who of people.slice(1)) await denied(as, who, index);
        assert.equal((await verifyHostedOwner(assignment.brief, as()))?.owner, owner);
      });
      await t.test(
        "reject open-root inheritance, an ancestor matcher, a foreign controller and a copied child grant",
        async () => {
          const seen = effects.length;
          const proveRefusal = async () => {
            await assert.rejects(access.guestRights());
            await assert.rejects(access.prepareAssignment(crypto.randomUUID(), guard));
            assert.equal(effects.length, seen);
          };
          // Give the evidence reader only the event subtree. A WAC policy
          // stands on its own. CSS ACP also applies rules above that scope.
          const subtree = () =>
            readPolicyEvidence(paths.log, { ...options, model, storageRoot: paths.folder });
          const proof = await subtree();
          assert.equal(
            proof.sources.some((s) => s.resource === root),
            model === "acp",
          );
          for (const who of [undefined, first, second, guest, stranger]) {
            await withExtraAccess(model, fetch, root, who, "read", "both", async () => {
              await ok(await as(who)(`${root}private/reserved.ttl`));
              if (model === "acp") await assert.rejects(subtree());
              else assert.deepEqual((await subtree()).resource, proof.resource);
              await proveRefusal();
            });
            await denied(as, who, `${root}private/reserved.ttl`);
          }
          await withExtraAccess(model, fetch, paths.base, second, "read", "members", async () => {
            if (model === "acp") {
              await ok(await as(second)(paths.log));
              await assert.rejects(subtree());
            } else {
              await denied(as, second, paths.log);
              assert.deepEqual((await subtree()).resource, proof.resource);
            }
            await proveRefusal();
          });
          await withExtraAccess(
            model,
            fetch,
            paths.hosting,
            stranger,
            "control",
            "resource",
            proveRefusal,
          );
          await withExtraAccess(model, fetch, paths.log, guest, "read", "resource", async () => {
            await ok(await as(guest)(paths.log));
            await assert.rejects(access.guestRights());
            await assert.rejects(access.checkPrivate(paths.log));
          });
          assert.equal(effects.length, seen);
          await denied(as, guest, paths.log);
        },
      );
      await t.test(
        "only the two helpers read their own briefs and write their own requests",
        async () => {
          const live = await access.grantAssignment(id, first, reserved, guard);
          const pair = await access.prepareAssignment(id2, guard);
          const live2 = await access.grantAssignment(id2, second, pair, guard);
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
          replies.push(raw);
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
            if (files === next) {
              const lost = [];
              const cut = async (input, init) => {
                const response = await fetch(input, init);
                if (init?.method === "PUT") {
                  await ok(response);
                  const url = String(input);
                  // Lose both revokes, both clears, then both seals. A clear may
                  // be repeated on a still-unsealed, owner-only file.
                  const affected = lost.filter((name) => name === url).length;
                  if (affected < (url.endsWith(suffix) ? 2 : 1)) {
                    lost.push(url);
                    throw new Error("Lost");
                  }
                }
                return response;
              };
              for (let i = 1; i <= 3; i++) {
                const retry = createHostingAccess({ ...options, fetch: cut }, paths.eventUrl);
                await assert.rejects(retry.retireAssignment(key, guard, effects));
                assert.equal(lost.length, i * 2);
                await denied(as, second, files.brief);
                await denied(as, second, files.request);
              }
              assert.deepEqual(lost, [
                files.brief + suffix,
                files.request + suffix,
                files.brief,
                files.request,
                files.brief + suffix,
                files.request + suffix,
              ]);
            }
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
      await t.test(
        "a later Read or Append cannot land over withdrawal or change another guest",
        async () => {
          const prior = await access.setGuestRights(
            stranger,
            "commenter",
            await access.guestRights(),
            guard,
          );
          for (const url of [paths.eventUrl, paths.replies]) {
            const hold = delay(options, paths.eventUrl, url + suffix);
            await assert.rejects(
              hold.access.setGuestRights(
                guest,
                "commenter",
                await access.guestRights(),
                hold.guard,
              ),
            );
            const withdrawn = await access.setGuestRights(
              guest,
              null,
              await access.guestRights(),
              guard,
              hold.pending,
            );
            assert.deepEqual(withdrawn.guests, prior.guests);
            await hold.late();
            await denied(as, guest, paths.eventUrl);
            await denied(as, guest, paths.replies, {
              method: "POST",
              headers: { "content-type": "text/turtle" },
              body: "",
            });
            await ok(await as(stranger)(paths.eventUrl));
            assert.deepEqual((await access.guestRights()).guests, prior.guests);
          }
          await access.setGuestRights(stranger, null, await access.guestRights(), guard);
        },
      );
      await t.test(
        "late helper grants lose to retirement on both files, including re-invitation",
        async () => {
          for (const file of ["request", "brief"]) {
            const key = crypto.randomUUID();
            const files = paths.assignment(key);
            assignments.push(key);
            const hold = delay(options, paths.eventUrl, files[file] + suffix);
            const pair = await hold.access.prepareAssignment(key, hold.guard);
            await assert.rejects(hold.access.grantAssignment(key, first, pair, hold.guard));
            await access.retireAssignment(key, guard, hold.pending);
            await hold.late();
            await access.checkRetired(key, hold.pending);
            for (const old of [assignment, files]) {
              await denied(as, first, old.brief);
              await denied(as, first, old.request, put(pair.request.etag));
            }
          }
        },
      );
      await t.test(
        "narrow from observed state after losing each guest grant and removal response",
        async () => {
          for (let lose = 1; lose <= 4; lose++) {
            let writes = 0;
            const cut = async (input, init) => {
              const response = await fetch(input, init);
              if (init?.method === "PUT" && ++writes === lose) {
                await ok(response);
                throw new Error("Lost");
              }
              return response;
            };
            const start = effects.length;
            const uncertain = createHostingAccess({ ...options, fetch: cut }, paths.eventUrl);
            await assert.rejects(async () => {
              const granted = await uncertain.setGuestRights(
                guest,
                "commenter",
                await access.guestRights(),
                guard,
              );
              await uncertain.setGuestRights(guest, null, granted, guard);
            });
            assert.equal(writes, lose);
            const mark = effects.length;
            const result = await access.setGuestRights(
              guest,
              null,
              await access.guestRights(),
              guard,
              effects.slice(start),
            );
            assert.deepEqual(result.guests, []);
            assert.ok(effects.slice(mark).every((w) => !w.grant));
            await denied(as, guest, paths.eventUrl);
            await denied(as, guest, paths.replies, {
              method: "POST",
              headers: { "content-type": "text/turtle" },
              body: "",
            });
          }
        },
      );
      await t.test(
        "retire a partially granted offer after losing each committed helper grant",
        async () => {
          const draft = hostingPaths(root, crypto.randomUUID());
          const clean = createHostingAccess(options, draft.eventUrl);
          await clean.prepareEvent(guard);
          for (const file of ["request", "brief"]) {
            const key = crypto.randomUUID();
            const files = draft.assignment(key);
            const pending = [];
            let lost = false;
            const cut = async (input, init) => {
              const response = await fetch(input, init);
              if (
                init?.method === "PUT" &&
                String(input) === files[file] + suffix &&
                pending.at(-1)?.grant
              ) {
                await ok(response);
                lost = true;
                throw new Error("Lost grant response");
              }
              return response;
            };
            const uncertain = createHostingAccess({ ...options, fetch: cut }, draft.eventUrl);
            const record = (step) => pending.push(step);
            const pair = await uncertain.prepareAssignment(key, record);
            await assert.rejects(uncertain.grantAssignment(key, first, pair, record));
            assert.equal(lost, true);
            await ok(await as(first)(files[file]));
            await assert.rejects(uncertain.grantAssignment(key, first, pair, record));
            await clean.retireAssignment(key, guard, pending);
            await clean.checkRetired(key, pending);
            await checkRights({ as, fetch, suffix }, files.request);
            await checkRights({ as, fetch, suffix }, files.brief);
          }
        },
      );
      await t.test("a disconnected private index keeps the invitation and log intact", async () => {
        const prefs = `${root}settings/prefs.ttl`;
        const prior = await ok(await fetch(prefs));
        const content = await prior.text();
        const plan = {
          assignmentIds: assignments,
          inviteeUrls: [record],
          historyUrls: [history],
          replyUrls: replies,
          invitationEtag: await tag(fetch, paths.eventUrl),
          logEtag: await tag(fetch, paths.log),
        };
        const seen = effects.length;
        await ok(await fetch(prefs, put(prior.headers.get("etag"))));
        try {
          await assert.rejects(
            access.deleteHostedEvent(plan, guard),
            /Reconnect the private Type Index/,
          );
          assert.equal(effects.length, seen);
          assert.equal(await tag(fetch, paths.eventUrl), plan.invitationEtag);
          assert.equal(await tag(fetch, paths.log), plan.logEtag);
        } finally {
          await ok(await fetch(prefs, put(await tag(fetch, prefs), content)));
        }
      });
      await t.test("an unknown file blocks deletion before any destructive effect", async () => {
        const url = `${paths.hosting}unrelated.ttl`;
        await ok(
          await fetch(url, {
            method: "PUT",
            body: "# Keep",
            headers: { "content-type": "text/turtle", "if-none-match": "*" },
          }),
        );
        const plan = {
          assignmentIds: assignments,
          inviteeUrls: [record],
          historyUrls: [history],
          replyUrls: replies,
          invitationEtag: await tag(fetch, paths.eventUrl),
          logEtag: await tag(fetch, paths.log),
        };
        const seen = effects.length;
        await assert.rejects(access.deleteHostedEvent(plan, guard), /Another file/);
        assert.equal(effects.length, seen);
        assert.equal(await tag(fetch, paths.eventUrl), plan.invitationEtag);
        assert.equal(await tag(fetch, paths.log), plan.logEtag);
        await ok(await fetch(url, drop(await tag(fetch, url))));
      });
      await t.test(
        "resume after losing each DELETE and the private unregister response on CSS",
        async () => {
          const index = `${root}settings/privateTypeIndex.ttl`;
          const plan = {
            assignmentIds: assignments,
            inviteeUrls: [record],
            historyUrls: [history],
            replyUrls: replies,
            invitationEtag: await tag(fetch, paths.eventUrl),
            logEtag: await tag(fetch, paths.log),
          };
          const sequence = [
            ...assignments.flatMap((key) => {
              const f = paths.assignment(key);
              return key === id ? [f.brief, f.folder] : [f.brief, f.request, f.folder];
            }),
            history,
            record,
            ...replies,
            paths.invitees,
            paths.replies,
            paths.eventUrl,
            index,
            paths.log,
            paths.hosting,
            paths.folder,
          ];
          const written = [];
          const interrupted = async (input, init) => {
            const response = await fetch(input, init);
            if (init?.method === "DELETE" || init?.method === "PUT") {
              await ok(response);
              assert.equal(init.method, String(input) === index ? "PUT" : "DELETE");
              assert.equal(new Headers(init.headers).get("if-match"), effects.at(-1).ifMatch);
              written.push(String(input));
              throw new Error("Lost after committing");
            }
            return response;
          };
          for (let i = 0; i < sequence.length; i++) {
            const retry = createHostingAccess({ ...options, fetch: interrupted }, paths.eventUrl);
            await assert.rejects(retry.deleteHostedEvent(structuredClone(plan), guard));
            assert.deepEqual(written, sequence.slice(0, i + 1));
            if (i < sequence.indexOf(paths.log))
              assert.equal(await tag(fetch, paths.log), plan.logEtag);
            if (i >= sequence.indexOf(index))
              assert.ok(!(await (await ok(await fetch(index))).text()).includes(paths.eventUrl));
          }
          await access.deleteHostedEvent(plan, guard);
          for (const url of sequence) {
            if (url === index) continue;
            assert.equal((await fetch(url)).status, 404);
            assert.equal((await fetch(url + suffix)).status, 404);
          }
          await ok(await fetch(paths.base));
          await ok(await fetch(index));
        },
      );
    });
  });
}
