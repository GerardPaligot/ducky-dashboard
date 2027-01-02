import { Failed } from "./service.ts";

const flags = [
  "all",
  "json",
  "prompts",
  "refine",
  "related",
  "send",
  "stdin",
  "wait",
] as const;
const named = [
  ...["account", "after", "bot", "computer", "confirm", "design", "idea"],
  ...["key", "merge", "model", "note", "project", "pull", "reasoning"],
  ...["team", "tool", "use", "where"],
] as const;
// Each of them can be given several times.
const lists = ["with", "without"] as const;

type Flag = (typeof flags)[number];
type Named = (typeof named)[number];
type List = (typeof lists)[number];
export type Option = Flag | Named | List;

// What the owner wrote after the name of a command.
export type Given = { values: string[] } & Partial<
  Record<Flag, true> & Record<Named, string> & Record<List, string[]>
>;

const isOne = <T extends string>(all: readonly T[], name: string): name is T =>
  (all as readonly string[]).includes(name);

// Options can stand anywhere, and `--` ends them. For a command that takes a text, its first
// value ends them too, so that a text cannot add one.
export function readArguments(
  args: string[],
  { options, text }: { options: readonly Option[]; text?: true },
): Given {
  const given: Given = { values: [] };
  const wrong = (sentence: string) => new Failed(2, sentence);
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--") {
      given.values.push(...args.slice(i + 1));
      break;
    }
    if (!arg.startsWith("-") || arg === "-") {
      given.values.push(arg);
      if (!text) continue;
      const rest = args.slice(i + 1);
      // Nobody wants it as the text, and what it asks for would be lost.
      const late = options.find((name) => rest.includes("--" + name));
      if (late) throw wrong(`Put --${late} before ${arg}.`);
      given.values.push(...rest);
      break;
    }
    const [whole, name, value] = /^--([a-z]+)(?:=(.*))?$/s.exec(arg) ?? [];
    if (!whole || !isOne(options, name))
      throw wrong(
        "This command does not have one of these options. ducky help lists them.",
      );
    if (!isOne(lists, name) && given[name] !== undefined)
      throw wrong(`Give --${name} only once.`);
    if (isOne(flags, name)) {
      if (value !== undefined) throw wrong(`--${name} takes no value.`);
      given[name] = true;
      continue;
    }
    const next = value ?? args[++i];
    if (!next || (value === undefined && next.startsWith("--")))
      throw wrong(`Give a value after --${name}.`);
    if (isOne(lists, name)) (given[name] ??= []).push(next);
    else given[name] = next;
  }
  return given;
}
