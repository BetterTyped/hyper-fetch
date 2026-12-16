#!/usr/bin/env node
import { select } from "@inquirer/prompts";
import { Command } from "commander";
import { add } from "commands/add";
import { diff } from "commands/diff";
import { generate } from "commands/generate";
import { init } from "commands/init";
import { handleError } from "utils/handle-error";

import pkg from "../../package.json";

const program = new Command();

program.name("hyper-fetch").description("CLI for Hyper Fetch").version(pkg.version);

const commands = {
  init,
  add,
  generate,
  diff,
};

Object.values(commands).forEach((command) => {
  program.addCommand(command);
});

const main = async () => {
  try {
    let chosenCommand: string | undefined;

    if (process.argv[2] && Object.keys(commands).includes(process.argv[2])) {
      const command = commands[process.argv[2] as keyof typeof commands]!;
      chosenCommand = command.name();
    }

    if (!chosenCommand && process.argv[2]?.startsWith("-")) {
      // Flags like --help or --version are for commander, not for the command picker
      await program.parseAsync(process.argv);
    } else if (!chosenCommand) {
      chosenCommand = await select({
        message: "What do you want to do?",
        choices: program.commands.map((cmd) => ({
          name: cmd.name(),
          value: cmd.name(),
          description: cmd.description(),
        })),
      });
      await program.parseAsync([process.argv[0], process.argv[1], chosenCommand]);
    } else {
      await program.parseAsync([process.argv[0], process.argv[1], chosenCommand, ...process.argv.slice(3)]);
    }
  } catch (error) {
    handleError(error);
    if (error instanceof Error) {
      if (error.message.includes("User force closed the prompt")) {
        process.exit(0);
      }
    }
    process.exit(1);
  }
};

main();
