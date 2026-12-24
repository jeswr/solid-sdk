// AUTHORED-BY Claude Opus 5.6
/**
 * Every command and step this app asks someone to run on their agent's computer. They match the
 * `awp` program in apps/agent-daemon; change them here and every screen follows.
 */
export const AGENT_COMMANDS = {
  setup: "awp setup",
  run: "awp run",
  check: "awp doctor",
  resume: "awp resume",
} as const;
/** Shown wherever a command is, for someone who has never used one. */
export const WHERE_TO_TYPE =
  "Commands go in the Terminal app on that computer: paste one in and press Enter.";
export const AGENT_GUIDE = "https://github.com/jeswr/solid-sdk/tree/main/apps/agent-daemon#readme";

export interface SetupStep {
  title: string;
  body: string;
  command?: string;
  link?: { href: string; label: string };
  /** The step asks for the person's account address, so show it there to copy. */
  needsAddress?: boolean;
}
/** From nothing to a running agent. */
export const SETUP_STEPS: readonly SetupStep[] = [
  {
    title: "Put the agent on your computer",
    body: "Choose a computer that is usually on. Your agent only works while it is.",
    link: { href: AGENT_GUIDE, label: "Open the install guide" },
  },
  {
    title: "Answer a few questions",
    body: "Run this. It asks for your account address, signs in to your storage, and asks which AI to use. You can leave the AI out for now.",
    command: AGENT_COMMANDS.setup,
    needsAddress: true,
  },
  {
    title: "Start it",
    body: "Leave this running. You can close this page and come back whenever you like.",
    command: AGENT_COMMANDS.run,
  },
];
/** For an agent that has worked before and has gone quiet. */
export const RESTART_STEPS: readonly SetupStep[] = [
  {
    title: "Go to the computer it runs on",
    body: "Check that it is on and connected to the internet.",
  },
  {
    title: "Start your agent",
    body: "Run this and leave it running.",
    command: AGENT_COMMANDS.run,
  },
  {
    title: "Still nothing?",
    body: "This checks each part of the setup and says what needs fixing.",
    command: AGENT_COMMANDS.check,
  },
];
