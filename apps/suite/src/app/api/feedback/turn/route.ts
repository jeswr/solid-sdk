// AUTHORED-BY Codex GPT-6.1-Sol
import { feedbackHandlers } from "@/feedback/server";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const handlers = feedbackHandlers({ env: process.env });
export function GET(request: Request) {
  return handlers.get(request);
}
export function POST(request: Request) {
  return handlers.turn(request);
}
export function OPTIONS(request: Request) {
  return handlers.options(request);
}
