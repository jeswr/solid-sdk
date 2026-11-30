// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-32c)
// Moved here from src/settlement/http.ts by Claude Opus 5.5: payment protocol bytes are
// foreign, and foreign bytes are parsed only in src/wire.
/** Bounded UTF-8 JSON with duplicate member names and non-finite numbers refused. */
import { Buffer } from "../platform/index.js";
export function strictJson(
  value: string | Uint8Array,
  maxBytes = 65_536,
  maxDepth = Infinity,
  maxNodes = Infinity,
): unknown {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) throw new Error("invalid size limit");
  const bytes = typeof value === "string" ? Buffer.from(value, "utf8") : value;
  if (bytes.length > maxBytes) throw new Error("JSON too large");
  const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  scanJson(text, maxDepth, maxNodes, true);
  return JSON.parse(text);
}

export function rejectDuplicateJsonMembers(text: string): void {
  scanJson(text, Infinity, Infinity, false);
}

/** Count JSON values and check member names before JSON.parse validates the complete syntax. */
function scanJson(text: string, maxDepth: number, maxNodes: number, finiteNumbers: boolean): void {
  const stack: (Set<string> | null)[] = [];
  let nodes = 0;
  function countValue() {
    if (++nodes > maxNodes) throw new Error("Expanded trace exceeds the node limit");
  }
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (char === "{" || char === "[") {
      countValue();
      if (stack.length >= maxDepth) throw new Error("Too many nested JSON levels");
      stack.push(char === "{" ? new Set() : null);
    } else if (char === "}" || char === "]") stack.pop();
    else if (char === '"') {
      const start = i++;
      let escaped = false;
      while (i < text.length) {
        if (text[i] === "\\") {
          escaped = true;
          i += 2;
        } else if (text[i] === '"') break;
        else i++;
      }
      const names = stack.at(-1);
      if (names) {
        let next = i + 1;
        while (/\s/.test(text[next] ?? "")) next++;
        if (text[next] === ":") {
          const key: string = escaped
            ? JSON.parse(text.slice(start, i + 1))
            : text.slice(start + 1, i);
          if (names.has(key)) throw new Error("duplicate JSON member");
          names.add(key);
          i = next;
          continue;
        }
      }
      countValue();
    } else if (char === "t" || char === "f" || char === "n") {
      countValue();
      i += char === "f" ? 4 : 3;
    } else if (char === "-" || (char !== undefined && char >= "0" && char <= "9")) {
      countValue();
      const start = i;
      while (/[0-9.eE+-]/.test(text[i + 1] ?? "")) i++;
      if (finiteNumbers && Math.abs(Number(text.slice(start, i + 1))) === Infinity)
        throw new Error("non-finite JSON number");
    }
  }
}
