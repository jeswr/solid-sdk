// AUTHORED-BY Claude Opus 5.6
import { decidedBefore, loadConversation } from "../flows/conversation.ts";
import { checkOrder, compareWithTrace } from "../flows/flow.ts";
import { graphOf } from "../flows/graph.ts";
import { checkFields, checkParts, checkRecorded, checkSources } from "../flows/messages.ts";
import { observations, readTraces, replayTrace } from "../flows/traces.ts";
import type { Finding, Part } from "../model.ts";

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

    const { rules, unknown } = decidedBefore(data);
    findings.push(
      ...unknown.map((where) => ({ where, what: "is decided before, and is no ans:CheckRule" })),
    );
    let sides = 0;
    let misfits = 0;
    let unknownSubjects = 0;
    let unadmitted = 0;
    for (const trace of traces) {
      const seen = observations(trace);
      unadmitted += seen.unadmitted;
      findings.push(
        ...seen.unjoined.map(({ seq, agent }) => ({
          where: `${trace.name}[${seq}] ${agent}`,
          what: "admits a message that is not one recorded arrival",
        })),
      );
      for (const { agent, misfit, unchecked } of replayTrace(model, trace)) {
        sides++;
        unknownSubjects += unchecked;
        if (!misfit) continue;
        misfits++;
        findings.push({ where: `${trace.name}[${misfit.seq}] ${agent}`, what: misfit.what });
      }
    }
    notes.push(
      `${traces.length} traces: ${recorded.messages} messages have the parts and fields of their kind`,
      `${sides} sides of a conversation: ${misfits > 0 ? `${misfits} have a message that does not match one transition` : "each message that was released or admitted matches one transition"}${unknownSubjects > 0 ? `, and ${unknownSubjects} receipts about something else were not checked` : ""}. Who owes a delivery under an agreement is not recorded, and is chosen for each side so that it fits`,
      `the conversation is the phase that one side keeps, not the rule for admitting a message. ${rules.length} rules are decided before it, and only their existence is checked`,
      `not judged: ${unadmitted} received messages that no gate admitted, and every deadline. The recordings have the time when a message was made, not when it was admitted, and not the deadline of an offer`,
      "left out of the conversation: the rules of commitments 0.2 on the final answer and on the state of agreements, a change of an agreement, configuration proposals, standalone requests beside an open offer or an agreement (with challenges to such requests that were not admitted, and the retries), the reply after a failed integrity check, and performance outcomes. Deliveries and receipts are followed",
      "the flows show structured deliveries only",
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
      const { findings: different, omitted, unchecked } = compareWithTrace(data, flow.value, trace);
      findings.push(...different);
      notes.push(
        `"${flow.label}" is in ${name}${omitted.length ? `, and leaves out: ${omitted.join(", ")}` : ""}`,
        ...unchecked.map(({ where, what }) => `not checked in ${name}: ${what} (${where})`),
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
