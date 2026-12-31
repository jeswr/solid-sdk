// AUTHORED-BY GPT-6.3 Astra
// Exercise the complete decisions repository, including index registration,
// generated documents and consent, on the same CSS setup as the raw rights tests.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import {
  appendRsvp,
  createHostingRepository,
  dayDate,
  EVENT_STATUS,
  entities,
  hostingContact,
  hostingId,
  hostingPaths,
  openBriefing,
  RSVP_RESPONSE,
  readHostedInvitation,
  sendProposal,
} from "../dist/index.js";
import { first, guest, ok, owner, root, second, stranger, withCss } from "./css-hosting.mjs";

const { DataFactory: factory } = createRequire(import.meta.resolve("@jeswr/model-runtime"))("n3");
const otherGuest = "https://other.example/card#me";
const plusYear = new Date().getUTCFullYear() + 1;
const at = new Date(`${plusYear}-02-01T18:00:00Z`);
const skip = dayDate(`${plusYear}-02-08`);
const duties = ["edit", "skip", "notice", "guest", "cancel"];

for (const model of ["wac", "acp"]) {
  test(`Real CSS ${model} · host decisions, two co-hosts, private replacement, departure, cancellation and deletion`, async (t) => {
    await withCss(model, async ({ as, fetch, options }) => {
      const id = hostingId(),
        paths = hostingPaths(root, id);
      const repo = createHostingRepository({ ...options, factory, sessionGuard() {} });
      const change = async (action, confirmation) => {
        card = await repo.change(card, action, confirmation);
      };
      const denied = async (webId, url, init) =>
        assert.ok(
          [401, 403].includes((await as(webId)(url, init)).status),
          `${webId} still has access to ${url}`,
        );
      let card;
      async function invite(webId) {
        await change({ operation: "offer", webId, duties });
        const a = card.log.assignments.find((a) => a.webId === webId && a.stage === "offered");
        assert.ok(a);
        const contact = hostingContact(
          { owner, storageRoot: root, eventId: id, eventUrl: card.url, assignmentId: a.id },
          webId,
        );
        const read = () => openBriefing(as(webId), contact, factory);
        const send = async (proposal) => {
          const pending = await sendProposal(as(webId), await read(), factory, proposal);
          assert.ok(pending.waiting);
          const review = await repo.preview(card, a.id);
          assert.equal(review?.request.operation, proposal.operation);
          return review;
        };
        const decide = async (proposal, choice = { approve: true }) => {
          card = await repo.decide(await send(proposal), choice);
          assert.equal(card.log.pending, undefined);
        };
        const closed = async () => {
          for (const url of [contact.brief, contact.request]) await denied(webId, url);
        };
        const offer = await read();
        assert.equal(offer.name, "Winter supper");
        assert.equal(offer.event, undefined);
        return { contact, read, send, decide, closed };
      }
      const invitation = () => readHostedInvitation(as(guest), card.url, owner);
      let one, two;
      await t.test("publish only the named invitation and keep the host log private", async () => {
        card = await repo.create(
          {
            name: "Winter supper",
            description: "Bring soup",
            location: "Orchard",
            startDate: at,
            repeats: "FREQ=WEEKLY;COUNT=4",
            timeZone: "Europe/London",
            organizer: owner,
            eventStatus: EVENT_STATUS.scheduled,
            visibility: "invitees",
            guestListVisible: false,
            publication: "draft",
            created: new Date(),
            modified: new Date(),
          },
          id,
        );
        assert.deepEqual((await repo.list()).events, [card]);
        await change({ operation: "guest", suggestedGuest: guest });
        await change({ operation: "publish" });
        assert.equal((await invitation()).name, "Winter supper");
        for (const webId of [first, second, guest, stranger, undefined])
          await denied(webId, paths.log);
      });
      await t.test("decline and re-invite on fresh paths, then activate both helpers", async () => {
        const declined = await invite(first);
        await declined.decide({ operation: "decline" });
        await declined.closed();
        one = await invite(first);
        assert.notEqual(declined.contact.brief, one.contact.brief);
        await one.decide({ operation: "accept" });
        two = await invite(second);
        await two.decide({ operation: "accept" });
        await declined.closed();
        assert.deepEqual(new Set((await invitation()).coHosts), new Set([first, second]));
        assert.equal((await one.read()).event.description, "Bring soup");
        await denied(first, two.contact.request);
        await denied(second, one.contact.brief);
      });
      await t.test(
        "review the exact change, reject a notice and approve its replacement",
        async () => {
          const review = await one.send({
            operation: "edit",
            detailField: "location",
            actionText: "Glasshouse",
          });
          assert.equal(review.before.actionText, "Orchard");
          assert.equal(review.after.actionText, "Glasshouse");
          assert.equal((await invitation()).location, "Orchard");
          card = await repo.decide(review, { approve: true });
          assert.equal((await invitation()).location, "Glasshouse");
          await two.decide({ operation: "notice", actionText: "Wrong gate" }, { approve: false });
          assert.equal((await two.read()).last.stage, "rejected");
          assert.equal((await invitation()).hostUpdate, undefined);
          await two.decide({ operation: "notice", actionText: "Take the main gate" });
          assert.equal((await invitation()).updateAuthor, second);
          await one.decide({ operation: "skip", actionDay: skip });
          assert.deepEqual((await invitation()).skippedDates, [skip]);
        },
      );
      await t.test(
        "a suggested guest needs a separate exact confirmation, then a private receipt",
        async () => {
          const review = await one.send({ operation: "guest", suggestedGuest: otherGuest });
          await assert.rejects(
            repo.decide(review, { approve: true, grants: true, webId: stranger }),
          );
          await denied(otherGuest, card.url);
          card = await repo.decide(review, { approve: true, grants: true, webId: otherGuest });
          assert.equal((await one.read()).last.stage, "reviewed");
          await ok(await as(otherGuest)(card.url));
          await change({ operation: "drop", webId: otherGuest });
          await denied(otherGuest, card.url);
        },
      );
      await t.test(
        "only opted-in name and answer survive the projection, a private replacement clears both briefings",
        async () => {
          const event = await invitation();
          const reply = {
            agent: guest,
            event: entities.Event.subject(card.url),
            response: RSVP_RESPONSE.yes,
            repliedAt: new Date(),
            comment: "Private note",
            displayName: "Private name",
            additionalGuests: 3,
          };
          const saved = await appendRsvp(as(guest), event, {
            ...reply,
            sharedWithTeam: event.teamVersion,
            sharedName: "Ari",
          });
          for (const webId of [first, second, guest, stranger, undefined])
            await denied(webId, saved.url);
          const refreshed = await repo.refresh(card);
          card = refreshed.card;
          assert.ok(refreshed.complete);
          for (const helper of [one, two]) {
            assert.deepEqual((await helper.read()).answers, [
              { response: RSVP_RESPONSE.yes, name: "Ari" },
            ]);
            const bytes = await (await ok(await fetch(helper.contact.brief))).text();
            for (const secret of [
              guest,
              otherGuest,
              reply.comment,
              reply.displayName,
              saved.url,
              "additionalGuests",
              "repliedAt",
            ])
              assert.ok(!bytes.includes(secret), secret);
          }
          await appendRsvp(as(guest), event, {
            ...reply,
            repliedAt: new Date(),
            response: RSVP_RESPONSE.no,
          });
          card = (await repo.refresh(card)).card;
          for (const helper of [one, two]) assert.deepEqual((await helper.read()).answers, []);
        },
      );
      await t.test(
        "step down, then cancel and confirm the loss of Append before deletion",
        async () => {
          await two.decide({ operation: "leave" });
          await two.closed();
          assert.deepEqual((await invitation()).coHosts, [first]);
          assert.equal((await invitation()).updateAuthor, second);
          await one.decide({ operation: "cancel" }, { approve: true, cancel: true });
          await one.closed();
          assert.equal((await invitation()).eventStatus, EVENT_STATUS.cancelled);
          await denied(guest, paths.replies, {
            method: "POST",
            headers: { "content-type": "text/turtle" },
            body: "",
          });
          assert.ok(
            (await repo.history(card)).some(
              (row) => row.actor === first && row.after.actionText === "Glasshouse",
            ),
          );
          await change({ operation: "withdraw" });
          await denied(guest, card.url);
          await repo.delete(card);
          assert.equal((await fetch(paths.folder)).status, 404);
          assert.deepEqual(await repo.list(), { events: [], unavailable: [] });
        },
      );
    });
  });
}
