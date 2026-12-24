// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
import type { AnswerModel, GroundedPrompt, PodItem } from "@jeswr/pod-ask";
import { describe, expect, it, vi } from "vitest";
import { AskModelError } from "../../src/apps/ask/lib/model";
import type { PodReading } from "../../src/apps/ask/lib/pod-items";
import { AskController, type AskOptions } from "../../src/apps/ask/state/controller";
import { setDateLocale } from "../../src/lib/dates";

const passport: PodItem = {
  url: "https://pod.example/wallet/passport#it",
  kind: "other",
  app: "wallet",
  title: "Passport",
  facts: [{ label: "expires", value: "2028-08-14", kind: "date" }],
};
const renew: PodItem = {
  url: "https://pod.example/notes/passport#it",
  kind: "note",
  app: "notes",
  title: "Passport photos",
  text: "The booth by the station takes good passport photos.",
};
const spent = (id: string, day: string, value: number): PodItem => ({
  url: `https://pod.example/money/${id}#it`,
  kind: "transaction",
  app: "money",
  title: "Corner Shop",
  date: `2026-${day}`,
  amount: { value: -value, currency: "GBP" },
  group: "Groceries",
});
const read = (items: PodItem[] = [passport, renew]): PodReading => ({
  items,
  limited: false,
  inboxUnidentified: false,
});
const create = (options: AskOptions = {}) =>
  new AskController({ now: () => new Date("2026-12-23T12:00:00Z"), timeZone: "UTC", ...options });
const question = "When does my passport expire?";
async function ready(options?: AskOptions, reading = read()) {
  const controller = create(options);
  await controller.ready(reading);
  return controller;
}
const model = (answer: AnswerModel["answer"]) => ({ answer: vi.fn(answer) });

