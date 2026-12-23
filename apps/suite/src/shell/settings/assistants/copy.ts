// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
/** Something the person pastes; the page shows it beside the step with a Copy button. */
export interface StepValue {
  label: string;
  value: string;
}
export interface SetupStep {
  text: string;
  link?: { label: string; href: string };
  values?: readonly StepValue[];
}
export interface AssistantSetup {
  label: string;
  steps: readonly SetupStep[];
  use: string;
  help: { label: string; href: string };
}

/** The assistant's page then asks the same of everyone. */
const SIGN_IN: SetupStep = {
  text: "Paste your account ID when asked, sign in to your pod, read what the assistant may do, and choose Allow.",
};

/**
 * Menu names checked against each company's own help pages on 23 December 2026:
 * support.claude.com/en/articles/11175166, developers.openai.com/api/docs/guides/developer-mode
 * and learn.chatgpt.com/docs/extend/mcp. Check them again before changing a step.
 */
export function assistantSetup(
  url: string,
): Record<"claude" | "chatgpt" | "codex", AssistantSetup> {
  return {
    claude: {
      label: "Claude",
      steps: [
        {
          text: "Open Customize › Connectors in Claude. On a Team or Enterprise plan, an owner adds it first under Organization settings › Connectors, and you skip to Connect.",
          link: {
            label: "Open Claude's connectors",
            href: "https://claude.ai/customize/connectors",
          },
        },
        { text: "Choose Add, then Add custom connector." },
        { text: "Paste the assistant server address and choose Continue." },
        {
          text: "Name it My pod. Leave the sign-in method on OAuth and the other settings as they are.",
        },
        { text: "Choose Add, then Connect." },
        SIGN_IN,
      ],
      use: "In a chat, choose +, then Connectors, and turn on My pod. The Free plan allows one connector that you add yourself.",
      help: {
        label: "Claude's help page",
        href: "https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp",
      },
    },
    chatgpt: {
      label: "ChatGPT",
      steps: [
        {
          text: "Open Plugins in ChatGPT on the web.",
          link: { label: "Open ChatGPT's plugins", href: "https://chatgpt.com/plugins" },
        },
        { text: "Choose the plus button, then Add custom MCP server." },
        { text: "Name it My pod. Under Connection, paste the assistant server address." },
        { text: "Choose OAuth for authentication and leave the client details empty." },
        {
          text: "Read the warning and choose I understand and want to continue, then Create as a plugin.",
        },
        SIGN_IN,
      ],
      use: "In a chat, type @ and choose My pod. ChatGPT asks you before it changes anything. If you can't see Add custom MCP server, your plan or workspace doesn't offer it.",
      help: {
        label: "ChatGPT's help page",
        href: "https://developers.openai.com/api/docs/guides/developer-mode",
      },
    },
    codex: {
      label: "Codex",
      steps: [
        {
          text: "In the app or your code editor, open Settings › MCP servers and choose Add server.",
        },
        {
          text: "Name it my-pod, choose Streamable HTTP, and paste the assistant server address. Save, then choose Restart.",
        },
        { text: "Choose Authenticate." },
        SIGN_IN,
        {
          text: "In a terminal, run these two commands instead of the first three steps.",
          values: [
            {
              label: "Copy the command that adds your pod",
              value: `codex mcp add my-pod --url ${url}`,
            },
            { label: "Copy the command that signs in", value: "codex mcp login my-pod" },
          ],
        },
      ],
      use: "The app, the terminal and your code editor share this setup on the same computer. Codex on the web can't use it.",
      help: { label: "Codex's help page", href: "https://learn.chatgpt.com/docs/extend/mcp" },
    },
  };
}

/** Claude and ChatGPT connect from their own computers, and Claude only to the usual web port. */
export function hardToReach(url: string): boolean {
  const { hostname, port } = new URL(url);
  return (
    port !== "" ||
    !hostname.includes(".") ||
    /\.(?:local|localhost|internal|lan|home\.arpa)$/.test(hostname) ||
    /^(?:(?:10|127)\.\d+|192\.168|172\.(?:1[6-9]|2\d|3[01]))\.\d+\.\d+$/.test(hostname)
  );
}

export const LOOK_UPS = [
  "What's on my calendar tomorrow?",
  "What's due this week?",
  "What's Carol's number?",
  "Find my notes about the launch",
] as const;
export const CHANGES = [
  "Add milk to my shopping list",
  "Put the dentist in for Tuesday at 3:30",
  "Tick off the tax return",
  "Save this link",
] as const;
