// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06e)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06e-b)
import { expect, test } from "@playwright/test";

test("the browser host verifies mortgage evidence, blocks the add-on, and stops", async ({
  page,
}) => {
  await page.goto("/");
  const result = await page.evaluate(async () => {
    // Exercise Vite's browser resolution for the headless host before the UI cutover.
    const entry = "/src/engine/host/index.ts";
    const { EngineHost } = (await import(entry)) as typeof import("../src/engine/host/index.js");
    const encoder = new TextEncoder();
    const base64url = (bytes: ArrayBuffer | Uint8Array) =>
      btoa(Array.from(new Uint8Array(bytes), (byte) => String.fromCharCode(byte)).join(""))
        .replaceAll("+", "-")
        .replaceAll("/", "_")
        .replace(/=+$/, "");
    const keys = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, [
      "sign",
      "verify",
    ]);
    const publicKey = await crypto.subtle.exportKey("jwk", keys.publicKey);
    const { crv, kty, x, y } = publicKey;
    const kid = base64url(
      await crypto.subtle.digest("SHA-256", encoder.encode(JSON.stringify({ crv, kty, x, y }))),
    );
    const sign = async (bytes: Uint8Array, typ: string) => {
      const header = base64url(encoder.encode(JSON.stringify({ alg: "ES256", typ, kid })));
      const payload = `${header}.${base64url(bytes)}`;
      const signature = await crypto.subtle.sign(
        { name: "ECDSA", hash: "SHA-256" },
        keys.privateKey,
        encoder.encode(payload),
      );
      return `${payload}.${base64url(signature)}`;
    };
    const host = await EngineHost.create({ publicKey, sign, commit: "playwright", demoMode: true });
    await host.setMandate(host.mandateDraft());
    const sealed = (payload: object, typ: string) =>
      sign(encoder.encode(JSON.stringify(payload)), typ);
    const offers = await host.tools.compareLenders();
    const application = await host.tools.applyForDecision("org:north");
    const [faceAsk] = host.pending();
    if (faceAsk?.kind !== "face-check") throw new Error("Missing the face check approval");
    const face = await host.admitFaceCheck(
      await sealed(host.approvalDraft(faceAsk, "approve"), "awp-approval+jws"),
    );
    const [disclosure] = host.pending();
    if (disclosure?.kind !== "approval") throw new Error("Missing the evidence approval");
    const answer = await host.answer(
      disclosure,
      await sealed(host.approvalDraft(disclosure, "approve"), "awp-approval+jws"),
    );

    const purchase = await host.tools.buyProduct("p:roadrunner");
    const [payment] = host.pending();
    if (payment?.kind !== "approval") throw new Error("Missing the purchase approval");
    const stopped = await host.stop(
      await sealed(host.instructionDraft("stop"), "awp-principal-instruction+jws"),
    );
    const count = host.pending().length;
    const refusal = await host.tools.searchProducts("shoes").catch((error) => error.message);
    return {
      lenderCount: offers.length,
      application,
      face,
      mortgage: answer.mortgage,
      purchase,
      stop: stopped.disposition,
      count,
      refusal,
    };
  });

  expect(result).toMatchObject({
    lenderCount: 3,
    application: { status: "face-check" },
    face: { status: "approval" },
    mortgage: { status: "decided", decision: { lender: "org:north", binding: false } },
    purchase: { intervention: { outcome: "stop", reason: "not-authorised" } },
    stop: "local",
    count: 0,
    refusal: "stopped-by-principal",
  });
});
