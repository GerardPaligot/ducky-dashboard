import { z } from "zod";
import { type Line, type Skipped } from "../../shared/schema/task-commands.ts";
import { lastSaid, OwnedFailure } from "../../server/sources/owner-command.ts";
import { isOwnId, mostId } from "./index.ts";

// What the command of the owner printed: one task on each line, as JSON. Another program wrote
// it, so nothing of it is trusted, and no reason repeats a part of it.

const mostTasks = 1000;
const mostReasons = 20;

const ownId = z.union([z.string(), z.int().transform(String)]).refine(isOwnId);

function isAddress(value: string) {
  if (!/^https?:\/\//i.test(value) || /[\s\p{Cc}]/u.test(value)) return false;
  if (!URL.canParse(value)) return false;
  const { password, protocol, username } = new URL(value);
  return /^https?:$/.test(protocol) && !username && !password;
}

const words = (most: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(most)
    .regex(/^\P{Cc}*$/u);

// Each field, and what a wrong one must be.
const fields = {
  id: [
    ownId,
    `have only letters, numbers and - _ . / # : in at most ${mostId} characters, and begin with a letter, a number, _ or #`,
  ],
  title: [words(500), "be a text of 1 to 500 characters on one line"],
  text: [
    z.string().max(19_000).optional(),
    "be a text of at most 19,000 characters",
  ],
  state: [z.enum(["open", "done"]).optional(), "be open or done"],
  url: [
    z.string().max(2000).refine(isAddress).optional(),
    "be an address that begins with https:// or http://, without a password, of at most 2,000 characters",
  ],
  labels: [
    z.array(words(100)).max(20).optional(),
    "be a list of at most 20 texts of 1 to 100 characters",
  ],
  assignee: [words(200).optional(), "be a text of 1 to 200 characters"],
  blockedBy: [
    z.array(ownId).max(100).optional(),
    "be a list of at most 100 IDs of tasks",
  ],
  changedAt: [
    z.iso.datetime({ offset: true }).optional(),
    "be an ISO date with a time zone",
  ],
} as const satisfies Record<keyof Line, readonly [z.ZodType, string]>;

const form = z.object({
  id: fields.id[0],
  title: fields.title[0],
  text: fields.text[0],
  state: fields.state[0],
  url: fields.url[0],
  labels: fields.labels[0],
  assignee: fields.assignee[0],
  blockedBy: fields.blockedBy[0],
  changedAt: fields.changedAt[0],
}) satisfies z.ZodType<Line>;

// The task of a line, or why it has none.
function read(text: string): Line | string {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return "it is not JSON.";
  }
  if (typeof value !== "object" || value === null || Array.isArray(value))
    return "it must be one JSON object.";
  const { data, error } = form.safeParse(value);
  if (data) return data;
  const name = error.issues[0].path[0] as keyof typeof fields;
  return Object.hasOwn(value, name)
    ? `\`${name}\` must ${fields[name][1]}.`
    : `\`${name}\` is missing.`;
}

export type Read = { rows: Line[]; skipped: Skipped };

export function readLines(stdout: string, stderr: string): Read {
  const rows: Line[] = [];
  const seen = new Map<string, number>();
  const skipped: Skipped = { count: 0, reasons: [] };
  const skip = (number: number, why: string) => {
    skipped.count++;
    if (skipped.reasons.length < mostReasons)
      skipped.reasons.push(`Line ${number}: ${why}`);
  };
  for (const [i, text] of stdout.split("\n").entries()) {
    if (!text.trim()) continue;
    const found = read(text.trim());
    if (typeof found === "string") {
      skip(i + 1, found);
      continue;
    }
    const before = seen.get(found.id);
    if (before !== undefined) {
      skip(i + 1, `the ID was already used on line ${before}.`);
      continue;
    }
    seen.set(found.id, i + 1);
    rows.push(found);
    // Never a cut list, because the tasks that it lacks would look closed.
    if (rows.length > mostTasks)
      throw new OwnedFailure("failed", "It gave more than 1,000 tasks.");
  }
  if (rows.length) return { rows, skipped };
  if (skipped.count)
    throw new OwnedFailure(
      "failed",
      "Ducky understood no line. " + skipped.reasons[0],
    );
  // A pipe hides the exit code of its first command.
  const said = lastSaid(stderr);
  if (said) throw new OwnedFailure("failed", said);
  return { rows, skipped };
}
