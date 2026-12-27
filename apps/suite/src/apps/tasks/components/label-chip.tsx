// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY GPT-6.3 Astra
import { projectColourStyle } from "../lib/views/project-colours";

export function LabelDot({ colour }: { colour: string | undefined }) {
  return <span className="tsk-label-dot" style={projectColourStyle(colour)} aria-hidden="true" />;
}

export function LabelChip({ name, colour }: { name: string; colour: string | undefined }) {
  return (
    <span className="tsk-chip tsk-label-chip" dir="auto">
      <LabelDot colour={colour} />@{name}
    </span>
  );
}
