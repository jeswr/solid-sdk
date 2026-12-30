// AUTHORED-BY Claude Opus 5.6
import { loadConversation } from "../flows/conversation.ts";
import { checkOrder, compareWithTrace } from "../flows/flow.ts";
import { graphOf } from "../flows/graph.ts";
import { checkFields, checkParts, checkRecorded, checkSources } from "../flows/messages.ts";
import { readTraces, replayTrace } from "../flows/traces.ts";
import type { Finding, Part } from "../model.ts";

/** Recorded messages that do not fit, each with the reason. One that fits again is a finding. */
const KNOWN: Readonly<Record<string, string>> = {
  "mortgage-main--one-proof-missing--commitments-agreement-credential valuer-agent":
    "the profile agreement-credential asks for two proofs, and the conversation knows no profile",
};

/** The messages, the conversation and the flows in RDF, compared with the text and the traces. */
const part: Part = {
  name: "flows",
  run(context) {
    const { data } = context;
    const model = loadConversation(data);
    const traces = readTraces(context);
    const recorded = checkRecorded(data, traces);
    const findings: Finding[] = [
      ...checkParts(context),
      ...checkFields(context),
      ...checkSources(context),
      ...recorded.findings,
    ];
    const notes: string[] = [];

    let sides = 0;
    const known = new Set<string>();
    for (const trace of traces)
      for (const { agent, misfit } of replayTrace(model, trace)) {
        sides++;
        if (!misfit) continue;
        const name = `${trace.name} ${agent}`;
        if (KNOWN[name]) known.add(name);
        else findings.push({ where: `${trace.name}[${misfit.seq}] ${agent}`, what: misfit.what });
      }
    for (const name of Object.keys(KNOWN))
      if (!known.has(name))
        findings.push({ where: name, what: "fits now, so take it off the list" });
    notes.push(
      `${traces.length} traces: ${recorded.messages} messages have the parts and fields of their kind, and ${sides - known.size} of ${sides} sides of a conversation fit`,
      ...[...known].map((name) => `does not fit: ${name}: ${KNOWN[name]}`),
    );

    for (const flow of graphOf(data).all("Flow")) {
      findings.push(...checkOrder(data, flow.value));
      const name = flow.texts("recordedIn")[0];
      if (!name) continue;
      const trace = traces.find((other) => other.name === name);
      if (!trace) {
        findings.push({ where: flow.value, what: `there is no trace ${name}` });
        continue;
      }
      const { findings: different, omitted } = compareWithTrace(data, flow.value, trace);
      findings.push(...different);
      notes.push(
        `"${flow.label}" is in ${name}${omitted.length ? `, and leaves out: ${omitted.join(", ")}` : ""}`,
      );
    }

    const engineOnly = new Map<string, string[]>();
    for (const node of [...graphOf(data).all("Guard"), ...graphOf(data).all("Transition")])
      for (const why of node.texts("engineOnly"))
        engineOnly.set(why, [...(engineOnly.get(why) ?? []), node.label]);
    for (const [why, names] of engineOnly)
      notes.push(`only the engine states ${names.join(", ")}: ${why}`);
    return { findings, notes };
  },
};
export default part;
