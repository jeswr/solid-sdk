// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-21)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-42)
import type { AuthorizationResult, Authorize, EngineOpenOptions } from "../host/persist.js";
import type { ProductDetails } from "../host/product-view.js";
import type { CounterCheckpoint, CounterOperation, CounterStatus } from "../pod-counter.js";
import type { HostCommands, readHostView } from "./serve.js";

export type Catalogue = Readonly<Record<string, ProductDetails>>;
export type OpenOptions = Pick<EngineOpenOptions, "commit" | "demoMode" | "mode"> & {
  readonly podBinding?: string;
};
export type HostView = ReturnType<typeof readHostView>;
export type Command = keyof HostCommands;
export type CommandArgs<K extends Command> = Parameters<NonNullable<HostCommands[K]>>;
export type CommandResult<K extends Command> = Awaited<ReturnType<NonNullable<HostCommands[K]>>>;

type Call = {
  [K in Command]: {
    type: "call";
    id: number;
    command: K;
    args: CommandArgs<K>;
    verify: boolean;
  };
}[Command];

export type ToHost =
  | { type: "open"; id: number; options: OpenOptions }
  | Call
  | { type: "tab"; hidden: boolean; verificationOpen: boolean; takeOver?: boolean }
  | { type: "chat-flushed"; id: number; ok: boolean }
  | { type: "chat-confirmed"; id: number; status: "ready" | "busy" | "failed" }
  | { type: "verification"; id: number; result: AuthorizationResult }
  | { type: "pod-counter-result"; id: number; status: CounterStatus }
  | { type: "pod-counter-retired"; id: number; checkpoint?: CounterCheckpoint };

export interface Failure {
  readonly name: string;
  readonly message: string;
}

export type HostOutput =
  | { type: "state"; view: HostView }
  | { type: "result"; id: number; value: unknown }
  | { type: "error"; id: number; error: Failure };

export type FromHost =
  | (HostOutput & { sequence: number })
  | {
      type: "diagnostic";
      diagnostic: "securitypolicyviolation";
      effectiveDirective: string;
      blockedURI: string;
      disposition: SecurityPolicyViolationEvent["disposition"];
    }
  | { type: "flush-chat"; id: number; through: number }
  | { type: "confirm-chat-flush"; id: number }
  | { type: "flush-chat-done"; id: number }
  | { type: "verify"; id: number; callId: number; args: Parameters<Authorize> }
  | { type: "pod-counter"; id: number; operation: CounterOperation; checkpoint: CounterCheckpoint }
  | { type: "pod-counter-retire"; id: number };

export interface Endpoint<Incoming, Outgoing> {
  postMessage(message: Outgoing): void;
  addEventListener(type: "message", listener: (event: MessageEvent<Incoming>) => void): void;
}

export type HostEndpoint = Endpoint<ToHost, FromHost>;
export interface ClientEndpoint extends Endpoint<FromHost, ToHost> {
  addEventListener(type: "message", listener: (event: MessageEvent<FromHost>) => void): void;
  addEventListener(type: "error" | "messageerror", listener: () => void): void;
  terminate(): void;
}
