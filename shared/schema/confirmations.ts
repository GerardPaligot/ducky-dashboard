import { z } from "zod";
import { text } from "./basics.ts";

// What the command asks before an action, and what Ducky answers. The service decides what an
// action does, so the command only names it.

export const actionAsk = z.strictObject({
  // A name of the list in `server/actions/`, such as "merge".
  action: text.min(1).max(60),
  // Absent for what is not about one project.
  projectId: z.uuid().optional(),
  // The schema of the action checks it.
  input: z.record(z.string(), z.unknown()),
});

export type ActionAsk = z.infer<typeof actionAsk>;

export const confirmAsk = actionAsk.extend({ code: text.min(1).max(40) });

export type ConfirmAsk = z.infer<typeof confirmAsk>;

// What the owner reads before they confirm. Nothing in it changes alone, such as an age.
export const shownAction = z.object({
  // One sentence: what will happen.
  title: text,
  lines: z.array(text),
  // The same ones as the page.
  warnings: z.array(text),
  prompts: z.array(z.object({ name: text, text })).optional(),
});

export type ShownAction = z.infer<typeof shownAction>;

const ids = z.record(z.string(), text);

// Always with status 200, so that the command can read each case.
export const outcome = z.discriminatedUnion("state", [
  z.object({
    // "changed" when the code of the owner is not for what is there now.
    state: z.enum(["shown", "changed"]),
    code: text,
    until: text,
    shown: shownAction,
    // What the last same action did, or that nobody knows.
    before: text.optional(),
    // The task that `--wait` can follow. Without one, it has nothing to wait for.
    task: text.optional(),
  }),
  z.object({
    ...{ state: z.literal("done"), says: text, ids },
    // Only in the first answer, because Ducky never saves it: a key, or what a check found.
    once: z.object({ text, until: text.optional() }).optional(),
  }),
  // Nobody knows if it happened.
  z.object({ state: z.literal("unknown"), says: text, ids }),
  z.object({ state: z.literal("refused"), says: text }),
  // Only a click on the page can do it.
  z.object({ state: z.literal("page"), says: text, link: text }),
]);

export type Outcome = z.infer<typeof outcome>;

export const actionList = z.object({
  actions: z.array(
    z.object({
      name: text,
      // Its own command, or "do".
      command: text,
      about: text,
      values: z.array(text),
      needsCode: z.boolean(),
      place: z.enum(["project", "team", "ducky"]),
      // It needs a code for some values.
      asks: z.boolean(),
    }),
  ),
});

export type ActionList = z.infer<typeof actionList>;
