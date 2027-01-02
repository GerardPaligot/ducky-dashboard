// What a change of the setup saves with its code, so that the same code can say later if the
// change happened. It keeps the IDs of what to read again, and only digests of the values.
import { type z } from "zod";
import { type SetupValue } from "../../shared/schema/setup.ts";
import { stable } from "../../shared/team.ts";
import { type Context } from "../context.ts";
import { Refusal } from "../refusal.ts";
import { digest } from "../roadmaps-shape.ts";
import { type Confirmation } from "../storage/confirmations.ts";

const mark = (value: unknown) => digest(stable(value ?? null));

// The order of a list changes nothing.
export const unordered = (value: SetupValue) =>
  Array.isArray(value) ? [...value].sort() : value;

export const lookFor = (of: unknown) => ({ of: JSON.stringify(of) });

// `of` says what to read again. `before` and `after` are what `read` gives for it.
export function seenOf(of: unknown, before: unknown, after: unknown) {
  const seen = {
    ...{ ...lookFor(of), before: mark(before), after: mark(after) },
  };
  if (seen.before === seen.after) throw new Refusal(409, "This is already so.");
  return seen;
}

type Found = "done" | "nothing" | undefined;

type Look = (ducky: Context, record: Confirmation) => Promise<Found>;

// For what has no value to compare, such as a new bot.
export const lookAt =
  <Of>(
    schema: z.ZodType<Of>,
    look: (ducky: Context, of: Of, record: Confirmation) => Found,
  ): Look =>
  async (ducky, record) =>
    look(ducky, schema.parse(JSON.parse(record.seen.of)), record);

// With `partly`, something before the save can have changed a tool, so the old value does not
// say that nothing happened.
export const lookAgain =
  <Of>(
    schema: z.ZodType<Of>,
    read: (ducky: Context, of: Of) => unknown,
    partly: (ducky: Context, of: Of) => boolean = () => false,
  ): Look =>
  async (ducky, { seen }) => {
    const of = schema.parse(JSON.parse(seen.of));
    const now = mark(await read(ducky, of));
    if (now === seen.after) return "done";
    return now === seen.before && !partly(ducky, of) ? "nothing" : undefined;
  };
