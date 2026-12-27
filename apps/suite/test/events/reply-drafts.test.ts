// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { RSVP_RESPONSE } from "@jeswr/solid-events";
import { beforeEach, expect, it } from "vitest";
import { keepForm, keptForm } from "../../src/apps/events/lib/kept-form";
import {
  keepReplyDrafts,
  type ReplyDraft,
  readReplyDrafts,
  replyDraftKey,
} from "../../src/apps/events/lib/reply-drafts";
import { purgeDeviceKeys } from "../../src/lib/session/device-storage";
import { unsavedDrafts } from "../../src/shell/session/unsaved-drafts";
import "../drive-ui-dom";

const url = "https://host.example/events/band/index.ttl";
const me = {
  webId: "https://me.example/profile#me",
  storageUrl: "https://me.example/",
  kind: "demo" as const,
  name: "Me",
  id: "demo",
};
const mine = replyDraftKey(me.webId, url);
const other = replyDraftKey(`${me.webId}2`, url);
const guest = replyDraftKey(undefined, url);
const draft: ReplyDraft = {
  name: "Jo",
  response: RSVP_RESPONSE.no,
  scope: "every",
  comment: "Away",
  extra: "",
};
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

it("keeps a one-off reply just in the tab, until discard or sign-out of that account", () => {
  const drafts = new Map([[undefined, draft]]);
  for (const key of [mine, other, guest]) expect(keepReplyDrafts(key, "same", drafts)).toBe(true);
  expect(readReplyDrafts(mine)).toEqual({ drafts, guestKey: "same" });
  expect(localStorage.length).toBe(0);
  expect(unsavedDrafts([me])).toBe("Events");
  purgeDeviceKeys(me);
  expect(readReplyDrafts(mine)).toBeUndefined();
  expect(unsavedDrafts([me])).toBeUndefined();
  expect(readReplyDrafts(other)?.drafts).toEqual(drafts);
  purgeDeviceKeys();
  expect(readReplyDrafts(other)).toBeUndefined();
  expect(readReplyDrafts(guest)?.drafts).toEqual(drafts);
  expect(unsavedDrafts()).toBeUndefined();
  expect(keepReplyDrafts(guest, "same", new Map())).toBe(true);
  expect(sessionStorage.length).toBe(0);
});

it.each([
  ".smith",
  ":smith",
])("keeps the forms of a WebID ending in %s when its prefix signs out", (suffix) => {
  const alex = { ...me, webId: "https://me.example/u/alex" };
  const smith = { ...alex, webId: alex.webId + suffix, id: "smith" };
  const drafts = new Map([["2027-03-15", { ...draft, scope: "one" as const }]]);
  for (const { webId } of [alex, smith]) {
    keepForm(webId, { id: webId, template: {}, invitees: [] });
    keepReplyDrafts(replyDraftKey(webId, url), webId, drafts);
  }
  purgeDeviceKeys(alex, [smith]);
  expect(keptForm(alex.webId)).toBeUndefined();
  expect(readReplyDrafts(replyDraftKey(alex.webId, url))).toBeUndefined();
  expect(readReplyDrafts(replyDraftKey(smith.webId, url))?.drafts).toEqual(drafts);
  expect(keptForm(smith.webId)?.id).toBe(smith.webId);
  expect(unsavedDrafts([alex])).toBeUndefined();
  expect(unsavedDrafts([smith])).toBe("Events");
});

it("never offers malformed data as an answer", () => {
  for (const broken of [
    {},
    { guestKey: "", rows: [] },
    { guestKey: "key", rows: {} },
    { guestKey: "key", rows: [["x", draft]] },
    { guestKey: "key", rows: [[0, draft]] },
    { guestKey: "key", rows: [[null, { ...draft, response: "yes" }]] },
    { guestKey: "key", rows: [[null, { ...draft, scope: "all" }]] },
    { guestKey: "key", rows: [[null, { ...draft, comment: 4 }]] },
  ]) {
    sessionStorage.setItem(mine, JSON.stringify(broken));
    expect(readReplyDrafts(mine)).toBeUndefined();
  }
});
