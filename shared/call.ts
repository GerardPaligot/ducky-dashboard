// How a prompt tells an agent to call Ducky. This is the only text of a call.

// It stands for the command of Ducky where the agent works. Only the agent gets the real one.
export const commandBlank = "<command of Ducky>";

const call = (path: string, sends: string, key: string) =>
  `"${commandBlank}" ask ${path}${sends} --key "${key}"`;

export const readCall = (key: string, path: string) => call(path, "", key);

export const sendCall = (key: string, path: string) =>
  call(path, " --send", key);

// What speaks of a call without repeating it.
export const sameCall = "the same command and `--send`";

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// The same prompt with the command and the file of the key, for the calls that have this key.
// A text that only looks like a call stays as it is.
export const giveCommand = (
  prompt: string,
  key: string,
  { command, file }: { command: string; file: string },
) =>
  prompt.replace(
    new RegExp(
      `"${escaped(commandBlank)}" ask (/[a-z/-]+)( --send)? --key "${escaped(key)}"`,
      "g",
    ),
    (_, path: string, sends = "") =>
      `"${command}" ask ${path}${sends} --key "${file}"`,
  );
