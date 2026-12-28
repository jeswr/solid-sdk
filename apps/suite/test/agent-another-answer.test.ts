// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import type { ConversationTurn } from "@jeswr/agent-model";
import { describe, expect, it } from "vitest";
import { ANOTHER_ANSWER, asksAnother, canAnswerAgain } from "@/apps/agent/lib/another-answer";

const turn = (role: "owner" | "agent", text: string, refersToProposal: string[] = []) =>
  ({ role, text, refersToProposal }) as unknown as ConversationTurn;

describe("another answer", () => {
  it("knows its own words", () => {
    for (const { words } of ANOTHER_ANSWER) expect(asksAnother(` ${words}\n`)).toBe(true);
    expect(asksAnother("Make that answer")).toBe(false);
  });
  it("is for the newest answer, once there is one", () => {
    const asked = turn("owner", "What's on this week?");
    const answer = turn("agent", "Two meetings.");
    expect(canAnswerAgain([asked, answer])).toBe(true);
    expect(canAnswerAgain([asked, answer, asked])).toBe(false);
    expect(canAnswerAgain([answer])).toBe(false);
    expect(canAnswerAgain([])).toBe(false);
  });
  it("is not for a request to approve, nor for a command", () => {
    const asked = turn("owner", "Tell Bob I am late");
    expect(canAnswerAgain([asked, turn("agent", "Here it is.", ["one.ttl"])])).toBe(false);
    expect(canAnswerAgain([asked, turn("agent", " ")])).toBe(false);
    for (const command of ["/remember I like tea", " /propose tell Bob", "/stop", "  /STOP "])
      expect(canAnswerAgain([turn("owner", command), turn("agent", "Yes.")])).toBe(false);
  });
});
