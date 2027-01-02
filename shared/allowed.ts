// A value of the setup in words, and what the owner can give in its place.
import { closest } from "./closest.ts";
import { type Allowed, type SetupValue } from "./schema/setup.ts";

export const valueWords = (value: SetupValue) =>
  (Array.isArray(value) ? value.join(", ") : value) || "none";

export const changeLine = (
  name: string,
  before: SetupValue,
  after: SetupValue,
) => `${name}: ${valueWords(before)} → ${valueWords(after)}`;

const choiceText = ({ name, value }: { name: string; value: string }) =>
  name.toLowerCase() === value.toLowerCase() ? value : `${value} (${name})`;

export function allowedText(allowed: Allowed): string {
  switch (allowed.kind) {
    case "choice":
      return allowed.of.map(choiceText).join(", ") || "none";
    case "number":
      return [
        `${allowed.min} to ${allowed.max}`,
        ...(allowed.words ?? []),
      ].join(", ");
    case "list":
      return (
        `up to ${allowed.most}` +
        (allowed.of ? ` of ${allowed.of.join(", ") || "none"}` : "")
      );
    case "text":
      return allowed.form ?? `a text of up to ${allowed.most} characters`;
  }
}

const isSame = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

// The words of the owner as a value, or why they are none.
export function valueIn(
  allowed: Allowed,
  name: string,
  words: string[],
): { value: SetupValue } | { problem: string } {
  const problem = (word?: string, names: string[] = []) => {
    const near = word && closest(word, names);
    return {
      problem:
        (word === undefined
          ? `Give ${allowed.kind === "list" ? "other values" : "one value"} for ${name}.`
          : `${name} cannot be ${word}.`) +
        (near ? ` Did you mean ${near}?` : "") +
        ` Allowed: ${allowedText(allowed)}.`,
    };
  };
  const [word, ...more] = words;
  if (allowed.kind === "list") {
    const { most, of } = allowed;
    const isNone = !more.length && word !== undefined && isSame(word, "none");
    const isOffered = of?.some((one) => isSame(one, "none"));
    if (isNone && !isOffered) return { value: [] };
    const given = [...new Set(words)];
    const value = given.map(
      (one) => (of ? of.find((known) => isSame(known, one)) : one) ?? "",
    );
    const unknown = value.indexOf("");
    if (unknown >= 0) return problem(given[unknown], of);
    return !value.length || value.length > most ? problem() : { value };
  }
  if (word === undefined || more.length) return problem();
  if (allowed.kind === "choice") {
    const { of } = allowed;
    const found =
      of.find((c) => isSame(c.value, word)) ??
      of.find((c) => isSame(c.name, word));
    return found
      ? { value: found.value }
      : problem(
          word,
          of.flatMap((c) => [c.value, c.name]),
        );
  }
  if (allowed.kind === "number") {
    const { max, min, words: others = [] } = allowed;
    const other = others.find((one) => isSame(one, word));
    if (other !== undefined) return { value: other };
    const number = /^\d{1,9}$/.test(word) ? Number(word) : NaN;
    return number >= min && number <= max
      ? { value: String(number) }
      : problem(word, others);
  }
  return word.length > allowed.most ? problem() : { value: word };
}
