// How a prompt tells an agent to call Ducky. This is the only text of a call.

type To = { address: string; key: string };

// Where the options that send stand: after the address, before it, or one on each side.
// Ducky refuses a planned launch whose prompt changed, so each prompt keeps its own order.
type Order = "after" | "before" | "around";

const json = '-H "Content-Type: application/json"';
const input = "--data @-";
const sending = `\`${json} ${input}\``;

const start = (key: string) => `curl -sS -H "Authorization: Bearer ${key}"`;

export const readCall = ({ address, key }: To, path: string) =>
  `${start(key)} ${address}${path}`;

export function sendCall({ address, key }: To, path: string, order: Order) {
  const to = address + path;
  const rest = {
    after: [to, json, input],
    before: [json, input, to],
    around: [json, to, input],
  }[order];
  return [start(key), ...rest].join(" ");
}

// What speaks of a call without repeating it.
export const sameCall = `the same command and ${sending}`;
export const postToSame = `to the same address with a POST, the same header and ${sending}`;
export const postThere = `with a POST to that address, the same header and ${sending}`;
export const onlyCurl = "`curl` to Ducky";

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// The same prompt with the command of Ducky in the place of `curl`, for the calls that have
// this key. A call in any other form stays as it is, and `curl` still works.
export function withCommand(
  prompt: string,
  key: string,
  { command, file }: { command: string; file: string },
) {
  const option = ` (?:${escaped(json)}|${escaped(input)}|http://127\\.0\\.0\\.1:\\d+/[a-z/-]+)`;
  const call = new RegExp(
    // A call ends with its line or its quote, so nothing after it is lost.
    `${escaped(start(key))}((?:${option}){1,3})(?=\`|\\n|$)`,
    "g",
  );
  const changed = prompt.replace(call, (whole, options: string) => {
    const count = (part: string) => options.split(part).length - 1;
    const [path, ...more] = [...options.matchAll(/:\d+(\/[a-z/-]+)/g)];
    const [types, inputs] = [count(json), count(input)];
    if (!path || more.length || types !== inputs || types > 1) return whole;
    return `"${command}" ask ${path[1]}${inputs ? " --send" : ""} --key "${file}"`;
  });
  if (changed === prompt) return prompt;
  const same = "the same command and `--send`";
  return changed
    .replaceAll(sameCall, same)
    .replaceAll(postToSame, "with " + same)
    .replaceAll(postThere, "with " + same)
    .replaceAll(onlyCurl, "the command of Ducky");
}
