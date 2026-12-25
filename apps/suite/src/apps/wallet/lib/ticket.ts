// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
/** The same labelled lines used by Wallet's pass importer. Other times may be boarding or closing times. */
const lines = {
  time: /^((?:time|starts?|departs?|departure)(?: time)?:[ \t]?(?:\d{4}-\d{2}-\d{2} )?)((?:[01]?\d|2[0-3]):[0-5]\d)$/im,
  seat: /^(Seat:[ \t]?)([^\r\n]*)$/im,
  gate: /^(Gate:[ \t]?)([^\r\n]*)$/im,
};
type Field = keyof typeof lines;
const labels = { time: "Time", seat: "Seat", gate: "Gate" };

export function readTicket(notes = "") {
  const value = (key: Field) => lines[key].exec(notes)?.[2] ?? "";
  return { time: value("time"), seat: value("seat"), gate: value("gate") };
}

/** Notes are the single source of truth. Preserve unrelated text and any date in an imported line. */
export function writeTicketField(notes: string, key: Field, value: string): string {
  const match = lines[key].exec(notes);
  if (!match) {
    if (!value) return notes;
    const newline = notes && !notes.endsWith("\n") ? "\n" : "";
    return `${notes}${newline}${labels[key]}: ${value}`;
  }
  const prefix = match[1] as string;
  const before = notes.slice(0, match.index);
  const after = notes.slice(match.index + match[0].length);
  if (value) return before + prefix + value + after;
  if (/\d{4}-\d{2}-\d{2} $/.test(prefix)) return before + prefix.trimEnd() + after;
  return after ? before + after.replace(/^\r?\n/, "") : before.replace(/\r?\n$/, "");
}
