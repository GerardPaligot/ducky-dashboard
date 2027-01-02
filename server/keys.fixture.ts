import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { commandBlank } from "../shared/call.ts";
import { aboutCommand } from "./keys.ts";
import { type Orchestrator } from "./orchestrators/index.ts";

// The prompt as it was before Ducky put its keys in files.
export const withKeys = (prompt: string) =>
  prompt
    .replace(aboutCommand("ducky"), "")
    .replace(
      /"ducky" ask (\S+(?: --send)?) --key "([^"]+\.header)"/g,
      (_, call: string, path: string) =>
        `"${commandBlank}" ask ${call} --key "${readFileSync(path, "utf8").trimEnd()}"`,
    );

const check = (prompt: string) => {
  assert.doesNotMatch(prompt, /Bearer [\w-]{43}/);
  return withKeys(prompt);
};

// A fake tool that reads the files, as the command does. It also refuses a prompt
// that has a key itself, so each test that starts an agent checks this rule.
export const reading = (tool: Orchestrator) =>
  new Proxy(tool, {
    get(target, name, receiver) {
      if (name === "launch")
        return async (...args: Parameters<Orchestrator["launch"]>) => {
          const [source, base, branch, input, ready] = args;
          return target.launch(
            ...([source, base, branch] as const),
            ...([{ ...input, prompt: check(input.prompt) }, ready] as const),
          );
        };
      if (name === "launchIn")
        return async (...args: Parameters<Orchestrator["launchIn"]>) => {
          const [workspace, input, ready] = args;
          const prompt = check(input.prompt);
          return target.launchIn(workspace, { ...input, prompt }, ready);
        };
      if (name === "send")
        return async (...args: Parameters<Orchestrator["send"]>) => {
          const [agent, prompt, ready] = args;
          return target.send(agent, check(prompt), ready);
        };
      return Reflect.get(target, name, receiver);
    },
  });
