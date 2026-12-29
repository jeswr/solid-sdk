// biome-ignore-all lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
// AUTHORED-BY Claude Opus 5.6
import { createInterface } from "readline/promises";
import { Writable } from "stream";
import type { Prompter } from "./prompter.js";
import { AwpError } from "./settings.js";

interface Terminal {
  readonly input: NodeJS.ReadStream;
  readonly output: NodeJS.WriteStream;
}

/** Ask at the terminal. Refused without one, so answers and secrets never come from a pipe. */
export function terminalPrompter(
  signal: AbortSignal,
  { input, output }: Terminal = { input: process.stdin, output: process.stdout },
): Prompter {
  if (!input.isTTY || !output.isTTY)
    throw new AwpError(
      "awp setup asks questions, so it has to run in a terminal window, not from a script.",
    );
  const print = (line: string) => {
    output.write(`${line}\n`);
  };
  async function question(text: string, hidden: boolean): Promise<string> {
    signal.throwIfAborted();
    // The line editor writes what is typed to its output: a hidden answer gets a silent one.
    const silent = new Writable({ write: (_chunk, _encoding, done) => done() });
    const terminal = createInterface({
      input,
      output: hidden ? silent : output,
      terminal: true,
      historySize: 0,
    });
    // Ctrl-C and Ctrl-D end setup; what was already answered is kept for the next run.
    const stopped = new AbortController();
    terminal.once("SIGINT", () => stopped.abort());
    terminal.once("close", () => stopped.abort());
    try {
      if (hidden) output.write(text);
      const answer = await terminal.question(hidden ? "" : text, {
        signal: AbortSignal.any([signal, stopped.signal]),
      });
      return answer.trim();
    } catch {
      throw new AwpError("Setup stopped. Run awp setup to carry on where you left off.");
    } finally {
      terminal.close();
      if (hidden) output.write("\n");
    }
  }
  return {
    print,
    async ask(text, suggestion) {
      const answer = await question(`${text}${suggestion ? ` [${suggestion}]` : ""} `, false);
      return answer || (suggestion ?? "");
    },
    secret: (text) => question(`${text} (it won't be shown) `, true),
    async confirm(text, suggestion) {
      for (;;) {
        const answer = await question(`${text} [${suggestion ? "Y/n" : "y/N"}] `, false);
        if (answer === "") return suggestion;
        if (/^y(es)?$/i.test(answer)) return true;
        if (/^no?$/i.test(answer)) return false;
        print("Please answer y or n.");
      }
    },
    async choose(text, options) {
      print(text);
      for (const [index, { label }] of options.entries()) print(`  ${index + 1}. ${label}`);
      for (;;) {
        const answer = await question(`Choose 1 to ${options.length} [1] `, false);
        const chosen = options[(answer === "" ? 1 : Number(answer)) - 1];
        if (chosen) return chosen.id;
        print(`Please type a number from 1 to ${options.length}.`);
      }
    },
  };
}
