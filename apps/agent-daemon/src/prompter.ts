// AUTHORED-BY Claude Opus 5.6

/** How setup talks to a person. Tests supply answers; the terminal is in terminal.ts. */
export interface Prompter {
  print(line: string): void;
  ask(question: string, suggestion?: string): Promise<string>;
  /** Typed without being shown. The answer is never printed, logged or suggested again. */
  secret(question: string): Promise<string>;
  confirm(question: string, suggestion: boolean): Promise<boolean>;
  choose<T extends string>(
    question: string,
    options: readonly { readonly id: T; readonly label: string }[],
  ): Promise<T>;
}