describe("answers made in the browser", () => {
  it("answers from the items, with the question, its sources and other questions", async () => {
    const controller = await ready({ owner: "Alice Wilder" });
    const listener = vi.fn();
    const stop = controller.subscribe(listener);
    await controller.ask(`  ${question} `, true, true);
    expect(controller.getSnapshot()).toMatchObject({
      status: "answered",
      question,
      recent: [question],
      written: null,
      sent: [],
      apps: ["wallet"],
      answer: { kind: "fact", text: "“Passport” expires on Monday 14 August 2028." },
    });
    expect(controller.getSnapshot().examples).toContain("When does “Passport” expire?");
    expect(listener).toHaveBeenCalled();
    stop();
    listener.mockClear();
    await controller.ask("passport", true, true);
    expect(listener).not.toHaveBeenCalled();
  });
  it("writes dates in the language and clock chosen in Settings", async () => {
    setDateLocale("en-US");
    try {
      const controller = await ready();
      await controller.ask(question, true, true);
      expect(controller.getSnapshot().answer?.text).toBe(
        "“Passport” expires on Monday, August 14, 2028.",
      );
    } finally {
      setDateLocale(undefined);
    }
  });
  it("keeps eight recent questions, the latest first and each once", async () => {
    const controller = await ready();
    for (const word of ["a1", "b2", "c3", "d4", "e5", "f6", "g7", "h8", "i9", "e5"])
      await controller.ask(word, true, true);
    expect(controller.getSnapshot().recent).toEqual([
      "e5",
      "i9",
      "h8",
      "g7",
      "f6",
      "d4",
      "c3",
      "b2",
    ]);
  });
  it("limits an answer to one app and remembers which apps there were", async () => {
    const controller = await ready();
    await controller.ask("Tell me about passport photos", true, true);
    await controller.ask("passport", true, true);
    const { apps } = controller.getSnapshot();
    expect([...apps].sort()).toEqual(["notes", "wallet"]);
    await controller.ask("passport", true, true, { scope: "notes" });
    expect(controller.getSnapshot()).toMatchObject({ scope: "notes", apps });
    expect(controller.getSnapshot().answer?.sources).toEqual([renew]);
  });
  it("answers a question that leans on the one before it, and shows it whole", async () => {
    const controller = await ready({}, read([spent("a", "11-05", 40), spent("b", "10-05", 25)]));
    await controller.ask("How much did I spend on groceries last month?", true, true);
    expect(controller.getSnapshot().answer?.text).toContain("£40.00");
    await controller.ask("And the month before?", true, true, { leans: true });
    const whole = "How much did I spend on groceries in October?";
    expect(controller.getSnapshot()).toMatchObject({
      question: "And the month before?",
      answer: { asked: whole },
      recent: [whole, "How much did I spend on groceries last month?"],
    });
    expect(controller.getSnapshot().answer?.text).toContain("£25.00");
    // Read again, it is still about October, and not one month further back.
    await controller.ready(read([spent("b", "10-05", 30), spent("c", "09-05", 5)]));
    expect(controller.getSnapshot()).toMatchObject({ question: whole });
    expect(controller.getSnapshot().answer?.text).toContain("£30.00");
    // Chosen again, or opened from its address, a question never leans on another.
    await controller.ask("And the month before?", true, true);
    expect(controller.getSnapshot().answer?.asked).toBeUndefined();
    await controller.ask(whole, true, true);
    // What was not understood is nothing to go on from: the last answer still is.
    await controller.ask("unicorn astrophysics", true, true, { leans: true });
    await controller.ask("And the month before?", true, true, { leans: true });
    expect(controller.getSnapshot().answer?.text).toContain("£5.00");
    // The same words sent twice are the same question, not one month further back.
    await controller.ask("And the month before?", true, true, { leans: true });
    expect(controller.getSnapshot().answer?.text).toContain("£5.00");
    // Going back to something that was not understood leaves nothing to lean on.
    await controller.ask("unicorn astrophysics", true, true);
    await controller.ask("And the month before?", true, true, { leans: true });
    expect(controller.getSnapshot().answer?.asked).toBeUndefined();
  });
  it("answers a follow-up that was typed before the pod was read", async () => {
    const controller = create();
    await controller.ask("How much did I spend on groceries last month?", true, true);
    await controller.ask("And the month before?", true, true, { leans: true });
    // Sent twice.
    await controller.ask("And the month before?", true, true, { leans: true });
    await controller.ready(read([spent("a", "11-05", 40), spent("b", "10-05", 25)]));
    expect(controller.getSnapshot().answer).toMatchObject({
      asked: "How much did I spend on groceries in October?",
    });
  });
  it("starts again, with nothing for the next question to lean on", async () => {
    const controller = await ready({}, read([spent("a", "11-05", 40), spent("b", "10-05", 25)]));
    await controller.ask("How much did I spend on groceries last month?", true, true);
    controller.clear();
    expect(controller.getSnapshot()).toMatchObject({
      status: "idle",
      question: "",
      answer: null,
      recent: ["How much did I spend on groceries last month?"],
    });
    await controller.ask("And the month before?", true, true, { leans: true });
    expect(controller.getSnapshot().answer?.asked).toBeUndefined();
    controller.dispose();
    controller.clear();
    expect(controller.getSnapshot().status).toBe("answered");
  });
  it("ignores blank and oversized questions", async () => {
    const controller = await ready();
    await controller.ask("  ", true, true);
    await controller.ask("x".repeat(2001), true, true);
    expect(controller.getSnapshot().status).toBe("idle");
  });
  it("holds a question until the pod is read, then answers it", async () => {
    const controller = create();
    controller.progress({ read: 25, found: 80 });
    expect(controller.getSnapshot().progress).toEqual({ read: 25, found: 80 });
    await controller.ask(question, true, true, { scope: "wallet" });
    expect(controller.getSnapshot()).toMatchObject({
      status: "preparing",
      question,
      scope: "wallet",
    });
    await controller.ready(read());
    expect(controller.getSnapshot()).toMatchObject({
      status: "answered",
      scope: "wallet",
      answer: { kind: "fact" },
      progress: undefined,
    });
  });
  it("answers again from what is there now when the pod is read again", async () => {
    const controller = await ready();
    await controller.ask(question, true, true);
    await controller.ready(
      read([{ ...passport, facts: [{ label: "expires", value: "2030-01-02", kind: "date" }] }]),
    );
    expect(controller.getSnapshot().answer?.text).toContain("2 January 2030");
  });
  it("uses the clock and zone of the browser unless it is given others", () => {
    const { now, ...rest } = new AskController().clock();
    expect(Math.abs(now.getTime() - Date.now())).toBeLessThan(5000);
    expect(rest).toEqual({});
  });
  it("does nothing once it is disposed", async () => {
    const controller = await ready();
    await controller.ask(question, true, true);
    const last = controller.getSnapshot();
    controller.dispose();
    await controller.ask("passport", true, true);
    await controller.ready(read([]));
    controller.progress({ read: 1, found: 1 });
    controller.withoutModel();
    expect(controller.getSnapshot()).toBe(last);
  });
});

