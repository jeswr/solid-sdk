// AUTHORED-BY Claude Opus 5.6
import { createFeedbackHandlers } from "@jeswr/feedback-loop/collect";
import { interview } from "./interview";
import { buildPrompt } from "./prompt";

export const interviewer = { model: "claude-opus-5-5", prompt: buildPrompt(), maxTokens: 1500 };
export const feedbackHandlers = (
  options: Omit<Parameters<typeof createFeedbackHandlers>[0], "interview" | "interviewer">,
) => createFeedbackHandlers({ interview, interviewer, ...options });
