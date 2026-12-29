import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { promisify } from "node:util";
import { services } from "../../services/index.ts";

// The names are in lower case.
export type Headers = Map<string, string>;

export type Read = (
  command: string,
  args: string[],
  // Told what the service says next to an answer or a refusal, when its command shows it.
  heard?: (headers: Headers) => void,
) => Promise<unknown>;

// The same, where a service can choose the program and give it variables. Nothing else gets
// these.
export type Start = (
  command: string,
  args: string[],
  heard?: (headers: Headers) => void,
  as?: { file: string; env?: Record<string, string> },
) => Promise<unknown>;

const execute = promisify(execFile);

// A command can print the headers, an empty line and the body.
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

export const start: Start = async (command, args, heard, as) => {
  const { env, headers } = services.find((s) => s.runs(command)) ?? {};
  const included = headers?.(args);
  const bodyOf = (text: string) => {
    if (!included) return text;
    const { headers, body } = split(text);
    heard?.(headers);
    return body;
  };
  const { stdout } = await execute(
    as?.file ?? command,
    included ? [...args, ...included] : args,
    {
      cwd: homedir(),
      timeout: 18000,
      maxBuffer: 8388608,
      encoding: "utf8",
      env: { ...process.env, ...env, ...as?.env },
    },
  ).catch((error: unknown) => {
    if (error instanceof Error && "stdout" in error)
      error.stdout = bodyOf(String(error.stdout));
    throw error;
  });
  const body = bodyOf(stdout);
  // Some commands print nothing when they work.
  return body.trim() ? JSON.parse(body) : "";
};

export const run: Read = (command, args, heard) => start(command, args, heard);
