import { execFile, spawn } from "node:child_process";
import { type Signs } from "../shared/caller.ts";
import { createInterface } from "node:readline";
import { setTimeout as pause } from "node:timers/promises";
import { run, type Tools } from "./commands.ts";
import { Failed, openService } from "./service.ts";

// The output of a program, or nothing after a failure or 2 seconds.
const ask = (program: string, args: string[]) =>
  new Promise<string | undefined>((resolve) => {
    execFile(program, args, { timeout: 2000 }, (error, stdout) =>
      resolve(error ? undefined : stdout.trim()),
    );
  });

const tools: Omit<Tools, "signs"> = {
  service: (asking) => openService(process.env, asking),
  folder: process.cwd(),
  git: (...args) => ask("git", args),
  // The link is one argument, and no shell reads it. A browser can stay open after this.
  openLink(url) {
    const program = process.platform === "darwin" ? "open" : "xdg-open";
    const child = spawn(program, [url], { detached: true, stdio: "ignore" });
    child.on("error", () => {});
    child.unref();
  },
  terminal: !!process.stdin.isTTY && !!process.stdout.isTTY,
  say: (text) => void process.stdout.write(text + "\n"),
  ask: (question) =>
    new Promise((resolve) => {
      const lines = createInterface(process.stdin, process.stdout);
      lines.question(question, (answer) => {
        resolve(answer);
        lines.close();
      });
      lines.on("close", () => resolve(undefined));
    }),
  pause: async (milliseconds) => void (await pause(milliseconds)),
  async input(most) {
    const parts: Buffer[] = [];
    let size = 0;
    for await (const part of process.stdin) {
      parts.push(part);
      if ((size += part.length) > most) break;
    }
    return Buffer.concat(parts);
  },
};

// The command, for the arguments of this process.
export async function program(signs: () => Promise<Signs>) {
  // Who reads can stop early, such as `head`.
  process.stdout.on("error", (error: NodeJS.ErrnoException) =>
    process.exit(error.code === "EPIPE" ? undefined : 1),
  );

  try {
    const answer = await run(process.argv.slice(2), { ...tools, signs });
    if (typeof answer === "string") process.stdout.write(answer + "\n");
    else {
      process.stdout.write(answer.body);
      process.exitCode = answer.code;
    }
  } catch (error) {
    const isKnown = error instanceof Failed;
    process.stderr.write(
      (isKnown ? error.message : "The command failed. Try again.") + "\n",
    );
    process.exitCode = isKnown ? error.code : 1;
  }
}
