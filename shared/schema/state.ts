import { z } from "zod";
import { text } from "./basics.ts";
import { recommendation } from "./checks.ts";
import { localReport } from "./reports.ts";
import { taskId } from "./tasks.ts";

// The three answers about what needs the owner and where each task is. They have only what a
// person or a script needs, never a folder, an account or the name of a colleague.

const missing = z.strictObject({
  // The place of the notice, "project" or "ducky".
  source: text,
  name: text,
  reason: text,
  // Only when it is about one project.
  projectId: text.optional(),
});

export type Missing = z.infer<typeof missing>;

const aged = {
  // When the oldest part of it was read, and how long ago in whole seconds.
  readAt: z.iso.datetime(),
  age: z.int().min(0),
};

const base = {
  ...aged,
  // Without it, an empty list does not mean that nothing needs the owner.
  complete: z.boolean(),
  // Something changed since.
  behind: z.literal(true).optional(),
  missing: z.array(missing),
};

const named = z.strictObject({ id: text, name: text });

// What Ducky recommends for the question of a final check. `own` is for an earlier text of the
// owner.
const advice = z.union([
  recommendation.options[0],
  recommendation.options[1].extend({ own: z.literal(true).optional() }),
  z.strictObject({ do: z.literal("check") }),
]);

const needItem = z.strictObject({
  // The one of the page and of its notification.
  key: text,
  kind: text,
  // Of the agent, the workflow, the design and so on. A pull request has its address.
  id: text.optional(),
  title: text,
  reason: text,
  detail: text.optional(),
  tone: text,
  since: text.optional(),
  projects: z.array(named),
  taskId: taskId.optional(),
  url: text.optional(),
  recommend: advice.optional(),
});

export type NeedItem = z.infer<typeof needItem>;

const agedProject = { ...named.shape, ...aged };

export const needsAnswer = z.strictObject({
  ...base,
  count: z.int(),
  items: z.array(needItem),
  // In no project, and not in the count.
  outside: z.array(needItem),
  projects: z.array(z.strictObject(agedProject)),
});

export type NeedsAnswer = z.infer<typeof needsAnswer>;

const workItem = z.strictObject({
  id: taskId,
  // Such as "#42".
  name: text,
  title: text,
  url: text.optional(),
  parentId: text.optional(),
  state: z.strictObject({
    kind: text,
    label: text,
    detail: text.optional(),
    tone: text,
    since: text.optional(),
  }),
  needsYou: z.boolean(),
  // Absent when Ducky would have to guess.
  path: z
    .array(
      z.strictObject({
        ...named.shape,
        state: z.enum(["done", "now", "you", "later"]),
      }),
    )
    .optional(),
  next: named.optional(),
  waits: z.strictObject({ since: text, you: z.boolean() }).optional(),
  // Its step in a plan.
  plan: z
    .strictObject({ id: text, name: text, step: z.int(), of: z.int() })
    .optional(),
  workflowId: text.optional(),
  pulls: z.array(z.strictObject({ number: z.int(), url: text })),
});

export type WorkItem = z.infer<typeof workItem>;

export const workAnswer = z.strictObject({
  ...base,
  projects: z.array(
    z.strictObject({
      ...agedProject,
      // Without it, Ducky never read its list, and knows only the tasks of the owner.
      listed: z.boolean(),
      tasks: z.array(workItem),
    }),
  ),
  // Those that no project has.
  outside: z.array(workItem),
});

export type WorkAnswer = z.infer<typeof workAnswer>;

export const taskAnswer = z.strictObject({
  ...base,
  ...workItem.shape,
  // Absent for a task that no project has.
  project: named.optional(),
  needs: z.array(
    z.strictObject({
      ...{ key: text, reason: text, tone: text },
      recommend: advice.optional(),
    }),
  ),
  steps: z.array(
    z.strictObject({ ...named.shape, state: text, bot: text.optional() }),
  ),
  agents: z.array(
    z.strictObject({
      ...{ id: text, title: text, tool: text, state: text, tone: text },
    }),
  ),
  // The last one of its workflow.
  report: z
    .strictObject({
      ...{ id: text, use: text, bot: text.optional(), at: text, state: text },
      content: localReport.pick({
        ...{ checked: true, notChecked: true, criteria: true, bugs: true },
        ...{ said: true, parts: true, goals: true },
      }),
    })
    .optional(),
});

export type TaskAnswer = z.infer<typeof taskAnswer>;
