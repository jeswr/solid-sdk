// AUTHORED-BY Claude Opus 5.6
import { isHeading } from "@jeswr/solid-recipe";

export interface MethodStep {
  /** The part of the recipe this step starts or continues: "For the sauce". */
  part?: string | undefined;
  /** Only on the first step of a part. */
  heading?: string | undefined;
  text: string;
}
/** The method as steps to do, with "For the sauce:" lines turned into headings for what follows. */
export function methodSteps(instructions: readonly string[]): MethodStep[] {
  const steps: MethodStep[] = [];
  let part: string | undefined;
  let heading: string | undefined;
  for (const line of instructions) {
    if (isHeading(line)) {
      part = line.trim().slice(0, -1);
      heading = part;
      continue;
    }
    steps.push({ part, heading, text: line });
    heading = undefined;
  }
  return steps;
}
