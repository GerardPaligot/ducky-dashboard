import { z } from "zod";
import { resourceId, text } from "./basics.ts";
import { bot } from "./bots.ts";
import { approvedLaunch, instructions } from "./launch.ts";
import { taskId } from "./tasks.ts";
import { orchestratorId } from "./tools.ts";

// Identifies the text of a design.
const version = text.regex(/^[a-f0-9]{64}$/);

const copy = z.object({ text: z.string(), version });

const at = z.iso.datetime();

// How the design step ended. The first two count only once the launch of the builder is
// known, because a crash can come between them.
const end = z.discriminatedUnion("kind", [
  copy.extend({ kind: z.literal("approved"), at }),
  z.object({ kind: z.literal("skipped"), at }),
  z.object({ kind: z.literal("stopped"), at }),
]);

export type DesignEnd = z.infer<typeof end>;

// The design of one task, as Ducky keeps it.
export const design = z.object({
  // The request ID of the launch of its designer.
  id: z.uuid(),
  projectId: z.uuid(),
  taskId,
  title: text,
  // In the worktree, with "/" between its parts.
  path: text,
  createdAt: at,
  // The builder and its next steps, as the owner chose them at the start.
  build: approvedLaunch,
  // What the owner told the designer.
  direction: instructions.optional(),
  // Its bots as they were then.
  bots: z.array(bot),
  // Absent while nobody decided.
  end: end.optional(),
});

export type Design = z.infer<typeof design>;

export const designState = z.discriminatedUnion("kind", [
  // `unread` when the tool does not answer, so nothing is known.
  z.object({
    kind: z.literal("working"),
    note: text.optional(),
    unread: z.literal(true).optional(),
  }),
  // It waits for the owner.
  z.object({
    kind: z.literal("review"),
    version,
    words: z.number(),
    // The run of the designer failed, so this may be only a part.
    failed: z.literal(true).optional(),
  }),
  // The designer ended without a design that Ducky can show.
  z.object({
    kind: z.literal("missing"),
    reason: text,
    failed: z.literal(true).optional(),
  }),
  // `changed` when the file has another text now. `note` when it has none that Ducky can
  // show.
  z.object({
    kind: z.literal("approved"),
    at,
    changed: z.literal(true).optional(),
    note: text.optional(),
  }),
  z.object({ kind: z.literal("skipped"), at }),
  z.object({ kind: z.literal("stopped"), at }),
]);

export type DesignState = z.infer<typeof designState>;

// What the page shows of it, without its text and the prompts.
export const shownDesign = design
  .omit({ build: true, direction: true, bots: true, end: true })
  .extend({
    state: designState,
    designer: z.object({
      // Absent until a tool lists it.
      agentId: resourceId.optional(),
      botId: z.uuid().optional(),
      orchestrator: orchestratorId,
    }),
    builder: z.object({ requestId: z.uuid(), botId: z.uuid().optional() }),
  });

export type ShownDesign = z.infer<typeof shownDesign>;

// A design with its text, read just now.
export const designDetail = z.object({
  design: shownDesign,
  // Absent when there is no file that Ducky can show.
  now: copy.optional(),
  // What the owner approved last for this task. `earlier` when it was another design.
  approved: copy.extend({ at, earlier: z.literal(true).optional() }).optional(),
  // The place of the file on the Mac. Absent once its worktree is gone.
  file: text.optional(),
  // Why the builder cannot start now, with or without a design. After the approval, why
  // a new version cannot replace the copy now.
  blocked: text.optional(),
  // What the owner has to know before the start.
  notes: z.array(text),
});

export type DesignDetail = z.infer<typeof designDetail>;

export const designRequest = z.discriminatedUnion("type", [
  // Starts the designer, and keeps the builder for later.
  z.strictObject({
    type: z.literal("start"),
    request: approvedLaunch.omit({ workflow: true }),
    build: approvedLaunch,
  }),
  // Starts the builder with this text. Once it started, only replaces the copy.
  z.strictObject({ type: z.literal("approve"), id: z.uuid(), version }),
  // Starts the builder without a design.
  z.strictObject({ type: z.literal("skip"), id: z.uuid() }),
  z.strictObject({ type: z.literal("stop"), id: z.uuid() }),
  // Shows the file in its tool, on the Mac.
  z.strictObject({ type: z.literal("open"), id: z.uuid() }),
]);

export type DesignRequest = z.infer<typeof designRequest>;
