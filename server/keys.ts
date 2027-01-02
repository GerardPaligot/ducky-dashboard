// The only place that makes a key of an agent and hands it over. An argument of a command
// is visible to the other accounts of the Mac, so the agent gets the path of a private file.
import { randomBytes, randomUUID } from "node:crypto";
import { lstatSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { withCommand } from "../shared/call.ts";
import { withoutOwnPlugin } from "../shared/harness.ts";
import { computerOf, type ComputerId } from "../shared/places.ts";
import { type DuckyCommand } from "./command.ts";
import { ComputerAway } from "./computers/away.ts";
import { type Computers } from "./computers/index.ts";
import { type Orchestrator } from "./orchestrators/index.ts";
import { openPrivate, quoted } from "./private-folder.ts";
import { NotStarted } from "./refusal.ts";

// The keys that no tool got yet.
const fresh = new Set<string>();

export function newKey() {
  const key = randomBytes(32).toString("base64url");
  fresh.add(key);
  return key;
}

// It goes at the end, because the start of a message says that it is of Ducky.
export const aboutKeys =
  '\n\nThe keys of Ducky: each file after `-H "@` above holds a key, and `curl` reads the header from it. Use these commands as they are. Never open, show, copy or change such a file, and never write its key in a command. What is said above about a key counts for its file too. If `curl` cannot open a file, its key is over: send nothing more with it, and say so in your answer.';

// Only for an agent on another computer.
const aboutSocket =
  " Ducky runs on another computer. If `curl` cannot connect, wait one minute and run the same command again, for 30 minutes at most. Each call to Ducky needs the same `--unix-socket` and `-H \"@<file>\"`, also a POST with 'the same header' and the link to an answer.";

// In the place of both when the prompt has the command of Ducky.
export const aboutCommand = (command: string) =>
  `\n\nThe command of Ducky: \`"${command}" ask\` above calls Ducky, and each file after \`--key\` holds a key that it reads. Use these commands as they are. With \`--send\`, it sends the JSON of its standard input. To read a link of Ducky from an answer, put the link in the place of the path, and add \`> <file>\` for an image. Never open, show, copy or change such a file, and never write its key in a command. What is said above about a key counts for its file too. If the command cannot run or cannot read a file, send nothing more with it, and say so in your answer.`;

const aboutAway =
  " Ducky runs on another computer. If the command says that Ducky does not answer, wait one minute and run it again, for 30 minutes at most.";

const inAnotherForm =
  "A key of Ducky is in this prompt in a form that others could read. Nothing was started or sent. This is a mistake in Ducky.";
const notKept =
  "Ducky could not keep the key of this agent in a file that only your account can read. Nothing was started or sent. Check the free disk space, and the folder of the keys beside the database of Ducky.";

const notKeptThere = (name: string) =>
  `Ducky could not keep the key of this agent in a private file on ${name}. Nothing was started or sent. Check that ${name} answers and has free disk space.`;

const headerIn = (key: string) => `Authorization: Bearer ${key}`;
const headerOf = (key: string) => headerIn(key) + "\n";

const keysIn = (value: unknown) => {
  const text = JSON.stringify(value);
  return [...fresh].filter((key) => text.includes(key));
};

export type KeyFiles = {
  folder(): string | undefined; // undefined while there is none
  // With its twin on another computer. Rejects, and removes nothing, when the other computer does not answer.
  remove(path: string): Promise<void>;
  isHeld(path: string): boolean; // its start or its message is still under way
  guard(tool: Orchestrator): Orchestrator;
  close(): void;
};

export function openKeyFiles(
  dbPath?: string,
  computers?: Pick<Computers, "link" | "nameOf">,
  command?: Pick<DuckyCommand, "at">,
): KeyFiles {
  // Beside the database, and named after it, because two can share a folder.
  let folder = dbPath && resolve(dbPath.replace(/(\.sqlite)?$/, "-keys"));
  const held = new Set<string>();

  // Beside those of this Mac, in a folder with the ID of the computer.
  function there(path: string) {
    const computer = basename(dirname(path));
    if (!folder || dirname(dirname(path)) !== folder) return;
    const link = computers?.link(computer);
    const keys = link?.there()?.keys;
    return keys
      ? { computer, path: join(keys, basename(path)), link }
      : undefined;
  }

  // The file there first, because the one here says that it can still be there.
  async function removeOne(path: string) {
    if (folder && dirname(path) !== folder) {
      const far = there(path);
      if (!far) throw new ComputerAway(basename(dirname(path)));
      await far.link!.disk.remove(far.path);
    }
    rmSync(path, { force: true });
  }

  const remove = (paths: string[]) =>
    // One that stays goes later, when its computer answers.
    Promise.all(paths.map((path) => removeOne(path).catch(() => {})));

  // Adds the path to `written` before the write, so that a part of a file goes too.
  function write(key: string, written: string[], computer?: ComputerId) {
    folder ??= mkdtempSync(join(tmpdir(), "ducky-keys-"));
    openPrivate(folder);
    if (computer) openPrivate(join(folder, computer));
    const path = quoted(join(folder, computer ?? "", randomUUID() + ".header"));
    written.push(path);
    held.add(path);
    writeFileSync(path, headerOf(key), { flag: "wx", mode: 0o600 });
    if ((lstatSync(path).mode & 0o777) !== 0o600) throw Error();
    return path;
  }

  // What takes the place of the header in the command of the agent, and the file of the key
  // where the agent works.
  async function given(key: string, written: string[], computer?: ComputerId) {
    if (!computer) {
      const file = write(key, written);
      return { file, from: headerIn(key), to: "@" + file };
    }
    const far = there(write(key, written, computer));
    if (!far) throw Error();
    const { disk, there: known } = far.link!;
    const socket = quoted(known()!.socket);
    await disk.write(quoted(far.path), headerOf(key), 0o600);
    return {
      file: far.path,
      from: `-H "${headerIn(key)}"`,
      to: `--unix-socket "${socket}" -H "@${far.path}"`,
    };
  }

  async function hand<T>(
    prompt: string,
    // Where the agent works.
    computer: ComputerId | undefined,
    call: (prompt: string) => Promise<T>,
    args: (prompt: string) => unknown[],
  ) {
    prompt = withoutOwnPlugin(prompt);
    const keys = [...fresh].filter((key) => prompt.includes(key));
    if (!keys.length) return call(prompt);
    const written: string[] = [];
    try {
      let safe = prompt;
      let about = "";
      try {
        let usesCurl = false;
        for (const key of keys) {
          const { file, from, to } = await given(key, written, computer);
          const path = await command?.at(computer);
          const before = safe;
          if (path) safe = withCommand(safe, key, { command: path, file });
          if (path && safe !== before)
            about = aboutCommand(path) + (computer ? aboutAway : "");
          usesCurl ||= !path || safe.includes(from);
          // What is left of `curl`.
          safe = safe.replaceAll(from, () => to);
        }
        if (usesCurl) about = aboutKeys + (computer ? aboutSocket : "") + about;
      } catch {
        // Its error can name the path, so it stays here.
        await remove(written);
        throw new NotStarted(
          computer ? notKeptThere(computers!.nameOf(computer)) : notKept,
          true,
        );
      }
      if (keysIn(args(safe)).length) {
        await remove(written);
        throw new NotStarted(inAnotherForm);
      }
      let result: T;
      try {
        result = await call(safe + about);
      } catch (error) {
        // After another error, an agent can have the prompt.
        if (error instanceof NotStarted) await remove(written);
        else for (const key of keys) fresh.delete(key);
        throw error;
      }
      for (const key of keys) fresh.delete(key);
      return result;
    } finally {
      for (const path of written) held.delete(path);
    }
  }

  const guard = (tool: Orchestrator) =>
    new Proxy(tool, {
      get(target, name, receiver) {
        // The method is read at each call.
        if (name === "launch")
          return (...args: Parameters<Orchestrator["launch"]>) => {
            const [source, base, branch, input, ready] = args;
            return hand(
              input.prompt,
              computerOf(source.root),
              (prompt) =>
                target.launch(
                  ...([source, base, branch] as const),
                  ...([{ ...input, prompt }, ready] as const),
                ),
              (prompt) => [source, base, branch, { ...input, prompt }],
            );
          };
        if (name === "launchIn")
          return (...args: Parameters<Orchestrator["launchIn"]>) => {
            const [workspace, input, ready] = args;
            return hand(
              input.prompt,
              computerOf(workspace),
              (prompt) =>
                target.launchIn(workspace, { ...input, prompt }, ready),
              (prompt) => [workspace, { ...input, prompt }],
            );
          };
        if (name === "send")
          return (...[agent, text, ready]: Parameters<Orchestrator["send"]>) =>
            hand(
              text,
              computerOf(agent.id ?? ""),
              (prompt) => target.send(agent, prompt, ready),
              (prompt) => [agent, prompt],
            );
        // Absent for a tool that cannot answer, which callers look at.
        if (name === "reply" && target.reply)
          return async (
            ...args: Parameters<NonNullable<Orchestrator["reply"]>>
          ) => {
            if (keysIn(args).length) throw new NotStarted(inAnotherForm);
            const [agentId, questionId, answers] = args;
            // The tool finds the question with the IDs and the names, so they stay.
            return target.reply!(
              agentId,
              questionId,
              Object.fromEntries(
                Object.entries(answers).map(([name, text]) => [
                  name,
                  withoutOwnPlugin(text),
                ]),
              ),
            );
          };
        return Reflect.get(target, name, receiver);
      },
    });

  return {
    folder: () => folder,
    remove: removeOne,
    isHeld: (path) => held.has(path),
    guard,
    close() {
      // Without a database, nothing can use these files after this.
      if (!dbPath && folder) rmSync(folder, { recursive: true, force: true });
    },
  };
}
