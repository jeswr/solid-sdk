// AUTHORED-BY Codex GPT-6.1-Sol
import type { CarriageProfile } from "./binding.js";

/** Single deployment-config default for DESIGN §3.2's footer (J2). */
export const AGENT_FOOTER =
  "— Sent by Jesse Wright's software agent · how to talk to it: https://jeswr.org/agent · spec: https://jeswr.org/agentic-web";
// Only email's provider byte limit is specified in the design. Other profiles use
// conservative local ceilings pending their binding tasks, not provider-limit claims.
const profile = (
  id: string,
  structured: CarriageProfile["structured"],
  footer: CarriageProfile["footer"],
  maxBytes: number,
  envelopeMediaType?: string,
): CarriageProfile =>
  Object.freeze({
    id,
    structured,
    footer,
    maxBytes,
    ...(envelopeMediaType ? { envelopeMediaType } : {}),
  });

/** Email covers Gmail, Graph mail and Google Workspace. */
export const EMAIL_MIME = profile(
  "email-mime/0.1",
  "mime-part",
  "required",
  25_000_000,
  "application/ld+json",
);
export const SLACK_METADATA = profile(
  "slack-metadata/0.1",
  "metadata-field",
  "required",
  64 * 1024,
  "application/ld+json",
);
export const MATRIX_CONTENT = profile(
  "matrix-event/0.1",
  "event-content",
  "required",
  64 * 1024,
  "application/ld+json",
);
export const TEAMS_CARD = profile(
  "teams-card/0.1",
  "metadata-field",
  "required",
  64 * 1024,
  "application/ld+json",
);
// AUTHORED-BY Claude Opus 5.5 (Brief 60-80d)
/** The reference A2A and MCP bindings carry the legacy signed serialization as a data copy. */
export const A2A_DATA_PART = profile(
  "a2a-data-part/1.0",
  "native",
  "none",
  64 * 1024,
  "application/vnd.answerable.signed+json",
);
export const MCP_STRUCTURED = profile(
  "mcp-tool/2026-07-28",
  "native",
  "none",
  64 * 1024,
  "application/vnd.answerable.signed+json",
);
/** Local full-request ceiling; Discord also limits content to 2000 and footer text to 2048 characters. */
export const DISCORD_FOOTER = profile(
  "discord-footer/0.1",
  "footer-url-only",
  "required",
  8 * 1024,
);
export const BLUESKY_FOOTER = profile("bluesky-footer/0.1", "footer-url-only", "required", 256);
export const MASTODON_FOOTER = profile("mastodon-footer/0.1", "footer-url-only", "required", 256);
export const TELEGRAM_FOOTER = profile("telegram-footer/0.1", "footer-url-only", "required", 256);
export const IMESSAGE_FOOTER = profile("imessage-footer/0.1", "footer-url-only", "required", 256);
export const SMS_FOOTER = profile("sms-footer/0.1", "footer-url-only", "required", 256);
// Bridged messages use the Matrix binding's local wire ceiling, not a remote provider limit.
export const SIGNAL_FOOTER = profile(
  "signal-footer/0.1",
  "footer-url-only",
  "required",
  MATRIX_CONTENT.maxBytes,
);
export const WHATSAPP_FOOTER = profile(
  "whatsapp-footer/0.1",
  "footer-url-only",
  "required",
  MATRIX_CONTENT.maxBytes,
);
/** Read-only proxies; zero bytes explicitly forbids rendering a send. */
export const LINKEDIN_READ_ONLY = profile("linkedin-read-only/0.1", "footer-url-only", "none", 0);
export const X_READ_ONLY = profile("x-read-only/0.1", "footer-url-only", "none", 0);
/** Local, structured loopback used by tests. */
export const DIRECT = profile(
  "direct-local/0.1",
  "native",
  "none",
  64 * 1024,
  "application/ld+json",
);
/** Every channel row in DESIGN §3.2; bindings remain separate implementations. */
export const CARRIAGE_PROFILES = Object.freeze({
  email: EMAIL_MIME,
  slack: SLACK_METADATA,
  matrix: MATRIX_CONTENT,
  teams: TEAMS_CARD,
  a2a: A2A_DATA_PART,
  mcp: MCP_STRUCTURED,
  discord: DISCORD_FOOTER,
  bluesky: BLUESKY_FOOTER,
  mastodon: MASTODON_FOOTER,
  telegram: TELEGRAM_FOOTER,
  imessage: IMESSAGE_FOOTER,
  sms: SMS_FOOTER,
  signal: SIGNAL_FOOTER,
  whatsapp: WHATSAPP_FOOTER,
  linkedin: LINKEDIN_READ_ONLY,
  x: X_READ_ONLY,
  direct: DIRECT,
});
