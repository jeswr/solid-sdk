// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6.2 Sol
import { type Core, liveCore, type SampleFn, scriptedCore } from "./core.js";
import { Engine, type EngineOptions, StoppedError } from "./engine.js";

export class Session {
  readonly engine: Engine;
  #live?: Core;
  #queue: Promise<void> = Promise.resolve();

  constructor(options: EngineOptions = {}) {
    this.engine = new Engine(options);
  }

  enableLive(sample: SampleFn): void {
    this.#live = liveCore(sample, this.engine.testReal);
    this.engine.setLiveAvailable(true);
  }

  #run(
    chatId: string,
    signal: AbortSignal,
    task: (tools: ReturnType<Engine["tools"]>) => Promise<unknown>,
    takeInstruction?: () => string | undefined,
    live = false,
  ): Promise<void> {
    const { engine } = this;
    const run = this.#queue.then(async () => {
      await engine.waitForQuestion(signal);
      const state = engine.getState();
      if (signal.aborted || state.readOnly || state.stopped || state.needsSetup || state.pending)
        return;
      if (!engine.beginTurn(live)) return;
      try {
        let complete!: () => void;
        const stopped = new Promise<void>((resolve) => {
          complete = resolve;
        });
        signal.addEventListener("abort", complete, { once: true });
        try {
          // Let the core apply each tool result before yielding to IndexedDB. The turn
          // drains persistence below, and the handover can flush the whole projection.
          await Promise.race([task(engine.tools(chatId, signal, takeInstruction, false)), stopped]);
        } finally {
          signal.removeEventListener("abort", complete);
        }
      } catch (error) {
        if (!signal.aborted && !(error instanceof StoppedError)) engine.reportError(error);
      } finally {
        engine.endTurn(signal);
        await engine.flushPersistence();
      }
    });
    this.#queue = run.catch(() => undefined);
    return run;
  }

  async send(input: string, onAccepted?: () => void): Promise<void> {
    const text = input.trim();
    if (!text) return;
    const { engine } = this;
    const signal = engine.signal;
    await engine.ready;
    const { activeChat, core } = engine.getState();
    const live = core === "live" ? this.#live : undefined;
    if (engine.testReal && !live) return;
    let instruction = live ? undefined : text;
    const takeInstruction = () => {
      const pending = instruction;
      instruction = undefined;
      return pending;
    };
    await this.#run(
      activeChat,
      signal,
      async (tools) => {
        const history = (
          engine.getState().chats.find(({ id }) => id === activeChat)?.messages ?? []
        )
          .flatMap((message) =>
            message.type === "text"
              ? [
                  {
                    role: message.role === "agent" ? ("assistant" as const) : ("user" as const),
                    content: message.text,
                  },
                ]
              : [],
          )
          .slice(-12);
        if (live) await engine.markLiveUsed();
        if (signal.aborted || !engine.push(activeChat, { type: "text", role: "user", text }))
          return;
        engine.rename(activeChat, text.length > 42 ? `${text.slice(0, 40).trimEnd()}…` : text);
        onAccepted?.();
        const plan = live ?? scriptedCore;
        await plan(
          {
            tools,
            signal,
            history,
            say: (answer) => {
              if (!signal.aborted) engine.say(activeChat, answer);
            },
            fallback: () => engine.setCore("scripted"),
          },
          text,
        );
        // A text-only reply still has a principal instruction to record.
        if (instruction !== undefined && !signal.aborted)
          await engine.recordInstruction(instruction);
      },
      takeInstruction,
      !!live,
    );
  }

  async choose(productId: string, variant: string, label: string): Promise<void> {
    const { engine } = this;
    const signal = engine.signal;
    await engine.ready;
    const chatId = engine.getState().activeChat;
    await this.#run(chatId, signal, (tools) => {
      engine.push(chatId, { type: "text", role: "user", text: label });
      return tools.buyProduct(productId, variant);
    });
  }
}
