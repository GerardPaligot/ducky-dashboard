// A prompt that was approved when agents still called Ducky with `curl`. See `README.md` for
// when it goes.
import { commandBlank, readCall, sameCall, sendCall } from "../shared/call.ts";

const json = '-H "Content-Type: application/json"';
const input = "--data @-";
const sending = `\`${json} ${input}\``;

// What a prompt said of a call without repeating it.
const same = `the same command and ${sending}`;
const toSame = `to the same address with a POST, the same header and ${sending}`;
const there = `with a POST to that address, the same header and ${sending}`;
const onlyCurl = "`curl` to Ducky";

// The page still shows it in a prompt that was approved before.
export const oldAddress = "<address of Ducky>";

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const option = ` (?:${escaped(json)}|${escaped(input)}|(?:${escaped(oldAddress)}|http://127\\.0\\.0\\.1:\\d+)/[a-z/-]+)`;

// A call ends with its line or its quote, so nothing after it is lost.
const oldCall = new RegExp(
  `curl -sS -H "Authorization: Bearer ([^"\\n]+)"((?:${option}){1,3})(?=\`|\\n|$)`,
  "g",
);

// The same prompt with the command of Ducky, for every call or only for those with these keys.
// A call in any other form stays as it is.
export function asCommand(prompt: string, keys?: string[]) {
  const changed = prompt.replace(
    oldCall,
    (whole, key: string, options: string) => {
      if (keys && !keys.includes(key)) return whole;
      const count = (part: string) => options.split(part).length - 1;
      const [path, ...more] = [
        ...options.matchAll(/(?:>|:\d+)(\/[a-z/-]+)/g),
      ].map((found) => found[1]);
      const [types, inputs] = [count(json), count(input)];
      if (!path || more.length || types !== inputs || types > 1) return whole;
      return inputs ? sendCall(key, path) : readCall(key, path);
    },
  );
  return changed === prompt
    ? prompt
    : changed
        .replaceAll(same, sameCall)
        .replaceAll(toSame, "with " + sameCall)
        .replaceAll(there, "with " + sameCall)
        .replaceAll(onlyCurl, "the command of Ducky");
}

// Where each call had its options. The others had them after the address.
const order: Record<string, "before" | "around"> = {
  ...{ "/api/end": "before", "/api/split": "before" },
  ...{ "/api/own-bots/agent": "before", "/api/review-choice": "before" },
  "/api/branch": "around",
};

const newCall = new RegExp(
  `"${escaped(commandBlank)}" ask (/[a-z/-]+)( --send)? --key "([^"\\n]+)"`,
  "g",
);

// The same prompt for a version that only knows `curl`, as that version writes it itself.
export function asCurl(prompt: string) {
  const paths = [...prompt.matchAll(newCall)].map(([, path]) => path);
  const changed = prompt.replace(
    newCall,
    (_, path: string, sends: string | undefined, key: string) => {
      const to = oldAddress + path;
      const start = `curl -sS -H "Authorization: Bearer ${key}"`;
      if (!sends) return `${start} ${to}`;
      switch (order[path]) {
        case "before":
          return `${start} ${json} ${input} ${to}`;
        case "around":
          return `${start} ${json} ${to} ${input}`;
        default:
          return `${start} ${to} ${json} ${input}`;
      }
    },
  );
  if (changed === prompt) return prompt;
  const withSame = "with " + sameCall;
  return (
    paths.includes("/api/lead")
      ? changed.replaceAll(withSame, toSame)
      : paths.includes("/api/talk")
        ? changed.replaceAll(withSame, there)
        : changed
  )
    .replaceAll(sameCall, same)
    .replaceAll(
      "and the command of Ducky, to read",
      `and ${onlyCurl}, to read`,
    );
}
