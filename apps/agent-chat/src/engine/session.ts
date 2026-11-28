// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6.2 Sol
/** What the UI calls: send a message, choose a product. One task runs at a time. */
import { type Core, liveCore, type SampleFn, scriptedCore } from "./core.js";
import { Engine, type EngineOptions, type RunToken, StoppedError } from "./engine.js";
import { indexedDbStorage } from "./storage.js";

export class Session {
  readonly engine: Engine;
  private live: Core | undefined;
  private queue: Promise<void> = Promise.resolve();
  private readonly persistent: boolean;

  constructor(options: EngineOptions = {}) {
    const storage =
      options.storage ??
      (typeof window === "undefined" ? undefined : indexedDbStorage(options.demoMode === true));
    this.persistent = storage !== undefined;
    this.engine = new Engine({ ...options, storage });
  }

  enableLive(sample: SampleFn): void {
    this.live = liveCore(sample);
    this.engine.setLiveAvailable(true);
  }

  private run(chatId: string, task: (run: RunToken) => Promise<unknown>): Promise<void> {
    const run = this.engine.createRun();
    this.queue = this.queue
      .catch(() => undefined)
      .then(async () => {
        await this.engine.ready;
        if (run.signal.aborted || this.engine.getState().stopped) return;
        this.engine.setWorking(chatId);
        try {
          this.engine.checkRun(run);
          await task(run);
        } catch (error) {
          if (!(error instanceof StoppedError)) throw error;
        } finally {
          this.engine.setWorking();
          await this.engine.flushPersistence();
        }
      });
    return this.queue;
  }

  send(text: string): Promise<void> {
    const trimmed = text.trim();
    if (!trimmed) return Promise.resolve();
    if (this.persistent && !this.engine.getState().deviceKid)
      return this.engine.ready.then(() => this.send(trimmed));
    if (this.engine.getState().resetting) return Promise.resolve();
    const chatId = this.engine.getState().activeChat;
    this.engine.push(chatId, { type: "text", role: "user", text: trimmed });
    const core = this.engine.getState().core === "live" && this.live ? this.live : scriptedCore;
    return this.run(chatId, (run) => core(this.engine, chatId, trimmed, run));
  }

  choose(productId: string, variant: string, label: string): Promise<void> {
    if (this.persistent && !this.engine.getState().deviceKid)
      return this.engine.ready.then(() => this.choose(productId, variant, label));
    if (this.engine.getState().resetting) return Promise.resolve();
    const chatId = this.engine.getState().activeChat;
    this.engine.push(chatId, { type: "text", role: "user", text: label });
    return this.run(chatId, (run) => this.engine.buy(chatId, productId, variant, run));
  }
}
