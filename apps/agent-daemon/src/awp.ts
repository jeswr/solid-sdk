// biome-ignore-all lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
// AUTHORED-BY Claude Opus 5.6
import type { GatewayOptions } from "@jeswr/agent-model-gateway";
import { resolve } from "path";
import { modelBudget, PROVIDERS } from "./builtin-gateway.js";
import { createBuiltinHost, launchCommand } from "./builtin-host.js";
import { printCheck, runChecks } from "./checks.js";
import { type CliHost, type CliIo, hasConfiguredCli, runCli, runConfiguredCli } from "./cli.js";
import { clearDeadLease, createLocalState, leaseState, unsureLease } from "./local.js";
import type { Prompter } from "./prompter.js";
import { AgentHome, type AgentSettings, AwpError, DAILY_LIMIT } from "./settings.js";
import { runSetup } from "./setup.js";
import { installSystemd, SERVICE } from "./systemd.js";
import { dollars } from "./usage.js";

const HELP = `Your personal agent: it answers you in the Agent app, using what is in your pod.

  awp setup            Set up your agent, or change its settings
  awp doctor           Check that every part works
  awp run              Start your agent (Ctrl-C stops it)
  awp status           Say whether it is running
  awp halt             Stop it at once, even if your pod can't be reached
  awp resume           Undo awp halt, after you press Resume in the Agent app
  awp unlock           Tidy up after your agent was cut off, for example by a power cut
  awp install-launchd  Start it when you log in (Mac)
  awp install-systemd  Start it when you log in (Linux)

More: awp once, accounts, connectors, stats, audit, gate --help.
Add --dir <folder> before the command to keep an agent in a folder of its own.`;
const HOST_COMMANDS = [
  "run",
  "once",
  "halt",
  "resume",
  "status",
  "accounts",
  "connectors",
  "login",
  "stats",
  "audit",
  "install-launchd",
  "gate",
];

export interface AwpOptions {
  /** Opened only by setup, which refuses to run without a terminal. */
  readonly prompts: () => Prompter;
  /** Tests only: a scripted model provider. No setting, file or argument can choose it. */
  readonly modelFetch?: GatewayOptions["fetch"];
}

async function status(home: AgentHome, settings: AgentSettings, print: CliIo["print"]) {
  const lease = await leaseState(home.directory);
  const { halted } = await createLocalState(home.directory).status();
  print(
    {
      live: "Your agent is running.",
      unknown: "Your agent seems to be running.",
      dead: "Your agent isn't running. It was cut off last time: run awp unlock, then awp run.",
      none: "Your agent isn't running. Start it with awp run.",
    }[lease],
  );
  if (halted)
    print(
      "It is stopped on this computer, so it won't answer or do anything. To undo that, press Resume in the Agent app, then run awp resume.",
    );
  print(`  You:     ${settings.ownerWebId}`);
  print(`  Pod:     ${settings.storageRoot}`);
  print(
    `  Model:   ${settings.model ? `${PROVIDERS[settings.model.provider].name} (${settings.model.name})` : "none yet"}`,
  );
  if (settings.model) {
    const limit = settings.dailyLimit ?? DAILY_LIMIT;
    const used = await modelBudget(home, settings, settings.model)
      .today()
      .catch(() => undefined);
    print(
      used
        ? `  Today:   ${used.requests} of ${limit.requests} model requests, about ${dollars(used.dollars)} of ${dollars(limit.dollars)}`
        : "  Today:   the record of model use can't be read, so the model isn't used",
    );
  }
  print(`  Folder:  ${home.directory}`);
}

/** The everyday commands in plain words; the rest go to the reference CLI unchanged. */
async function hostCommand(
  args: readonly string[],
  home: AgentHome,
  settings: AgentSettings,
  host: CliHost,
  io: CliIo,
): Promise<number> {
  const [command, ...rest] = args;
  switch (rest.length ? undefined : command) {
    case "run":
      io.print("Starting your agent. Press Ctrl-C to stop it.");
      await host.run(io.signal);
      io.print("Your agent has stopped.");
      return 0;
    case "once":
      await host.once(io.signal);
      io.print("Your agent answered anything that was waiting, and has finished.");
      return 0;
    case "halt":
      await host.halt();
      io.print(
        "Your agent is stopped on this computer. To undo that, press Resume in the Agent app, then run awp resume.",
      );
      return 0;
    case "resume": {
      let cleared: boolean;
      try {
        cleared = await host.resume();
      } catch (error) {
        if (error instanceof AwpError) throw error;
        throw new AwpError(
          "Your agent is still stopped. Press Resume in the Agent app first (that is what proves it's you), then run awp resume again.",
        );
      }
      io.print(
        cleared
          ? "Your agent can work again. Start it with awp run if it isn't running."
          : "Your agent wasn't stopped on this computer. If the Agent app says it is stopped, resume it there.",
      );
      return 0;
    }
    case "status":
      await status(home, settings, io.print);
      return 0;
    case "accounts":
      io.print("No accounts are connected. Your agent talks to you in the Agent app only.");
      return 0;
    case "install-launchd": {
      if (process.platform !== "darwin")
        throw new AwpError("awp install-launchd is for a Mac. On Linux, use awp install-systemd.");
      if (!(await host.install(io.confirm))) {
        io.print("Nothing was installed.");
        return 0;
      }
      io.print("Installed. It starts the next time you log in. To start it now:");
      // Text to copy; nothing here is run.
      io.print(
        `  launchctl bootstrap gui/${process.getuid?.() ?? ""} ~/Library/LaunchAgents/org.jeswr.agent.plist`,
      );
      return 0;
    }
  }
  if (command === "status" && rest.length === 1 && rest[0] === "--json")
    return runCli(["status"], host, io);
  return runCli(args, host, io);
}

