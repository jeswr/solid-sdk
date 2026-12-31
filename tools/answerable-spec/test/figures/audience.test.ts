// AUTHORED-BY Codex GPT-6
import { describe, expect, it } from "vitest";
import { openContext } from "../../src/context.ts";
import { drawFigure } from "../../src/figures/figure.ts";
import {
  type Figure,
  type Flow,
  readFigures,
  readFlows,
  readRules,
  type Step,
} from "../../src/figures/read.ts";
import { AWP, NS } from "../../src/names.ts";

const { data } = openContext();
const source = readFlows(data).get(`${NS}flow/request-with-evidence`) as Flow;
const figure = readFigures(data).find((item) => item.flow === source.id) as Figure;
const rules = readRules(data);
const request = source.steps[0] as Step;
const parts = request.parts.filter(({ part }) =>
  [`${NS}message-part/header`, `${NS}message-part/content`].includes(part),
);

function draw(changes: Partial<Step>, box = false) {
  const step = {
    ...request,
    kind: `${AWP}kind/describe`,
    parts,
    label: "Which services?",
    ...changes,
  };
  const flow = {
    ...source,
    configuration: `${NS}config/public-read/0.1`,
    documents: [],
    steps: [step],
  };
  const depictions = box
    ? figure.depictions
        .filter((one) => one.of === step.id)
        .map((one) => ({
          ...one,
          label: step.label,
          parts: new Map(parts.map(({ part }) => [part, "Public services"])),
        }))
    : [];
  return drawFigure(
    { ...figure, message: box ? step.id : undefined, depictions, leavesOut: [], caption: "" },
    new Map([[flow.id, flow]]),
    rules,
    () => [],
  );
}

describe("the audience of a request", () => {
  it.each([
    {
      step: { from: undefined, signingKey: undefined },
      label: "Unsigned",
      words: "Unsigned public request (describe) to The office's agent",
    },
    {
      step: { from: undefined, signingKey: undefined, to: undefined, unrestricted: true },
      label: "Anyone",
      words: "Unsigned public request (describe) for anyone",
    },
    { step: { to: undefined, unrestricted: true }, label: "Anyone", words: "for anyone" },
    { step: { to: request.from }, label: "describe to self", words: "to itself" },
  ])("shows $words in a sequence", ({ step, label, words }) => {
    const drawn = draw(step);
    expect(drawn.svg?.screen).toContain(`>${label}`);
    expect(drawn.svg?.print).toContain("Which services?</text>");
    expect(drawn.markdown).toContain(words);
    expect(drawn.faults).toEqual([]);
  });

  it("labels an unsigned public request for anyone in a message box", () => {
    const drawn = draw(
      { from: undefined, signingKey: undefined, to: undefined, unrestricted: true },
      true,
    );
    expect(drawn.svg?.screen).toContain(">Unsigned public request<");
    expect(drawn.svg?.print).toContain(">Header for anyone<");
    expect(drawn.markdown).toContain("unsigned public request for anyone");
    expect(drawn.faults).toEqual([]);
  });
});