describe("a model that writes the answer", () => {
  it("sends nothing before consent, then only what was listed", async () => {
    let prompt: GroundedPrompt | undefined;
    const writer = model(async (value) => {
      prompt = value;
      return "It expires in August 2028 [1].";
    });
    const controller = await ready({ model: writer });
    await controller.ask(question, false, true);
    expect(writer.answer).not.toHaveBeenCalled();
    // The answer made in the browser is there meanwhile.
    expect(controller.getSnapshot()).toMatchObject({ status: "consent", answer: { kind: "fact" } });
    const { sent } = controller.getSnapshot();
    expect(sent.map(({ url }) => url)).toContain(passport.url);
    await controller.consent();
    expect(prompt?.passages.map(({ url }) => url)).toEqual(sent.map(({ url }) => url));
    expect(prompt?.passages[0]?.text).toContain("expires: 2028-08-14");
    expect(controller.getSnapshot()).toMatchObject({
      status: "answered",
      written: { sentences: [{ text: "It expires in August 2028.", unsupported: false }] },
    });
    // Consent lasts for the session.
    await controller.ask("passport photos", false, true);
    expect(writer.answer).toHaveBeenCalledTimes(2);
    expect(controller.getSnapshot().status).toBe("answered");
  });
  it("is not used for the demo, offline, without a source, or when it is turned off", async () => {
    const writer = model(async () => "x");
    for (const [options, noAi, online, asked] of [
      [{ demo: true }, false, true, question],
      [{}, false, false, question],
      [{}, true, true, question],
      [{}, false, true, "unicorn astrophysics"],
    ] as const) {
      const controller = await ready({ ...options, model: writer });
      await controller.ask(asked, noAi, online);
      await controller.consent();
      expect(controller.getSnapshot()).toMatchObject({ status: "answered", sent: [] });
    }
    expect(writer.answer).not.toHaveBeenCalled();
  });
  it("keeps the browser's answer when consent is refused or the model is turned off", async () => {
    const writer = model(async () => "x");
    const controller = await ready({ model: writer });
    controller.withoutModel();
    expect(controller.getSnapshot().status).toBe("idle");
    await controller.ask(question, false, true);
    controller.withoutModel();
    expect(controller.getSnapshot()).toMatchObject({ status: "answered", sent: [], written: null });
    await controller.consent();
    expect(writer.answer).not.toHaveBeenCalled();
  });
  it("says what went wrong, and keeps the browser's answer", async () => {
    for (const [error, code] of [
      [new AskModelError("rate-limited"), "rate-limited"],
      [new TypeError("fetch failed"), "network"],
    ] as const) {
      const controller = await ready({
        model: model(async () => {
          throw error;
        }),
      });
      await controller.ask(question, false, true);
      await controller.consent();
      expect(controller.getSnapshot()).toMatchObject({
        status: "error",
        error: code,
        answer: { kind: "fact" },
      });
    }
  });
  it("drops a late reply to a question that was replaced or abandoned", async () => {
    for (const fails of [false, true]) {
      const replies: (() => void)[] = [];
      const writer = model(
        () =>
          new Promise<string>((resolve, reject) => {
            replies.push(() => (fails ? reject(new Error("late")) : resolve("Late [1].")));
          }),
      );
      const controller = await ready({ model: writer });
      await controller.ask(question, false, true);
      const first = controller.consent();
      expect(controller.getSnapshot().status).toBe("answering");
      await controller.ask("passport photos", true, true);
      const kept = controller.getSnapshot();
      replies[0]?.();
      await first;
      expect(controller.getSnapshot()).toBe(kept);
      expect(kept.written).toBeNull();
    }
  });
});
