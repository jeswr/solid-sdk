// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
import { strictCitations } from "../clauses/prose.ts";
import { printedClauses } from "../ids.ts";
import type { Finding, Part } from "../model.ts";
import { SPECS } from "../names.ts";

// Threat model entries, external identifiers and bibliographic references also carry numbers.
const otherIdentifier = /^(?:(?:ADV|ASM|G|TH|CAIP|EIP|GPT|SHA|UTF)-\d+|(?:ESD-TR|JCS)-\d+-\d+)$/;

/** Check clause identifiers and ranges in the documents, including those with no clauses. */
const part: Part = {
  name: "citations",
  run(context) {
    const known = [...printedClauses(context)];
    const findings: Finding[] = [];
    let count = 0;
    const files = context.list(`${SPECS}/*.md`);
    for (const file of files) {
      const messages = new Set<string>();
      const ids = strictCitations(context.read(file), known, {
        other: (id) =>
          otherIdentifier.test(id) || (file.endsWith("/21-trust-roots.md") && /^K-[1-4]$/.test(id)),
        report: (message) => messages.add(message),
      });
      count += ids.length;
      for (const what of messages) findings.push({ where: file, what });
    }
    return { findings, notes: [`${count} clauses named in ${files.length} documents`] };
  },
};
export default part;
