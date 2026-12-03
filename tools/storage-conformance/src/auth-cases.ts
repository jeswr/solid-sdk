// AUTHORED-BY Claude Fable 5.2
import assert from "node:assert/strict";
import type { PodAuth } from "@jeswr/pod-auth";
import type { AuthFixture, AuthProfile, ConformanceCase } from "./types.js";

async function status(response: Promise<Response>): Promise<number> {
  const result = await response;
  await result.body?.cancel();
  return result.status;
}

/** Every scenario gets its own browser profile; instances are signed out and released after. */
function scenario(
  id: string,
  run: (fixture: AuthFixture, profile: AuthProfile) => Promise<void>,
): ConformanceCase {
  return {
    id,
    requires: [],
    needs: ["auth"],
    async run(target) {
      const fixture = target.auth;
      assert(fixture, "Missing auth fixture");
      const undo = fixture.install();
      const opened: PodAuth[] = [];
      const source = fixture.profile();
      try {
        await run(fixture, {
          interactions: source.interactions,
          open() {
            const auth = source.open();
            opened.push(auth);
            return auth;
          },
        });
      } finally {
        try {
          // Revoke whatever the scenario left signed in; a failed revocation must not mask it.
          await opened
            .at(-1)
            ?.logout()
            .catch(() => undefined);
          for (const auth of opened) auth.dispose?.();
        } finally {
          undo();
        }
      }
    },
  };
}

const challenge = scenario("SC-AUTH-challenge-login-retry", async (fixture, profile) => {
  assert.equal(await status(fixture.anonymous(fixture.protectedUrl)), 401);
  const auth = profile.open();
  assert.equal(await auth.identity(), null);
  const events: string[] = [];
  auth.on("challenge", (event) => {
    assert.equal(event.url, fixture.protectedUrl);
    events.push("challenge");
  });
  auth.on("login", () => events.push("login"));
  // One call: the 401 is answered by a sign-in and the original request is retried.
  const response = await auth.fetch(fixture.protectedUrl);
  await response.body?.cancel();
  assert(response.ok, "The retried request must succeed");
  assert.deepEqual(events, ["challenge", "login"]);
  assert.equal(profile.interactions(), 1);
  const identity = await auth.identity();
  assert(identity);
  assert.equal(identity.protocol, fixture.expected.protocol);
  assert.equal(identity.webId, fixture.expected.webId);
  // The session is reused: no further prompt, and still no anonymous access.
  assert((await status(auth.fetch(fixture.protectedUrl))) < 300);
  assert.equal(profile.interactions(), 1);
  assert.equal(await status(fixture.anonymous(fixture.protectedUrl)), 401);
});

const restore = scenario("SC-AUTH-restore", async (fixture, profile) => {
  const first = profile.open();
  const identity = await first.login();
  assert.equal(profile.interactions(), 1);
  assert.deepEqual(
    (await first.remembered()).map(({ webId, issuer }) => ({ webId, issuer })),
    [{ webId: identity.webId, issuer: identity.issuer }],
  );
  first.dispose?.();
  // A reloaded page restores from the persisted session without any interaction.
  const reloaded = profile.open();
  const events: string[] = [];
  reloaded.on("restore", () => events.push("restore"));
  reloaded.on("login", () => events.push("login"));
  const restored = await reloaded.restore();
  assert(restored, "The persisted session must restore");
  assert.equal(restored.webId, identity.webId);
  assert.equal(restored.issuer, identity.issuer);
  assert.equal(restored.subject, identity.subject);
  assert.deepEqual(events, ["restore"]);
  assert.equal(profile.interactions(), 1, "Restore must not prompt");
  assert((await status(reloaded.fetch(fixture.protectedUrl))) < 300);
  assert.equal(
    profile.interactions(),
    fixture.reauthorizesAfterRestore ? 2 : 1,
    "Unexpected authorization after restore",
  );
  assert.equal((await reloaded.identity())?.protocol, fixture.expected.protocol);
});

const logout = scenario("SC-AUTH-logout", async (fixture, profile) => {
  const auth = profile.open();
  await auth.login();
  assert((await status(auth.fetch(fixture.protectedUrl))) < 300);
  const events: string[] = [];
  auth.on("logout", () => events.push("logout"));
  await auth.logout();
  assert.deepEqual(events, ["logout"]);
  assert.equal(await auth.identity(), null);
  assert.deepEqual(await auth.remembered(), []);
  // Nothing is left to restore, in this instance or after a reload.
  assert.equal(await auth.restore(), null);
  const reloaded = profile.open();
  assert.equal(await reloaded.restore(), null);
  assert.equal(await reloaded.identity(), null);
  assert.equal(profile.interactions(), 1, "Logout and restore must not prompt");
  assert.equal(await status(fixture.anonymous(fixture.protectedUrl)), 401);
});

const boundary = scenario("SC-AUTH-boundary", async (fixture, profile) => {
  const foreign = new URL(fixture.foreignUrl).origin;
  const before = fixture.credentialed(foreign);
  const auth = profile.open();
  // Signed out: a foreign challenge neither prompts nor signs in.
  assert.equal(await status(auth.fetch(fixture.foreignUrl)), 401);
  assert.equal(profile.interactions(), 0);
  assert.equal(await auth.identity(), null);
  // Signed in: the session's credentials still never leave the boundary.
  await auth.login();
  assert((await status(auth.fetch(fixture.protectedUrl))) < 300);
  assert.equal(await status(auth.fetch(fixture.foreignUrl)), 401);
  assert.equal(await status(auth.fetch(fixture.foreignUrl, { method: "PUT", body: "leak" })), 401);
  assert.equal(profile.interactions(), 1);
  assert.equal(fixture.credentialed(foreign), before, "Credentials reached a foreign host");
  assert(fixture.credentialed(new URL(fixture.protectedUrl).origin) > 0);
});

/** 401 → login → retry, restore, logout and the credential boundary (ADR-009 D4). */
export const authCases: readonly ConformanceCase[] = [challenge, restore, logout, boundary];
