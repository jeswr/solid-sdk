// biome-ignore-all lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
// AUTHORED-BY Claude Opus 5.6
import { constants } from "fs";
import { lstat, mkdir, open } from "fs/promises";
import { homedir } from "os";
import { isAbsolute, join } from "path";
import { AwpError } from "./settings.js";

export const SERVICE = "jeswr-agent.service";

/** systemd runs the command itself, without a shell; its own `%`, `$` and quoting are escaped. */
function quoted(value: string): string {
  if (/\p{Cc}/u.test(value)) throw new Error("Invalid systemd value");
  return `"${value
    .replaceAll("\\", "\\\\")
    .replaceAll('"', '\\"')
    .replaceAll("%", "%%")
    .replaceAll("$", "$$$$")}"`;
}
/**
 * It is started again after a failure, more and more slowly up to every 15 minutes (systemd 254 or
 * newer; older ones keep to 30 seconds), and at most 100 times a day.
 */
export function systemdUnit(command: readonly string[]): string {
  if (!isAbsolute(command[0] ?? "")) throw new Error("systemd requires an absolute command");
  return `[Unit]
Description=Personal agent
StartLimitIntervalSec=86400
StartLimitBurst=100

[Service]
ExecStart=${command.map(quoted).join(" ")}
Restart=always
RestartSec=30
RestartSteps=5
RestartMaxDelaySec=900
UMask=0077
NoNewPrivileges=true

[Install]
WantedBy=default.target
`;
}

/** Confirmation precedes every change. Never starts the service or replaces an existing one. */
export async function installSystemd(options: {
  readonly command: readonly string[];
  readonly confirm: (prompt: string) => Promise<boolean>;
  readonly home?: string;
  readonly configHome?: string;
  readonly platform?: string;
}): Promise<boolean> {
  if ((options.platform ?? process.platform) !== "linux")
    throw new AwpError("awp install-systemd is for Linux. On a Mac, use awp install-launchd.");
  const xdg = options.configHome ?? process.env.XDG_CONFIG_HOME;
  const config = xdg && isAbsolute(xdg) ? xdg : join(options.home ?? homedir(), ".config");
  const directory = join(config, "systemd", "user");
  const path = join(directory, SERVICE);
  const body = systemdUnit(options.command);
  if (!(await options.confirm(`Create the service file ${path}?`))) return false;
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const stat = await lstat(directory);
  if (!stat.isDirectory() || stat.uid !== process.getuid?.() || stat.mode & 0o022)
    throw new AwpError(`Other people can change ${directory}, so nothing was installed.`);
  let file: Awaited<ReturnType<typeof open>>;
  try {
    file = await open(
      path,
      constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW,
      0o600,
    );
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST")
      throw new AwpError(
        `The service file already exists: ${path}. Delete it first to replace it.`,
      );
    throw error;
  }
  try {
    await file.writeFile(body, "utf8");
    await file.sync();
  } finally {
    await file.close();
  }
  return true;
}
