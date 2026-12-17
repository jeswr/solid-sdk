// AUTHORED-BY Claude Sonnet 5.5
// AUTHORED-BY Claude Opus 5.5
import { checkOwnerOnly, checkOwnerOnlyAuto } from "@jeswr/pod-access";
import { addGrant } from "@jeswr/pod-access/roles";
import { expect, test } from "vitest";
import { container, text } from "../src/case-helpers.js";
import { cssTarget } from "../src/targets/css.js";

// Opt-in, socket-based: runs a real Community Solid Server 7.2.0 on a loopback port. It proves
// that an ordinary, discovered pod answers "private or exposed" without the caller knowing server
// internals or wrapping `features`: discovery classifies CSS's rel="acl" target as a WAC ACL
// (sst-2c9b), so the plain check and the auto check agree.
test("checkOwnerOnly and checkOwnerOnlyAuto answer private, then exposed once public read is granted", async () => {
  const running = await cssTarget.start();
  try {
    const folder = await container(running, `owner-only-${Date.now()}`);
    const note = await text(running.storage, folder);
    const options = { storage: running.storage, url: note.url, ownerWebId: running.webId };

    // Discovery alone names the model, so the plain check needs no explicit option.
    expect(running.storage.features.accessControl).toMatchObject({
      state: "available",
      detail: { model: "wac" },
    });
    expect(await checkOwnerOnly(options)).toMatchObject({ private: true });

    const before = await checkOwnerOnlyAuto(options);
    expect(before).toMatchObject({ private: true, detected: { model: "wac" } });
    // No own ACL yet: the root's default ACL decides.
    expect(before.decidedBy).toBe(
      before.detected.model === "wac" ? before.detected.accessDocument : "",
    );
    expect(before.evaluated.length).toBeGreaterThan(0);

    const granted = await addGrant(
      [note.url],
      { agent: { type: "public" }, role: "viewer", inherited: false, source: note.url },
      { fetch: running.fetch, root: running.root, webId: running.webId },
    );
    expect(granted.failed).toEqual([]);

    // Now publicly readable, the note answers the reactive (anonymous-first) HEAD with only the
    // anonymous WAC-Allow view, which is no WAC evidence: detection stays undecided, yet the
    // public grant the ACL shows is still reported (the evidence gate only withholds private).
    const after = await checkOwnerOnlyAuto(options);
    expect(after).toMatchObject({
      private: false,
      reasons: [{ subject: "public", modes: ["read"], reason: "non-owner" }],
      detected: { model: "undecided", reason: "no-wac-evidence" },
    });
    // The resource now has its own ACL, and that document decided.
    expect(after.decidedBy).toMatch(/\.acl$/);
    expect(after.decidedBy).not.toBe(before.decidedBy);

    // The discovered and explicit-option routes agree, and a wrong explicit model is a typed
    // error because the discovered model contradicts it.
    expect(await checkOwnerOnly(options)).toMatchObject({
      private: false,
      reasons: [{ subject: "public", modes: ["read"], reason: "non-owner" }],
    });
    expect(await checkOwnerOnly({ ...options, accessModel: "wac" })).toMatchObject({
      private: false,
    });
    await expect(
      checkOwnerOnly({ ...options, accessModel: "acp", acpDialect: "css" }),
    ).rejects.toMatchObject({ name: "OwnerOnlyConflictError", aspect: "model" });
  } finally {
    await running.stop();
  }
}, 120_000);
