// AUTHORED-BY Claude Opus 5.6
import { defineInterview } from "@jeswr/feedback-loop/interview";
import { z } from "zod";
import { questions } from "./guide";

const other = ["pod", "general", "comments"];
/** What this app decides. How answers are checked and the record is written is in the package. */
export const interview = defineInterview({
  // Part of the key that signs recording receipts, so it must not change.
  name: "solid-suite",
  title: "Pilot feedback",
  questions,
  pathways: { guided: "Guided interview", quick: "Quick note" },
  metadata: {
    version: { label: "Version", schema: z.string().max(100) },
    commit: { label: "Commit", schema: z.string().max(100) },
    userAgent: { label: "User agent", schema: z.string().max(1000) },
    walkthrough: { label: "Walkthrough", schema: z.array(z.string().max(60)).max(30) },
  },
  headline: [{ label: "Apps tried", id: "apps" }],
  sections: [
    {
      title: "Values and ladders",
      ids: [
        "values_control",
        "values_permissions",
        "values_stakeholders",
        "values_tradeoff",
        "values_ladders",
      ],
    },
    { title: "Critical incidents", ids: ["incident_best", "incident_stuck"] },
    { title: "Jobs to be done", ids: ["jobs_use", "jobs_replace", "jobs_hesitate"] },
    { title: "One change", ids: ["one_change"] },
    {
      title: "Context, task recall and comments",
      ids: (id) => /^(context_|recall_|seq_reason_)/.test(id) || other.includes(id),
    },
  ],
  labels: ({ answers }) =>
    Array.isArray(answers.apps) ? answers.apps.map((slug) => `app:${slug}`) : [],
  origins: (env) => [
    env.NEXT_PUBLIC_PUBLIC_SUITE_URL ?? "https://solid-suite.vercel.app",
    env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${env.VERCEL_PROJECT_PRODUCTION_URL}` : undefined,
  ],
  wrongOrigin: "Feedback is available from the suite's own pages only.",
});
