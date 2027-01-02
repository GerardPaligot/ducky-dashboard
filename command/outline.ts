// Any answer of Ducky as lines that a person can read: a name and its value on each line, and
// what is inside another thing below it.
import { clean } from "./clean.ts";

const nameOf = (key: string) => {
  const words = key.replace(/([a-z\d])([A-Z])/g, "$1 $2").toLowerCase();
  return clean(words.charAt(0).toUpperCase() + words.slice(1));
};

const isPlain = (value: unknown) => typeof value !== "object" || value === null;

const plain = (value: unknown) =>
  value === true ? "yes" : value === false ? "no" : String(value);

// A text keeps its lines, further in than its name.
const textLines = (value: unknown) => plain(value).split(/\r?\n/).map(clean);

const indented = (lines: string[]) => lines.map((line) => "  " + line);

export function outline(value: unknown): string[] {
  if (isPlain(value)) return textLines(value);
  if (Array.isArray(value))
    return value.flatMap((one) => {
      const [first = "nothing", ...rest] = outline(one);
      return ["- " + first, ...indented(rest)];
    });
  return Object.entries(value as object).flatMap(([key, one]) => {
    const name = nameOf(key);
    if (one === undefined || one === null) return [];
    if (Array.isArray(one) && one.every(isPlain))
      return [
        `${name}: ${one.map((v) => clean(plain(v))).join(", ") || "none"}`,
      ];
    const lines = outline(one);
    return isPlain(one) && lines.length === 1
      ? [`${name}: ${lines[0]}`]
      : lines.length
        ? [name, ...indented(lines)]
        : [`${name}: none`];
  });
}
