// AUTHORED-BY Claude Opus 5.5
import { expect, it } from "vitest";
import { healthTimeline, projectHealthFacts } from "../src/index.js";
import { batch, claim, condition, other, owner } from "./helpers.js";

const assistant = "https://example.org/agents/assistant";

it("caps a self-report attributed to another agent at might; the owner's own stays definite", async () => {
  const view = projectHealthFacts(
    await batch([
      { ...claim("own", condition("Fictional own", "own")) },
      {
        ...claim("explicit-owner", condition("Fictional explicit", "explicit")),
        attributed_to: owner,
      },
      {
        ...claim("assistant", condition("Fictional assistant", "assistant")),
        attributed_to: assistant,
      },
      {
        ...claim("mixed", condition("Fictional mixed", "mixed")),
        attributed_to: other,
      },
      {
        ...claim("documented", condition("Fictional documented", "documented")),
        epistemic: "Documented",
        attributed_to: assistant,
      },
    ]),
    { owner },
  );
  const belief = Object.fromEntries(view.facts.map((f) => [f.label, f.belief]));
  expect(belief).toEqual({
    "Fictional own": "definitely",
    "Fictional explicit": "definitely",
    "Fictional assistant": "might",
    "Fictional mixed": "might",
    // Documented status is not a self-report; its existing rule is unchanged.
    "Fictional documented": "definitely",
  });
});

it("gives an active timeline tone only to definite current facts", async () => {
  const view = projectHealthFacts(
    await batch([
      claim("definite", condition("Fictional definite", "definite")),
      {
        ...claim("hedged", condition("Fictional hedged", "hedged")),
        epistemic: "SelfReportedHedged",
      },
      {
        ...claim("mentioned", condition("Fictional mentioned", "mentioned")),
        epistemic: "Mentioned",
      },
      {
        ...claim("assistant", condition("Fictional assistant", "assistant")),
        attributed_to: assistant,
      },
    ]),
    { owner },
  );
  const tones = Object.fromEntries(
    healthTimeline(view, { now: "2026-11-12T12:00:00Z" }).condition.map((i) => [
      i.label,
      [i.belief, i.tone],
    ]),
  );
  expect(tones).toEqual({
    "Fictional definite": ["definitely", "active"],
    "Fictional hedged": ["might", "neutral"],
    "Fictional mentioned": ["mentioned", "neutral"],
    "Fictional assistant": ["might", "neutral"],
  });
});
