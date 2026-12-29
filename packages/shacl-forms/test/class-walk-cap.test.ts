// AUTHORED-BY Claude Fable 5.2
import { describe, expect, it, vi } from "vitest";

// Stand in for model-runtime's class walk so a single walk can be made to stop at its own
// per-walk cap. With the real limits no shapes graph reaches that cap, so the fail-closed
// branch in compileForm cannot be driven by input alone.
const walk = vi.hoisted(() => ({ reads: 0, answer: false }));
vi.mock("@jeswr/model-runtime", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@jeswr/model-runtime")>()),
  hasDatasetClass: (
    _doc: unknown,
    _subject: string,
    _required: readonly string[],
    budget: { reads: number },
  ): boolean => {
    budget.reads += walk.reads;
    return walk.answer;
  },
}));

const { compileForm, FormAdmissionError } = await import("../src/index.js");
const { LIMIT } = await import("../src/rdf.js");
const { graph, SHAPE } = await import("./helpers.js");

const compile = () => compileForm(graph("ex:Form a sh:NodeShape."), SHAPE);
const construct = (): string | undefined => {
  try {
    compile();
  } catch (error) {
    expect(error).toBeInstanceOf(FormAdmissionError);
    return (error as InstanceType<typeof FormAdmissionError>).construct;
  }
  return undefined;
};

describe("F5: implicit-class check at the per-walk cap", () => {
  it("rejects when one walk answers false after reading its whole cap", () => {
    Object.assign(walk, { reads: LIMIT.classWalk, answer: false });
    expect(construct()).toBe("class walk limit");
  });
  it("admits a walk that answers false below the cap", () => {
    Object.assign(walk, { reads: LIMIT.classWalk - 1, answer: false });
    expect(construct()).toBeUndefined();
  });
  it("still rejects an implicit class target and an exhausted shared budget", () => {
    Object.assign(walk, { reads: 1, answer: true });
    expect(construct()).toBe("implicit class target");
    Object.assign(walk, { reads: LIMIT.classReads + 1, answer: true });
    expect(construct()).toBe("class walk limit");
  });
});
