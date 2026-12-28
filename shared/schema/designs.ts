import { z } from "zod";
import { resourceId, text } from "./basics.ts";
import { block } from "./blocks.ts";
import { bot } from "./bots.ts";
import { always, approvedLaunch, instructions, version } from "./launch.ts";
import { queue } from "./limits.ts";
import { taskId } from "./tasks.ts";
import { orchestratorId } from "./tools.ts";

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

// What a teammate thinks of a design, in a file beside it.
const opinion = z.object({
  // The request ID of the launch of the teammate.
  id: z.uuid(),
  path: text,
  // The design that it is about.
  version,
  // The request ID of the message that sent it to the designer. It counts only once that
  // launch is known.
  message: z.uuid().optional(),
});

export type Opinion = z.infer<typeof opinion>;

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
  always,
  // What the owner told the designer.
  direction: instructions.optional(),
  // Its bots as they were then.
  bots: z.array(bot),
  // The last one is the one to show. The files of the others stay hidden.
  opinions: z.array(opinion).optional(),
  // The times when its designer asked something instead of writing it, the latest last.
  blocks: z.array(block).optional(),
  // What the last one waits for.
  waits: z
    .object({ note: text.optional(), queue: queue.optional() })
    .optional(),
  // Ducky was restored from a copy since it started. Until the owner answered its designer,
  // the Chief of Staff does not.
  restored: z.literal(true).optional(),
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
    // The Chief of Staff looks at its question.
    looked: z.literal(true).optional(),
  }),
  // It waits for the owner.
  z.object({
    kind: z.literal("review"),
    version,
    words: z.number(),
    // The run of the designer failed, so this may be only a part.
    failed: z.literal(true).optional(),
  }),
  // The designer ended without a design that Ducky can show. With `asks`, it has a question
  // for the owner, which can also be inside its turn.
  z.object({
    kind: z.literal("missing"),
    reason: text,
    failed: z.literal(true).optional(),
    asks: z.literal(true).optional(),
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

const by = z.object({
  // Absent until a tool lists it.
  agentId: resourceId.optional(),
  botId: z.uuid().optional(),
  orchestrator: orchestratorId,
});

const opinionState = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("working"),
    note: text.optional(),
    unread: z.literal(true).optional(),
  }),
  z.object({
    kind: z.literal("ready"),
    // The run of the teammate failed, so this may be only a part.
    failed: z.literal(true).optional(),
  }),
  // The teammate ended without an opinion that Ducky can show.
  z.object({
    kind: z.literal("missing"),
    reason: text,
    failed: z.literal(true).optional(),
  }),
]);

export type OpinionState = z.infer<typeof opinionState>;

// What the page shows of it, without its text and the prompts.
export const shownDesign = design
  .omit({
    ...{ build: true, direction: true, bots: true, end: true },
    ...{ opinions: true, always: true, waits: true, restored: true },
  })
  .extend({
    state: designState,
    designer: by,
    // Absent while nobody gave one.
    opinion: opinion
      .pick({ id: true, version: true })
      .extend({
        by,
        // Absent in the overview once the builder started.
        state: opinionState.optional(),
        sentAt: at.optional(),
      })
      .optional(),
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
  // The second opinion. `message` is what the designer gets, and `unsendable` why it
  // cannot get it now.
  opinion: copy
    .extend({ message: text, unsendable: text.optional() })
    .optional(),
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
    ...{ build: approvedLaunch, always },
  }),
  // Starts the builder with this text. Once it started, only replaces the copy.
  z.strictObject({ type: z.literal("approve"), id: z.uuid(), version }),
  // Starts the builder without a design.
  z.strictObject({ type: z.literal("skip"), id: z.uuid() }),
  z.strictObject({ type: z.literal("stop"), id: z.uuid() }),
  // Starts a teammate who challenges the design.
  z.strictObject({
    type: z.literal("challenge"),
    id: z.uuid(),
    request: approvedLaunch.omit({ workflow: true }),
  }),
  // Sends the opinion with this text to the designer, with the message that the owner saw.
  z.strictObject({
    type: z.literal("send"),
    id: z.uuid(),
    requestId: z.uuid(),
    version,
    message: text,
  }),
  // Shows the file in its tool, on the Mac.
  z.strictObject({ type: z.literal("open"), id: z.uuid() }),
]);

export type DesignRequest = z.infer<typeof designRequest>;
