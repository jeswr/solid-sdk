// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
import {
  type AnswerModel,
  answerQuestion,
  buildGroundedPrompt,
  canFollow,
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
 * One single-question controller per pod session, with no durable history. A question can lean on
 * the one before it, and is then answered as the whole question that `answer.asked` gives.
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
  #waiting:
    | { noAi: boolean; online: boolean; leans: boolean; before: string | undefined }
    | undefined;
  /** The last whole question that had an answer, for "And the month before?". */
  #context: string | undefined;
  /** What the question on the page leant on, so that asking it again gives the same answer. */
  #leant: string | undefined;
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
    const { answer, question, scope, status } = this.#state;
    if (waiting) {
      // The question before it, which it may lean on.
      if (waiting.before) await this.ask(waiting.before, true, true);
      await this.ask(question, waiting.noAi, waiting.online, { scope, leans: waiting.leans });
    }
    // Read again: the answer on the page is made again from what is there now.
    else if (status === "answered")
      await this.ask(answer?.asked ?? question, true, true, { scope });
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
  /** Back to the start, with nothing asked. The next question stands by itself. */
  clear(): void {
    if (this.#disposed) return;
    this.#request.abort();
    this.#plan = undefined;
    this.#waiting = undefined;
    this.#context = undefined;
    this.#leant = undefined;
    this.#set({
      status: "idle",
      question: "",
      scope: undefined,
      answer: null,
      apps: [],
      written: null,
      sent: [],
      error: null,
    });
  }
  /** `leans`: it was typed after another question, and may be about the same as that one. */
  async ask(
    question: string,
    noAi: boolean,
    online: boolean,
    { scope, leans = false }: { scope?: string | undefined; leans?: boolean } = {},
  ): Promise<void> {
    if (this.#disposed) return;
    const q = question.trim();
    if (!q || q.length > MAX_QUESTION_CHARS) return;
    this.#request.abort();
    this.#request = new AbortController();
    this.#plan = undefined;
    const latest = (entry: string) =>
      [entry, ...this.#state.recent.filter((other) => other !== entry)].slice(0, RECENT);
    const { reading } = this.#state;
    if (!reading) {
      const { question: before } = this.#state;
      this.#waiting = {
        noAi,
        online,
        leans,
        before: !leans ? undefined : before === q ? this.#waiting?.before : before,
      };
      this.#set({ status: "preparing", question: q, scope, recent: latest(q) });
      return;
    }
    const clock = this.clock();
    const items = scope ? reading.items.filter(({ app }) => app === scope) : reading.items;
    const again = this.#state.answer !== null && q === this.#state.question;
    const after = leans ? (again ? this.#leant : this.#context) : undefined;
    this.#leant = after;
    const answer = answerQuestion(q, items, { ...clock, ...(after ? { after } : {}) });
    const whole = answer.asked ?? q;
    // Something that was not understood is nothing to go on from. After a slip in typing the
    // question before it still is, but not after going back to another.
    if (canFollow(answer)) this.#context = whole;
    else if (!leans) this.#context = undefined;
    this.#set({
      status: "answered",
      question: q,
      scope,
      answer,
      recent: latest(whole),
      written: null,
      sent: [],
      error: null,
      ...(scope ? {} : { apps: [...new Set(answer.sources.map(({ app }) => app))] }),
    });
    const model = noAi || this.demo || !online ? undefined : this.model;
    if (!model) return;
    const relevant = relevantItems(whole, items, clock);
    const prompt = buildGroundedPrompt(
      whole,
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
