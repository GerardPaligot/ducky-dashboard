// The only place that makes a key of an agent and hands it over. An argument of a command
// is visible to the other accounts of the Mac, so the agent gets the path of a private file.
import { randomBytes, randomUUID } from "node:crypto";
import {
  chmodSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { type Orchestrator } from "./orchestrators/index.ts";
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

const inAnotherForm =
  "A key of Ducky is in this prompt in a form that others could read. Nothing was started or sent. This is a mistake in Ducky.";
const notKept =
  "Ducky could not keep the key of this agent in a file that only your account can read. Nothing was started or sent. Check the free disk space, and the folder of the keys beside the database of Ducky.";

const keysIn = (value: unknown) => {
  const text = JSON.stringify(value);
  return [...fresh].filter((key) => text.includes(key));
};

export type KeyFiles = {
  folder(): string | undefined; // undefined while there is none
  isHeld(path: string): boolean; // its start or its message is still under way
  guard(tool: Orchestrator): Orchestrator;
  close(): void;
};

export function openKeyFiles(dbPath?: string): KeyFiles {
  // Beside the database, and named after it, because two can share a folder.
  let folder = dbPath && resolve(dbPath.replace(/(\.sqlite)?$/, "-keys"));
  const held = new Set<string>();

  function remove(paths: string[]) {
    for (const path of paths)
      try {
        rmSync(path, { force: true });
      } catch {
        // Then there is no file to remove.
      }
  }

  // Adds the path to `written` before the write, so that a part of a file goes too.
  function write(key: string, written: string[]) {
    folder ??= mkdtempSync(join(tmpdir(), "ducky-keys-"));
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    const found = lstatSync(folder);
    if (!found.isDirectory() || found.uid !== process.getuid!()) throw Error();
    chmodSync(folder, 0o700);
    const path = join(folder, randomUUID() + ".header");
    // It goes between double quotes in a shell.
    if (/["$`\\\r\n]/.test(path)) throw Error();
    written.push(path);
    held.add(path);
    const header = `Authorization: Bearer ${key}\n`;
    writeFileSync(path, header, { flag: "wx", mode: 0o600 });
    if ((lstatSync(path).mode & 0o777) !== 0o600) throw Error();
    return path;
  }

  async function hand<T>(
    prompt: string,
    call: (prompt: string) => Promise<T>,
    args: (prompt: string) => unknown[],
  ) {
    const keys = [...fresh].filter((key) => prompt.includes(key));
    if (!keys.length) return call(prompt);
    const written: string[] = [];
    try {
      let safe = prompt;
      try {
        for (const key of keys)
          safe = safe.replaceAll(
            `Authorization: Bearer ${key}`,
            "@" + write(key, written),
          );
      } catch {
        // Its error can name the path, so it stays here.
        remove(written);
        throw new NotStarted(notKept, true);
      }
      if (keysIn(args(safe)).length) {
        remove(written);
        throw new NotStarted(inAnotherForm);
      }
      let result: T;
      try {
        result = await call(safe + aboutKeys);
      } catch (error) {
        // After another error, an agent can have the prompt.
        if (error instanceof NotStarted) remove(written);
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
              (prompt) =>
                target.launchIn(workspace, { ...input, prompt }, ready),
              (prompt) => [workspace, { ...input, prompt }],
            );
          };
        if (name === "send")
          return (...[agent, text, ready]: Parameters<Orchestrator["send"]>) =>
            hand(
              text,
              (prompt) => target.send(agent, prompt, ready),
              (prompt) => [agent, prompt],
            );
        // Absent for a tool that cannot answer, which callers look at.
        if (name === "reply" && target.reply)
          return async (
            ...args: Parameters<NonNullable<Orchestrator["reply"]>>
          ) => {
            if (keysIn(args).length) throw new NotStarted(inAnotherForm);
            return target.reply!(...args);
          };
        return Reflect.get(target, name, receiver);
      },
    });

  return {
    folder: () => folder,
    isHeld: (path) => held.has(path),
    guard,
    close() {
      // Without a database, nothing can use these files after this.
      if (!dbPath && folder) rmSync(folder, { recursive: true, force: true });
    },
  };
}
