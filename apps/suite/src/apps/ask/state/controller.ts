// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
import {
  type AnswerModel,
  answerQuestion,
  buildGroundedPrompt,
  type GroundedAnswer,
  type GroundedPrompt,
  MAX_QUESTION_CHARS,
  type PodAnswer,
  type PodItem,
  parseGroundedAnswer,
  relevantItems,
  suggestQuestions,
} from "@jeswr/pod-ask";
import { dateLocale } from "@/lib/dates";
import { type AskErrorCode, AskModelError } from "../lib/model";
import { passageOf } from "../lib/passages";
import type { PodReading, ReadProgress } from "../lib/pod-items";

interface ModelPlan {
  model: AnswerModel;
  prompt: GroundedPrompt;
}
export interface AskOptions {
  /** The owner's name, so that "my" and "I" are not taken for somebody else. */
  owner?: string | undefined;
  model?: AnswerModel | undefined;
  demo?: boolean;
  now?: () => Date;
  timeZone?: string;
}
export interface AskState {
  /** `preparing`: asked before the pod was read; it is answered once it is. */
  status: "idle" | "preparing" | "consent" | "answering" | "answered" | "error";
  question: string;
  /** The app that the answer was limited to. */
  scope: string | undefined;
  /** Made in the browser from the items of the pod. A model's answer comes on top of it. */
  answer: PodAnswer | null;
  /** The apps that the answer from all of the pod came from, to choose one of them. */
  apps: readonly string[];
  /** Written by a model from `sent`, and nothing else. */
  written: GroundedAnswer | null;
  sent: readonly PodItem[];
  recent: readonly string[];
  /** Questions that this pod can answer. */
  examples: readonly string[];
  error: AskErrorCode | null;
  /** What was read; undefined while the pod is still being read for the first time. */
  reading: PodReading | undefined;
  progress: ReadProgress | undefined;
}

const RECENT = 8;

/**
 * One single-question controller per pod session; no conversation or durable history.
 * Every question is answered in the browser first. A model is an injected `AnswerModel`, there
 * is none today, and without one the consent and answering states are never entered.
 */
export class AskController {
  #state: AskState = {
    status: "idle",
    question: "",
    scope: undefined,
    answer: null,
    apps: [],
    written: null,
    sent: [],
    recent: [],
    examples: [],
    error: null,
    reading: undefined,
    progress: undefined,
  };
  #listeners = new Set<() => void>();
  #consented = false;
  /** The model call planned for the current question, if a model will answer it. */
  #plan: ModelPlan | undefined;
  #disposed = false;
  #request = new AbortController();
  /** How to answer the question that was asked while the pod was still being read. */
  #waiting: { noAi: boolean; online: boolean } | undefined;
  readonly model: AnswerModel | undefined;
  readonly demo: boolean;
  readonly #options: AskOptions;

  constructor(options: AskOptions = {}) {
    this.model = options.model;
    this.demo = options.demo ?? false;
    this.#options = options;
  }
  /** The moment and zone that dates in an answer are read by, and how they are written. */
  clock() {
    const { now, owner, timeZone } = this.#options;
    const locale = dateLocale();
    return {
      now: now?.() ?? new Date(),
      ...(timeZone ? { timeZone } : {}),
      ...(owner ? { owner } : {}),
      ...(locale ? { locale } : {}),
    };
  }
  /** Hand over what was read, and answer the question that was waiting for it. */
  async ready(reading: PodReading): Promise<void> {
    if (this.#disposed) return;
    const examples = suggestQuestions(reading.items, this.clock());
    this.#set({ reading, examples, progress: undefined });
    const waiting = this.#waiting;
    this.#waiting = undefined;
    const { question, scope, status } = this.#state;
    if (waiting) await this.ask(question, waiting.noAi, waiting.online, scope);
    // Read again: the answer on the page is made again from what is there now.
    else if (status === "answered") await this.ask(question, true, true, scope);
  }
  progress(progress: ReadProgress): void {
    if (!this.#disposed) this.#set({ progress });
  }
  getSnapshot = () => this.#state;
  subscribe = (listener: () => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };
  #set(patch: Partial<AskState>) {
    this.#state = { ...this.#state, ...patch };
    for (const listener of this.#listeners) listener();
  }
  async ask(question: string, noAi: boolean, online: boolean, scope?: string): Promise<void> {
    if (this.#disposed) return;
    const q = question.trim();
    if (!q || q.length > MAX_QUESTION_CHARS) return;
    this.#request.abort();
    this.#request = new AbortController();
    this.#plan = undefined;
    const recent = [q, ...this.#state.recent.filter((entry) => entry !== q)].slice(0, RECENT);
    const { reading } = this.#state;
    if (!reading) {
      this.#waiting = { noAi, online };
      this.#set({ status: "preparing", question: q, scope, recent });
      return;
    }
    const clock = this.clock();
    const items = scope ? reading.items.filter(({ app }) => app === scope) : reading.items;
    const answer = answerQuestion(q, items, clock);
    this.#set({
      status: "answered",
      question: q,
      scope,
      answer,
      recent,
      written: null,
      sent: [],
      error: null,
      ...(scope ? {} : { apps: [...new Set(answer.sources.map(({ app }) => app))] }),
    });
    const model = noAi || this.demo || !online ? undefined : this.model;
    if (!model) return;
    const relevant = relevantItems(q, items, clock);
    const prompt = buildGroundedPrompt(
      q,
      relevant.map((item) => passageOf(item, clock)),
    );
    // List exactly the sources the prompt keeps, so numbers and the disclosure match it.
    const kept = new Set(prompt.passages.map(({ url }) => url));
    const sent = relevant.filter(({ url }) => kept.has(url));
    if (!sent.length) return;
    const plan = { model, prompt };
    this.#plan = plan;
    this.#set({ sent });
    if (this.#consented) await this.#complete(plan);
    else this.#set({ status: "consent" });
  }
  async consent(): Promise<void> {
    const plan = this.#plan;
    if (!plan || this.#state.status !== "consent" || this.#disposed) return;
    this.#consented = true;
    await this.#complete(plan);
  }
  /** Keep to the answer that was made in the browser. */
  withoutModel(): void {
    if (this.#disposed || !this.#state.answer) return;
    this.#request.abort();
    this.#plan = undefined;
    this.#set({ status: "answered", written: null, sent: [], error: null });
  }
  async #complete({ model, prompt }: ModelPlan): Promise<void> {
    const request = this.#request;
    this.#set({ status: "answering" });
    try {
      const text = await model.answer(prompt, request.signal);
      if (request.signal.aborted || this.#disposed) return;
      this.#set({ status: "answered", written: parseGroundedAnswer(text, prompt.passages) });
    } catch (error) {
      if (request.signal.aborted || this.#disposed) return;
      this.#set({
        status: "error",
        error: error instanceof AskModelError ? error.code : "network",
      });
    }
  }
  dispose() {
    this.#disposed = true;
    this.#request.abort();
    this.#listeners.clear();
  }
}
