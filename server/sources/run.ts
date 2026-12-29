import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { services } from "../../services/index.ts";
import { repository } from "../config.ts";

// The names are in lower case.
export type Headers = Map<string, string>;

export type Read = (
  command: string,
  args: string[],
  // Told what GitHub says next to an answer or a refusal, when gh shows it.
  heard?: (headers: Headers) => void,
) => Promise<unknown>;

const execute = promisify(execFile);

// With --include, gh prints the headers, an empty line and the body.
function split(text: string) {
  const [head] = text.split(/\r?\n\r?\n/, 1);
  if (!head.startsWith("HTTP/")) return { headers: new Map(), body: text };
  const headers: Headers = new Map(
    head.split(/\r?\n/).flatMap((line) => {
      const colon = line.indexOf(":");
      return colon < 0
        ? []
        : [[line.slice(0, colon).toLowerCase(), line.slice(colon + 1).trim()]];
    }),
  );
  return { headers, body: text.slice(head.length).trim() };
}

export const run: Read = async (command, args, heard) => {
  const included = command === "gh" && args[0] === "api";
  const bodyOf = (text: string) => {
    if (!included) return text;
    const { headers, body } = split(text);
    heard?.(headers);
    return body;
  };
  const { runsIn } = services.find((s) => s.runs(command)) ?? {};
  const { stdout } = await execute(
    command,
    included ? [...args, "--include"] : args,
    {
      cwd: runsIn ? join(homedir(), runsIn) : repository,
      timeout: 18000,
      maxBuffer: 8388608,
      encoding: "utf8",
      env: {
        ...process.env,
        GH_PROMPT_DISABLED: "1",
        GH_NO_UPDATE_NOTIFIER: "1",
      },
    },
  ).catch((error: unknown) => {
    if (error instanceof Error && "stdout" in error)
      error.stdout = bodyOf(String(error.stdout));
    throw error;
  });
  const body = bodyOf(stdout);
  // Some commands, such as gh pr merge, print nothing when they work.
  return body.trim() ? JSON.parse(body) : "";
};
