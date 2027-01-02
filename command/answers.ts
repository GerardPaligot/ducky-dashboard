// Only the fields that a text prints, so a newer Ducky can add some. Every text goes through
// `clean` here, because a title can hold what moves the cursor of a terminal.
import { z } from "zod";
import { clean } from "./clean.ts";

const text = z.string().transform(clean);
const named = z.object({ id: z.string(), name: text });

const base = {
  age: z.number(),
  complete: z.boolean(),
  behind: z.boolean().optional(),
  missing: z.array(z.object({ name: text, reason: text })),
};

// What Ducky recommends for the question of a final check.
const recommend = z
  .union([
    z.object({
      do: z.literal("send"),
      message: text,
      own: z.literal(true).optional(),
    }),
    z.object({ do: z.enum(["check", "merge"]) }),
  ])
  .optional()
  // A newer Ducky can recommend something else.
  .catch(undefined);

const need = z.object({
  id: text.optional(),
  title: text,
  reason: text,
  // The question, when something is recommended.
  detail: text.optional(),
  recommend,
  since: text.optional(),
  taskId: text.optional(),
  projects: z.array(named),
});

export type Need = z.infer<typeof need>;

export const needsAnswer = z.object({
  ...base,
  count: z.number(),
  items: z.array(need),
  outside: z.array(need),
});

const work = {
  id: z.string(),
  name: text,
  title: text,
  state: z.object({
    kind: z.string(),
    label: text,
    tone: z.string(),
    detail: text.optional(),
    since: text.optional(),
  }),
  path: z.array(z.object({ name: text, state: z.string() })).optional(),
  next: z.object({ name: text }).optional(),
};

const workItem = z.object(work);

export type Work = z.infer<typeof workItem>;

export const workAnswer = z.object({
  ...base,
  projects: z.array(
    named.extend({ listed: z.boolean(), tasks: z.array(workItem) }),
  ),
  outside: z.array(workItem),
});

export const taskAnswer = z.object({
  ...{ ...base, ...work },
  project: named.optional(),
  needsYou: z.boolean(),
  needs: z.array(z.object({ reason: text, recommend })),
  steps: z.array(z.object({ name: text, state: text, bot: text.optional() })),
  agents: z.array(z.object({ title: text, tool: text, state: text })),
  report: z
    .object({
      use: text,
      bot: text.optional(),
      at: text,
      content: z.object({
        checked: z.array(z.object({ what: text, result: text })),
        notChecked: z.array(z.object({ what: text, why: text })),
      }),
    })
    .optional(),
});

export type NeedsAnswer = z.infer<typeof needsAnswer>;
export type WorkAnswer = z.infer<typeof workAnswer>;
export type TaskAnswer = z.infer<typeof taskAnswer>;
export type Base = Pick<NeedsAnswer, "age" | "behind" | "complete" | "missing">;

export const hereAnswer = z.object({
  projects: z.array(named.extend({ here: z.boolean() })),
});

export type Project = z.infer<typeof hereAnswer>["projects"][number];