/**
 * The `awp` command. A preload that configured its own host keeps every host command; otherwise
 * the built-in host runs from what `awp setup` saved. Only messages written for the person are
 * printed: any other failure is reported in general terms.
 */
export async function runAwp(
  input: readonly string[],
  io: CliIo,
  options: AwpOptions,
): Promise<number> {
  let args = [...input];
  let directory: string | undefined;
  if (args[0] === "--dir") {
    if (!args[1] || args[1].startsWith("-")) {
      io.print("Say which folder: awp --dir <folder> <command>");
      return 2;
    }
    directory = resolve(args[1]);
    args = args.slice(2);
  }
  const [command, ...rest] = args;
  try {
    if (hasConfiguredCli() && (command === undefined || HOST_COMMANDS.includes(command)))
      return await runConfiguredCli(args, io);
    if (command === "help" || command === "--help" || command === "-h") {
      io.print(HELP);
      return 0;
    }
    const own = ["setup", "doctor", "unlock", "install-systemd"].includes(command ?? "");
    if (!own && !HOST_COMMANDS.includes(command ?? "")) {
      // The word itself is not repeated: it may be a secret pasted in the wrong place.
      if (command !== undefined) io.print("That isn't an awp command.\n");
      io.print(HELP);
      return 2;
    }
    if (own && rest.length) {
      io.print(`awp ${command} takes nothing after it.`);
      return 2;
    }
    const home = new AgentHome(directory);
    if (command === "setup")
      return (await runSetup({
        home,
        prompts: options.prompts(),
        ...(options.modelFetch && { modelFetch: options.modelFetch }),
      }))
        ? 0
        : 1;
    // These two read a file or print help, and work before setup.
    if (
      rest.includes("--help") ||
      (command === "stats" && rest.includes("--ledger")) ||
      (command === "gate" && !rest.length)
    )
      return await runCli(command === "gate" ? ["gate", "--help"] : args, undefined, io);
    const settings = await home.requireSettings();
    if (command === "doctor") {
      const healthy = await runChecks(home, settings, printCheck(io.print), options.modelFetch);
      io.print(healthy ? "Everything works." : "Something needs fixing: see above.");
      return healthy ? 0 : 1;
    }
    if (command === "unlock") {
      const lease = await leaseState(home.directory);
      if (lease === "none") {
        io.print("There is nothing to tidy up. Start your agent with awp run.");
        return 0;
      }
      if (lease === "unknown") throw new AwpError(unsureLease(home.path("daemon.lock")));
      if (lease !== "dead")
        throw new AwpError("Your agent seems to be running, so nothing was changed.");
      const cleared = await clearDeadLease(home.directory, () =>
        io.confirm("Your agent isn't running any more. Tidy up so it can start again?"),
      );
      io.print(cleared ? "Done. Start your agent with awp run." : "Nothing was changed.");
      return 0;
    }
    if (command === "install-systemd") {
      if (!(await installSystemd({ command: launchCommand(home), confirm: io.confirm }))) {
        io.print("Nothing was installed.");
        return 0;
      }
      io.print("Installed. To start it now and whenever you log in:");
      io.print(`  systemctl --user enable --now ${SERVICE}`);
      return 0;
    }
    const host = createBuiltinHost({
      home,
      settings,
      say: io.print,
      ...(options.modelFetch && { modelFetch: options.modelFetch }),
    });
    return await hostCommand(args, home, settings, host, io);
  } catch (error) {
    io.print(
      error instanceof AwpError
        ? error.message
        : "Something went wrong, and nothing was allowed that you haven't approved. Run awp doctor to find out why.",
    );
    return 1;
  }
}
