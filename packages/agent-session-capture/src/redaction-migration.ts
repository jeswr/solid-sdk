// AUTHORED-BY Claude Opus 5.5
import { createNodeGuardedFetch } from "@jeswr/guarded-fetch/node";
import { type ChatRedactionReport, ChatWriter } from "@jeswr/solid-chat-interop";
import { createChatPodPort, createCliFetch, loadCliConfig } from "@jeswr/solid-mcp";
// biome-ignore lint/style/useNodejsImportProtocol: agent imports allow only bare package names or relative paths
import { homedir } from "os";
import type { CaptureOptions } from "./capture.js";

export interface RedactionMigrationOptions extends Pick<CaptureOptions, "home" | "env" | "fetch"> {
  /** Receives the content-free counts; defaults to one JSON line on stdout. */
  report?: (report: ChatRedactionReport) => void;
  /** Receives a fixed, content-free warning when the archive is not fully repaired;
   * defaults to one line on stderr. */
  warn?: (message: string) => void;
  /** With `--verbose`, receives JSON lines of two shapes, told apart by their key:
   * `{"progress":{"conversation":n,"of":total}}` before each conversation (sst-0ruv N4), and
   * `{"issue":"…","url":"…"}` per counted resource (sst-44ba). Defaults to stderr. The URL
   * names the owner's own pod resource. */
  detail?: (line: string) => void;
}

/** Never carries a URL, an ID or remote text. */
export const REDACTION_INCOMPLETE_MESSAGE =
  "redact-archive: the archive is NOT fully redacted. Resources counted in failed or conflicts still hold their original text; run it again.";

/** Printed when a conversation has too many equal-timestamp messages to be proven redacted;
 * it stays failed (and unverified) on every run until it is checked by hand. */
export const REDACTION_UNVERIFIED_MESSAGE =
  "redact-archive: a conversation has too many messages with one timestamp to be checked in full. Review it by hand (--verbose names it); it is reported as unverified on every run. Once reviewed, --allow-unverified exits 0 when nothing else failed.";

// AUTHORED-BY Claude Opus 5.5
/** Printed after a dry run when `tieRedacted` is above 0 (sst-0ruv N3): informational,
 * never a failure. */
export const REDACTION_TIE_MESSAGE =
  "redact-archive: some messages sharing a timestamp would be redacted beyond their stored order (counted in tieRedacted). Redaction cannot be undone: review them with --dry-run --verbose before a real run.";

// AUTHORED-BY Claude Opus 5.5
/** Printed after a real run when `tieRedacted` is above 0: the redaction is already written. */
export const REDACTION_TIE_DONE_MESSAGE =
  "redact-archive: some messages sharing a timestamp were redacted beyond their stored order (counted in tieRedacted). Redaction cannot be undone.";

// AUTHORED-BY Claude Opus 5.5
/** Printed when `notOwnerOnly` is above 0 (sst-44ba). Not a failure: those resources were
 * still redacted, so the exit status stays about redaction alone. */
export const REDACTION_NOT_OWNER_ONLY_MESSAGE =
  "redact-archive: some chats are readable by more than the owner (counted in notOwnerOnly). They were redacted anyway; review their access. Run with --verbose to list them.";

const FLAGS = ["--dry-run", "--verbose", "--allow-unverified"];

/**
 * Owner-run `solid-capture redact-archive [--dry-run] [--verbose] [--allow-unverified]`
 * (sst-5ax.39): re-redact titles and
 * messages stored before every chat save path redacted, and remove the duplicates that
 * replays left beside them. Uses the same MCP configuration and DPoP transport as imports.
 * Returns 1 on any failure, including a run that left a chat unchecked or unfixed
 * (`failed` or `conflicts` above 0: those resources still hold their original text),
 * without exposing content, credentials or remote errors.
 */
export async function runRedactionMigration(
  args: string[],
  options: RedactionMigrationOptions = {},
): Promise<0 | 1> {
  try {
    const [command, ...flags] = args;
    if (
      command !== "redact-archive" ||
      flags.some((flag) => !FLAGS.includes(flag)) ||
      new Set(flags).size !== flags.length
    )
      throw new Error("Invalid redaction arguments");
    const dryRun = flags.includes("--dry-run");
    const detail = flags.includes("--verbose")
      ? (options.detail ?? ((line) => process.stderr.write(`${line}\n`)))
      : undefined;
    const home = options.home ?? homedir();
    const config = await loadCliConfig(options.env ?? process.env, home);
    // A dry run only reads; a real run needs the writable configuration imports use.
    if ((!dryRun && config.readOnly) || !config.clientId || !config.webId)
      throw new Error("Redaction requires owner config");
    const transport =
      options.fetch ??
      createNodeGuardedFetch({
        allowLoopback: [config.podRoot, config.oidcIssuer, config.tokenUrl].some(
          (value) =>
            value !== undefined &&
            /^(?:localhost|127(?:\.\d{1,3}){3}|\[::1\])$/.test(new URL(value).hostname),
        ),
      });
    // Validate storage configuration before any request.
    new ChatWriter(createChatPodPort({ ...config, fetch: transport }));
    const writer = new ChatWriter(
      createChatPodPort({ ...config, fetch: await createCliFetch(config, transport) }),
    );
    const report = await writer.migrateRedaction({
      dryRun,
      // JSON escapes any control character a listed URL could carry.
      ...(detail
        ? {
            onIssue: ({ issue, url }) => detail(JSON.stringify({ issue, url })),
            // One line before each conversation shows where a slow run is (sst-0ruv N4).
            // Wrapped under "progress" so a consumer tells it from an issue line by key.
            onProgress: ({ conversation, of }) =>
              detail(JSON.stringify({ progress: { conversation, of } })),
          }
        : {}),
    });
    (options.report ?? ((value) => process.stdout.write(`${JSON.stringify(value)}\n`)))(report);
    const warn = options.warn ?? ((text) => process.stderr.write(`${text}\n`));
    if ((report.notOwnerOnly ?? 0) > 0) warn(REDACTION_NOT_OWNER_ONLY_MESSAGE);
    if ((report.tieRedacted ?? 0) > 0)
      warn(dryRun ? REDACTION_TIE_MESSAGE : REDACTION_TIE_DONE_MESSAGE);
    // The counts are printed either way. A conflict left its resource unredacted, so it is
    // a failure just like an unreadable one: a script must not read exit 0 as a clean archive.
    // Each unverified conversation is also one `failed` count (sst-0ruv N6): only other
    // failures and conflicts mean resources still hold their original text.
    // Fail closed: a count that is not a finite number (a missing field gives NaN, and
    // NaN > 0 is false) must never read as a clean archive.
    const { failed, unverified, conflicts } = report;
    if (![failed, unverified, conflicts].every(Number.isFinite)) {
      warn(REDACTION_INCOMPLETE_MESSAGE);
      return 1;
    }
    const incomplete = failed > unverified || conflicts > 0;
    if (incomplete) warn(REDACTION_INCOMPLETE_MESSAGE);
    if (unverified > 0) warn(REDACTION_UNVERIFIED_MESSAGE);
    if (incomplete) return 1;
    // An owner who reviewed the oversized tied runs by hand can acknowledge them. The flag is
    // blanket: it also accepts unverified conversations that appear after the review.
    return unverified > 0 && !flags.includes("--allow-unverified") ? 1 : 0;
  } catch {
    return 1;
  }
}
