// The setup file: a project or a team as JSON, for another one. The service decides what the file
// can hold and what it changes. Here, it is only read and written.
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { type Command } from "./commands.ts";
import { confirmed } from "./confirm.ts";
import { Failed } from "./service.ts";
import { placeNear } from "./setup.ts";
import { clean } from "./clean.ts";

const wrong = (sentence: string) => new Failed(2, sentence);

const codeOf = (error: unknown) => (error as NodeJS.ErrnoException).code;

// A new file, that only the owner can read.
async function write(path: string, text: string) {
  try {
    await writeFile(path, text, { flag: "wx", mode: 0o600 });
  } catch (error) {
    throw new Failed(
      1,
      codeOf(error) === "EEXIST"
        ? `${clean(path)} is there already. Give the name of a new file.`
        : `The file ${clean(path)} could not be written. Check its folder.`,
    );
  }
}

async function readJson(path: string): Promise<unknown> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch {
    throw new Failed(1, `The file ${clean(path)} could not be read.`);
  }
  try {
    return JSON.parse(text);
  } catch {
    throw wrong(`The file ${clean(path)} is not JSON.`);
  }
}

const usage = `ducky setup export [file] [--project <name> | --team <name>]
      ducky setup apply <file> [--project <name> | --team <name>] [--prompts] [--json] [--confirm <code>]`;

export const setup: Command = {
  name: "setup",
  usage,
  about:
    "Writes the bots and the settings of a project or a team as JSON, or gives them to another one. The file has no account, path, task or key. Nothing deletes a bot.",
  example: "ducky setup export setup.json",
  answers:
    "export gives the file, or says where it is. apply says what will happen and gives the command that does it.",
  options: ["confirm", "json", "project", "prompts", "team"],
  kind: "owner",
  async run(given, tools) {
    const [word, file, ...more] = given.values;
    if (more.length) throw wrong("Give one file.");
    const path = file === undefined ? undefined : resolve(tools.folder, file);
    if (word === "export") {
      if (given.confirm || given.prompts)
        throw wrong("An export changes nothing, so it takes no such option.");
      const query = new URLSearchParams(
        Object.entries(await placeNear(given, tools)).filter(
          ([, value]) => value !== undefined,
        ),
      );
      // Only loaded here, because it needs much that no other command does.
      const { setupFile } = await import("../shared/schema/setup-file.ts");
      const answer = await tools
        .service()
        .readOwn("/api/setup/export?" + query, setupFile);
      const text = JSON.stringify(answer, null, 2);
      if (!path) return text;
      await write(path, text + "\n");
      return given.json
        ? JSON.stringify({ file: path })
        : `Wrote ${clean(path)}. Read it before you share it.`;
    }
    if (word !== "apply" || !path)
      throw wrong(
        "Write ducky setup export [file], or ducky setup apply <file>.",
      );
    const { project, team } = await placeNear(given, tools);
    return confirmed(given, tools, {
      action: "setup-apply",
      input: {
        file: await readJson(path),
        ...(team !== undefined && { team }),
      },
      projectId: project ?? null,
    });
  },
};
